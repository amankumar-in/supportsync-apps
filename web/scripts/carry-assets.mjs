// Keeps the previous releases' built files in the new release.
//
// A tab that was open before a release still runs the old build, and asks for the old build's files when the person
// opens another screen. A static site only holds the newest build, so those files would be gone and the screen would
// fail. After each build this script copies the files of the site that is live now into dist/assets (their names
// carry a fingerprint, so old and new never clash) and keeps each one for KEEP_DAYS.
//
// PREVIOUS_SITE_URL is the address of the live site. Without it, or when the site can't be reached, the build still
// succeeds: the app then falls back to reloading the page once (src/lib/crash.ts).
import { mkdir, readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const KEEP_DAYS = Number(process.env.CARRY_ASSET_DAYS ?? 14);
const MAX_TOTAL_BYTES = 400 * 1024 * 1024;
const SAFE_NAME = /^[\w.-]+$/;
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const assets = join(dist, 'assets');
const site = (process.env.PREVIOUS_SITE_URL ?? '').replace(/\/+$/, '');
const now = new Date();

const get = async (path) => {
  const response = await fetch(`${site}/${path}`, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`${response.status} for ${path}`);
  return response;
};

/** The live site's own list of files. A site built before this script existed has none: its files are found by reading it. */
async function previousFiles() {
  try {
    const manifest = await (await get('assets-manifest.json')).json();
    if (manifest && typeof manifest.files === 'object') return manifest.files;
  } catch { /* fall through to reading the site */ }
  const found = {};
  const queue = [];
  const note = (text) => {
    for (const match of text.matchAll(/assets\/([\w.-]+\.(?:js|css))/g)) if (!(match[1] in found)) { found[match[1]] = now.toISOString(); queue.push(match[1]); }
    // Chunks name each other without the folder ("./Page-abc123.js").
    for (const match of text.matchAll(/["'`]\.\/([\w.-]+-[\w-]{6,}\.(?:js|css))["'`]/g)) if (!(match[1] in found)) { found[match[1]] = now.toISOString(); queue.push(match[1]); }
  };
  note(await (await get('index.html')).text());
  while (queue.length) {
    const batch = queue.splice(0, 8);
    await Promise.all(batch.map(async (name) => {
      if (!name.endsWith('.js')) return;
      try { note(await (await get(`assets/${name}`)).text()); } catch { delete found[name]; }
    }));
  }
  return found;
}

const current = (await readdir(assets)).filter((name) => SAFE_NAME.test(name));
const files = Object.fromEntries(current.map((name) => [name, now.toISOString()]));
let carried = 0;
let bytes = 0;

if (!site) {
  console.log('carry-assets: PREVIOUS_SITE_URL is not set, so no earlier files are kept');
} else {
  try {
    const previous = await previousFiles();
    const cutoff = now.getTime() - KEEP_DAYS * 86_400_000;
    const wanted = Object.entries(previous).filter(([name, seen]) => SAFE_NAME.test(name) && Date.parse(seen) >= cutoff);
    for (const [name, seen] of wanted) if (name in files) files[name] = seen; // unchanged since an earlier build
    const missing = wanted.filter(([name]) => !current.includes(name));
    await mkdir(assets, { recursive: true });
    for (let i = 0; i < missing.length; i += 40) {
      await Promise.all(missing.slice(i, i + 40).map(async ([name, seen]) => {
        if (bytes > MAX_TOTAL_BYTES) return;
        try {
          const data = Buffer.from(await (await get(`assets/${name}`)).arrayBuffer());
          bytes += data.length;
          await writeFile(join(assets, name), data);
          files[name] = seen;
          carried += 1;
        } catch (error) {
          console.log(`carry-assets: skipped ${name} (${error.message})`);
        }
      }));
    }
    console.log(`carry-assets: kept ${carried} earlier files (${Math.round(bytes / 1024)} KB) beside ${current.length} new ones`);
  } catch (error) {
    console.log(`carry-assets: the live site could not be read (${error.message}); no earlier files are kept`);
  }
}

await writeFile(join(dist, 'assets-manifest.json'), JSON.stringify({ built: now.toISOString(), files }));
await stat(join(dist, 'assets-manifest.json'));
