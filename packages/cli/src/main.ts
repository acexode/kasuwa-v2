import { watch } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Command } from 'commander';
import { ApiClient, loginWithPassword } from './api';
import { applyManifest, formatDiff } from './apply';
import { buildApp } from './build';
import { removeProfile, resolveProfile, saveProfile } from './config';
import { initApp } from './scaffold';

const program = new Command('kasuwa').description('Build and ship Kasuwa apps').option('--profile <name>', 'credentials profile to use');

function client(): ApiClient {
  const profile = resolveProfile(program.opts<{ profile?: string }>().profile);
  if (!profile) throw new Error('Not logged in. Run `kasuwa auth login` first.');
  return new ApiClient(profile);
}

async function confirm(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try { return /^y(es)?$/i.test((await rl.question(`${question} [y/N] `)).trim()); } finally { rl.close(); }
}

const auth = program.command('auth').description('Manage credentials');
auth.command('login')
  .description('Store credentials for a Kasuwa tenant (API key, or email and password for development tenants)')
  .requiredOption('--url <url>', 'API base URL, e.g. http://localhost:4100')
  .requiredOption('--tenant <slug>', 'tenant slug')
  .option('--api-key <key>', 'API key')
  .option('--email <email>').option('--password <password>')
  .option('--name <name>', 'profile name', 'default')
  .action(async (o: { url: string; tenant: string; apiKey?: string; email?: string; password?: string; name: string }) => {
    if (o.apiKey) saveProfile(o.name, { url: o.url, tenant: o.tenant, token: o.apiKey, kind: 'api_key' });
    else if (o.email && o.password) saveProfile(o.name, await loginWithPassword(o.url, o.tenant, o.email, o.password));
    else throw new Error('Provide --api-key, or --email and --password');
    console.log(`Logged in to ${o.tenant} at ${o.url}`);
  });
auth.command('logout').action(() => console.log(removeProfile(program.opts<{ profile?: string }>().profile) ? 'Logged out' : 'Nothing to remove'));
auth.command('status').action(() => {
  const p = resolveProfile(program.opts<{ profile?: string }>().profile);
  console.log(p ? `${p.tenant} at ${p.url} (${p.kind})` : 'Not logged in');
});

const app = program.command('app').description('Work on an app');
app.command('init <name>').description('Scaffold a new app').option('-d, --dir <dir>', 'target directory')
  .action((name: string, o: { dir?: string }) => {
    const files = initApp(o.dir ?? name, name);
    console.log(`Created ${files.length} files in ${resolve(o.dir ?? name)}\nNext: cd ${o.dir ?? name} && npm install && kasuwa app build`);
  });

app.command('build').description('Bundle the app into dist/manifest.json').option('-d, --dir <dir>', 'app directory', '.')
  .action(async (o: { dir: string }) => {
    const r = await buildApp(o.dir);
    console.log(`Built ${r.manifest.slug}@${r.manifest.version}: ${r.functions} function(s), ${r.frontComponents} front component(s) -> ${r.manifestPath}`);
  });

app.command('apply').description('Diff the built manifest against your tenant and sync it')
  .option('-d, --dir <dir>', 'app directory', '.').option('--dry-run', 'show the diff only').option('-y, --yes', 'allow destructive changes without asking')
  .action(async (o: { dir: string; dryRun?: boolean; yes?: boolean }) => {
    const { manifest } = await buildApp(o.dir);
    const res = await applyManifest(client(), manifest, {
      dryRun: o.dryRun, log: console.log,
      confirmDestructive: async (diff) => o.yes === true || (console.log('\nThis removes definitions and any data stored in them:'), formatDiff({ ...diff, changes: diff.changes.filter((c) => c.destructive) }).forEach((l) => console.log(l)), confirm('Apply anyway?')),
    });
    console.log(res.action === 'aborted' ? 'Aborted. Nothing changed.' : `Done (${res.action}).`);
    if (res.action === 'aborted') process.exitCode = 1;
  });

app.command('dev').description('Rebuild and apply on every change').option('-d, --dir <dir>', 'app directory', '.')
  .action(async (o: { dir: string }) => {
    const api = client();
    let running = false, again = false;
    const sync = async () => {
      if (running) { again = true; return; }
      running = true;
      try {
        const { manifest } = await buildApp(o.dir);
        const res = await applyManifest(api, manifest, { confirmDestructive: async () => false });
        console.log(`[${new Date().toLocaleTimeString()}] ${res.action}${res.action === 'aborted' ? ' (destructive change; run `kasuwa app apply`)' : ''}`);
      } catch (e) { console.error((e as Error).message); }
      running = false;
      if (again) { again = false; await sync(); }
    };
    await sync();
    let t: NodeJS.Timeout | undefined;
    watch(resolve(o.dir, 'src'), { recursive: true }, () => { clearTimeout(t); t = setTimeout(() => void sync(), 200); });
    console.log('Watching src/ for changes. Ctrl+C to stop.');
  });

app.command('logs').description('Show function logs for the app').option('-d, --dir <dir>', 'app directory', '.').option('-f, --follow').option('-n, --limit <n>', 'lines', '50')
  .option('--slug <slug>', 'app slug (default: read from dist/manifest.json)')
  .action(async (o: { dir: string; follow?: boolean; limit: string; slug?: string }) => {
    const api = client();
    const slug = o.slug ?? (await buildApp(o.dir)).manifest.slug;
    const { data: apps } = await api.get<{ data: { id: string; slug: string }[] }>('/apps/installed');
    const inst = apps.find((a) => a.slug === slug);
    if (!inst) throw new Error(`${slug} is not installed`);
    const seen = new Set<string>();
    const show = async () => {
      const { data } = await api.get<{ data: { id: string; functionName: string; status: string; durationMs: number; createdAt: string; error: string | null; logs: { level: string; message: string }[] }[] }>(`/apps/installed/${inst.id}/logs?limit=${o.limit}`);
      for (const l of data.reverse()) {
        if (seen.has(l.id)) continue;
        seen.add(l.id);
        console.log(`${l.createdAt} ${l.functionName} ${l.status} ${l.durationMs}ms${l.error ? ` error: ${l.error}` : ''}`);
        for (const line of l.logs) console.log(`  [${line.level}] ${line.message}`);
      }
    };
    await show();
    while (o.follow) { await new Promise((r) => setTimeout(r, 2000)); await show(); }
  });

program.parseAsync().catch((e: Error) => { console.error(e.message); process.exit(1); });
