// The Noto Sans packages hold nine weights in two formats. The PDFs use one weight in one format, so the rest is taken out after installing.
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../node_modules/@fontsource/', import.meta.url));
for (const family of existsSync(root) ? readdirSync(root) : []) {
  const files = `${root}${family}/files`;
  if (existsSync(files)) for (const name of readdirSync(files)) if (!name.endsWith('-400-normal.woff')) rmSync(`${files}/${name}`);
}
