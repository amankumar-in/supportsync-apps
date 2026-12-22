// Copies the background segmentation model and its runtime from the npm package into public/, so the app serves them
// itself. Nothing is fetched from another site when a visit runs. Runs before `dev` and `build`.
import { cpSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const from = join(root, 'node_modules', '@mediapipe', 'selfie_segmentation');
const to = join(root, 'public', 'mediapipe', 'selfie');
if (!existsSync(from)) { console.error('The @mediapipe/selfie_segmentation package is not installed; background blur will be unavailable.'); process.exit(0); }
mkdirSync(to, { recursive: true });
const wanted = readdirSync(from).filter((f) => /\.(js|wasm|tflite|binarypb|data)$/.test(f));
for (const f of wanted) cpSync(join(from, f), join(to, f));
console.log(`Background blur: ${wanted.length} files copied to public/mediapipe/selfie`);
