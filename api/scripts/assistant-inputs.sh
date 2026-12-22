#!/bin/bash
# Builds a separate copy of the server in which every input check can be watched, and writes down the inputs of all routes
# (src/modules/assistant/route-inputs.json). With --check it only says whether the file still matches the code.
set -e
cd "$(dirname "$0")/.."
rm -rf .probe && npx tsc -p tsconfig.build.json --outDir .probe
mkdir -p .probe/node_modules && cp -R node_modules/zod .probe/node_modules/zod
node - <<'JS'
const fs = require('node:fs');
const edit = (file, from, to) => { const was = fs.readFileSync(file, 'utf8'); const is = was.replace(from, to); if (is === was) throw new Error(`Nothing to change in ${file}`); fs.writeFileSync(file, is); };
const zod = '.probe/node_modules/zod/v4/core/parse.js';
edit(zod, /const fn = (async )?\(schema, value, _ctx, _?params\) => \{/g, (m) => `${m} const probed = globalThis.__zodProbe?.(schema, value); if (probed) return probed.value;`);
edit(zod, /export const _safeParse = \(_Err\) => \{?[\s\S]{0,80}?\(schema, value, _ctx[^)]*\) => \{/, (m) => `${m} const probed = globalThis.__zodProbe?.(schema, value); if (probed) return { success: true, data: probed.value };`);
edit('.probe/lib/context.js', /async function (requireMember|requireUser)\(request\)\s*\{/g, (m) => `${m} if (globalThis.__probeCtx) return globalThis.__probeCtx;`);
// With no database behind it, a read before the check answers with one empty row, so that the handler gets as far as its check.
edit('.probe/db/client.js', /export async function query\([^)]*\) \{/, (m) => `${m} if (globalThis.__probeRow) return [globalThis.__probeRow];`);
JS
node .probe/scripts/route-inputs.js "$@" 2> >(grep -v 'Workflow failed\|^    at' >&2)
# The menu and the help manual, from the web app.
node scripts/assistant-guide.mjs "$@"
rm -rf .probe
