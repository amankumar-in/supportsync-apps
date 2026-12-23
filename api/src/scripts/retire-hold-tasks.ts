// One-off: closes the per-hold billing to-dos made before the billing fixes list, and rebuilds the list for every held
// charge in every agency. Run inside the API container: node dist/scripts/retire-hold-tasks.js
import '../db/as-script.js';
import { query } from '../db/client.js';
import '../objects/index.js';
import { recheckWhere, retireHoldTasks } from '../modules/billing/lines.js';
import { systemCtx } from '../modules/workflow/store.js';

const agencies = await query<{ id: string; name: string }>(`select id, name from agency where status <> 'suspended'`);
for (const a of agencies) {
  const ctx = await systemCtx(a.id);
  const closed = await retireHoldTasks(ctx);
  const checked = await recheckWhere(ctx, `t.status = 'held'`, []).catch((e) => ({ error: (e as Error).message }));
  console.log(a.name, { closed, checked });
}
process.exit(0);
