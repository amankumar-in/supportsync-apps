// Rewrites workflow text already installed in a database with the template scrub rules (src/modules/workflow/scrub.ts):
// definition names and descriptions, every version body, step titles and event details. Names come from SCRUB_NAMES.
//   SCRUB_NAMES="Short name,Legal name" npx tsx --env-file-if-exists=.env src/scripts/scrub-workflow-text.ts [--apply]
// Without --apply it only counts what would change.
import '../db/as-script.js';
import { pool, query } from '../db/client.js';
import { makeScrub, namesFromEnv, scrubDeep } from '../modules/workflow/scrub.js';

const names = namesFromEnv();
if (!names.length) { console.error('Set SCRUB_NAMES.'); process.exit(1); }
const apply = process.argv.includes('--apply');
const scrub = makeScrub(names);
const counts = { definitions: 0, versions: 0, steps: 0, events: 0 };

for (const d of await query<{ id: string; name: string; description: string | null }>(`select id, name, description from wf_definition`)) {
  const name = scrub(d.name); const description = d.description ? scrub(d.description) : null;
  if (name !== d.name || description !== d.description) { counts.definitions += 1; if (apply) await query(`update wf_definition set name = $2, description = $3 where id = $1`, [d.id, name, description]); }
}
for (const v of await query<{ id: string; body: unknown }>(`select id, body from wf_definition_version`)) {
  const body = scrubDeep(v.body, scrub, names);
  if (JSON.stringify(body) !== JSON.stringify(v.body)) { counts.versions += 1; if (apply) await query(`update wf_definition_version set body = $2 where id = $1`, [v.id, JSON.stringify(body)]); }
}
for (const s of await query<{ id: string; title: string | null }>(`select id, title from wf_step where title is not null`)) {
  const title = scrub(s.title!);
  if (title !== s.title) { counts.steps += 1; if (apply) await query(`update wf_step set title = $2 where id = $1`, [s.id, title]); }
}
for (const e of await query<{ id: string; detail: unknown }>(`select id, detail from wf_event where detail is not null`)) {
  const detail = scrubDeep(e.detail, scrub, names);
  if (JSON.stringify(detail) !== JSON.stringify(e.detail)) { counts.events += 1; if (apply) await query(`update wf_event set detail = $2 where id = $1`, [e.id, JSON.stringify(detail)]); }
}
console.log(apply ? 'Changed' : 'Would change', counts);
await pool.end();
