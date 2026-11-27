import { diffManifests, type AppManifest, type ManifestChange, type ManifestDiff } from '@kasuwa/shared/app-manifest';
import { ApiClient, ApiError } from './api';

export type Installed = { id: string; slug: string; version: string; status: string };
type Job = { id: string; status: 'queued' | 'running' | 'succeeded' | 'failed'; error: string | null; diff: ManifestDiff | null };

export type ApplyOptions = {
  dryRun?: boolean;
  /** Called when the diff contains destructive changes; return true to continue. Default: refuse. */
  confirmDestructive?: (diff: ManifestDiff) => Promise<boolean>;
  log?: (line: string) => void;
  pollMs?: number;
  timeoutMs?: number;
};

export type ApplyResult = { action: 'noop' | 'installed' | 'updated' | 'dry-run' | 'aborted'; diff: ManifestDiff; installationId?: string };

const symbol = { create: '+', update: '~', delete: '-' } as const;
export function formatDiff(diff: ManifestDiff): string[] {
  if (diff.isEmpty) return ['No changes.'];
  const lines = diff.changes
    .sort((a, b) => a.collection.localeCompare(b.collection) || a.label.localeCompare(b.label))
    .map((c: ManifestChange) => `  ${symbol[c.op]} ${c.collection}: ${c.label}${c.destructive ? '  (destructive)' : ''}`);
  const count = (op: string) => diff.changes.filter((c) => c.op === op).length;
  return [...lines, `${count('create')} to add, ${count('update')} to change, ${count('delete')} to remove.`];
}

async function waitForJob(api: ApiClient, jobId: string, opts: ApplyOptions): Promise<Job> {
  const deadline = Date.now() + (opts.timeoutMs ?? 120_000);
  for (;;) {
    const { data } = await api.get<{ data: Job }>(`/apps/jobs/${jobId}`);
    if (data.status === 'succeeded' || data.status === 'failed') return data;
    if (Date.now() > deadline) throw new Error('Timed out waiting for the apply job');
    await new Promise((r) => setTimeout(r, opts.pollMs ?? 500));
  }
}

/**
 * `kasuwa app apply`: first run registers and installs the app in your tenant; later runs diff the local manifest
 * against what is installed, prune what you removed (asking first when that destroys data) and sync the rest.
 */
export async function applyManifest(api: ApiClient, manifest: AppManifest, opts: ApplyOptions = {}): Promise<ApplyResult> {
  const log = opts.log ?? (() => undefined);
  const list = await api.get<{ data: Installed[] }>('/apps/installed');
  const installed = list.data.find((a) => a.slug === manifest.slug);

  if (!installed || installed.status === 'uninstalled') {
    const diff = diffManifests(null, manifest);
    log(`Installing ${manifest.slug}@${manifest.version}`);
    formatDiff(diff).forEach(log);
    if (opts.dryRun) return { action: 'dry-run', diff };
    await api.post('/apps/registrations', { manifest });
    const { data: queued } = await api.post<{ data: Job & { installationId: string } }>('/apps/installed', { slug: manifest.slug, version: manifest.version, acceptPermissions: true, acceptBilling: true, variables: {} });
    const job = await waitForJob(api, queued.id, opts);
    if (job.status === 'failed') throw new Error(`Install failed: ${job.error}`);
    return { action: 'installed', diff: job.diff ?? diff, installationId: queued.installationId };
  }

  const dry = await api.post<{ data: { diff: ManifestDiff } }>(`/apps/installed/${installed.id}/apply`, { manifest, dryRun: true });
  const diff = dry.data.diff;
  formatDiff(diff).forEach(log);
  if (opts.dryRun) return { action: 'dry-run', diff, installationId: installed.id };
  if (diff.isEmpty && installed.version === manifest.version) return { action: 'noop', diff, installationId: installed.id };
  if (diff.hasDestructive) {
    const ok = opts.confirmDestructive ? await opts.confirmDestructive(diff) : false;
    if (!ok) return { action: 'aborted', diff, installationId: installed.id };
  }
  try {
    const { data: queued } = await api.post<{ data: Job }>(`/apps/installed/${installed.id}/apply`, { manifest, allowDestructive: diff.hasDestructive });
    const job = await waitForJob(api, queued.id, opts);
    if (job.status === 'failed') throw new Error(`Apply failed: ${job.error}`);
    return { action: 'updated', diff: job.diff ?? diff, installationId: installed.id };
  } catch (e) {
    if (e instanceof ApiError && e.status === 409) throw new Error(`The server refused the change: ${e.detail}`, { cause: e });
    throw e;
  }
}
