// Translates src to dist, one file for one file, without checking types: about a second instead of two minutes on the server.
// The types are checked before a push (npm run typecheck) and again by the checks on GitHub. `isolatedModules` in tsconfig.json makes that check refuse what cannot be translated file by file.
import { spawnSync } from 'node:child_process';
import { cp, readdir, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const all = (await readdir('src', { recursive: true, withFileTypes: true })).filter((f) => f.isFile()).map((f) => `${f.parentPath}/${f.name}`);
const code = all.filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts') && !f.endsWith('.test.ts'));
const data = all.filter((f) => f.endsWith('.json'));
await rm('dist', { recursive: true, force: true });
await build({ entryPoints: code, outdir: 'dist', outbase: 'src', format: 'esm', platform: 'node', target: 'node22', logLevel: 'warning' });
for (const f of data) await cp(f, f.replace(/^src/, 'dist'));
console.log(`built ${code.length} files, ${data.length} data files`);

// Loads the server's code once, so that Node keeps what it compiled (src/index.ts reads it at the start). Nothing is asked of a database and nothing starts. Without it the server only loads slower.
const load = `const { enableCompileCache, flushCompileCache } = await import('node:module'); enableCompileCache(process.cwd() + '/dist/.compiled'); await import(process.cwd() + '/dist/app.js'); await import(process.cwd() + '/dist/startup.js'); flushCompileCache(); process.exit(0);`;
const made = spawnSync(process.execPath, ['--input-type=module', '-e', load], { timeout: 120_000, encoding: 'utf8', env: { PATH: process.env.PATH, NODE_ENV: 'test', DISABLE_JOBS: 'true', DATABASE_URL: 'postgres://nobody@localhost:1/none', BETTER_AUTH_SECRET: 'only-for-the-build-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost' } });
console.log(made.status === 0 ? 'compiled code kept for the start' : `compiled code not kept: ${(made.stderr || String(made.error ?? '')).slice(0, 300)}`);
