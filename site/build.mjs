// Writes the public website to site/dist. The addresses stay out of this repository and come from the environment:
//   APP_URL=https://… SITE_URL=https://… node site/build.mjs
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';

const here = new URL('./', import.meta.url);
const out = new URL('dist/', here);

const page = (await readFile(new URL('index.html', here), 'utf8')).replace(/%(APP_URL|SITE_URL)%/g, (_, name) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set.`);
  return value.replace(/\/+$/, '');
});

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await writeFile(new URL('index.html', out), page);
await cp(new URL('styles.css', here), new URL('styles.css', out));
for (const folder of ['fonts', 'img']) await cp(new URL(`${folder}/`, here), new URL(`${folder}/`, out), { recursive: true });
