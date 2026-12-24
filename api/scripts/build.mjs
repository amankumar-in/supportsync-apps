// Translates src to dist, one file for one file, without checking types: about a second instead of two minutes on the server.
// The types are checked before a push (npm run typecheck) and again by the checks on GitHub. `isolatedModules` in tsconfig.json makes that check refuse what cannot be translated file by file.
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
