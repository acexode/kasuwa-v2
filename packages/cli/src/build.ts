import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
import { parseAppManifest, type AppManifest } from '@kasuwa/shared/app-manifest';
import { isDefinedApp, toManifestInput } from '@kasuwa/sdk';

export const ENTRY_CANDIDATES = ['src/app.ts', 'src/app.js', 'kasuwa.app.ts'];

export function findEntry(dir: string): string {
  for (const c of ENTRY_CANDIDATES) if (existsSync(join(dir, c))) return resolve(dir, c);
  throw new Error(`No app entry found in ${dir} (looked for ${ENTRY_CANDIDATES.join(', ')})`);
}

/** Bundles TypeScript into one CommonJS string. Function and component bundles must be self-contained. */
async function bundle(opts: { stdin?: { contents: string; resolveDir: string }; entry?: string; platform: 'node' | 'neutral'; format: 'cjs' | 'iife'; globalName?: string; minify?: boolean }): Promise<string> {
  const res = await build({
    ...(opts.entry ? { entryPoints: [opts.entry] } : { stdin: { ...opts.stdin!, loader: 'ts' as const } }),
    bundle: true, write: false, platform: opts.platform, format: opts.format, globalName: opts.globalName, target: 'es2020',
    mainFields: ['module', 'main'], alias: process.env.KASUWA_SDK_SRC ? { '@kasuwa/sdk': process.env.KASUWA_SDK_SRC } : undefined, minify: opts.minify ?? false, legalComments: 'none', logLevel: 'silent', treeShaking: true,
  });
  const out = res.outputFiles[0];
  if (!out) throw new Error('esbuild produced no output');
  return out.text;
}

/** Evaluates the app entry in this (trusted, developer-side) process to read its definition. */
async function loadDefinition(entry: string) {
  const code = await bundle({ entry, platform: 'node', format: 'cjs' });
  const module = { exports: {} as Record<string, unknown> };
  const req = createRequire(entry);
  new Function('module', 'exports', 'require', code)(module, module.exports, req);
  const def = module.exports.default ?? module.exports.app;
  if (!isDefinedApp(def)) throw new Error(`${entry} must default-export defineApp({...})`);
  return def;
}

export type BuildResult = { manifest: AppManifest; outDir: string; manifestPath: string; functions: number; frontComponents: number };

/**
 * `kasuwa app build`: reads the app definition, bundles each logic function and front component into the
 * manifest, validates it, and writes `dist/manifest.json`.
 */
export async function buildApp(dir: string): Promise<BuildResult> {
  const root = resolve(dir);
  const entry = findEntry(root);
  const def = await loadDefinition(entry);
  const input = toManifestInput(def) as Record<string, unknown> & {
    logicFunctions: { universalId: string; code?: string }[];
    frontComponents: { universalId: string; code?: string }[];
  };
  const imp = JSON.stringify(entry.replace(/\\/g, '/'));

  for (const fn of input.logicFunctions) {
    fn.code = await bundle({
      stdin: {
        resolveDir: root,
        contents: `import app from ${imp};\nconst def = app.logicFunctions.find((f) => f.universalId === ${JSON.stringify(fn.universalId)});\nexport const handler = (event, ctx) => def.handler(event, ctx);\n`,
      },
      platform: 'neutral', format: 'cjs',
    });
  }
  for (const fc of input.frontComponents) {
    fc.code = await bundle({
      stdin: {
        resolveDir: root,
        contents: `import app from ${imp};\nconst def = app.frontComponents.find((f) => f.universalId === ${JSON.stringify(fc.universalId)});\nexport const render = (props, api) => def.render(props, api);\n`,
      },
      platform: 'neutral', format: 'iife', globalName: '__kasuwaComponent',
    });
  }

  const manifest = parseAppManifest(input);
  const outDir = join(root, 'dist');
  mkdirSync(outDir, { recursive: true });
  const manifestPath = join(outDir, 'manifest.json');
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  return { manifest, outDir, manifestPath, functions: manifest.logicFunctions.length, frontComponents: manifest.frontComponents.length };
}
