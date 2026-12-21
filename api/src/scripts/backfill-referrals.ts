// One-off: open referrals from before owners were set on arrival get an owner and a backup (intake coordinators in
// turn, a supervisor as backup), the language the member record already holds, and their member's coverage.
// node dist/scripts/backfill-referrals.js
import { query } from '../db/client.js';
import '../objects/index.js';
import { carryToMember } from '../modules/intake/inbox.js';
import { systemCtx } from '../modules/workflow/store.js';
import { getRecord } from '../platform/engine.js';

const people = (agencyId: string, role: string) => query<{ user_id: string }>(
  `select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and r.key = $2 order by m.created_at`, [agencyId, role]);

for (const a of await query<{ id: string; name: string }>(`select id, name from agency where status <> 'suspended'`)) {
  const ctx = await systemCtx(a.id);
  const intake = await people(a.id, 'intake_coordinator');
  const sup = await people(a.id, 'supervisor');
  const rows = await query<{ id: string }>(`select id from o_referral where agency_id = $1 and deleted_at is null and coalesce(direction, 'in') <> 'out' and status in ('new','in_review','waiting') order by received_at`, [a.id]);
  let updated = 0; let carried = 0;
  for (const [i, row] of rows.entries()) {
    const r = await getRecord(ctx, 'referral', row.id, { system: true });
    const patch: Record<string, unknown> = {};
    if (!r.owner_id && intake.length) patch.owner_id = intake[i % intake.length]!.user_id;
    const owner = (patch.owner_id ?? r.owner_id) as string | null;
    if (!r.backup_owner_id) patch.backup_owner_id = intake.find((p) => p.user_id !== owner)?.user_id ?? sup.find((p) => p.user_id !== owner)?.user_id ?? null;
    if (r.member_id) {
      const m = await getRecord(ctx, 'member', String(r.member_id), { system: true });
      if (!r.person_language && m.spoken_language) patch.person_language = m.spoken_language;
      if (!r.member_aware && r.origin === 'plan_assignment_file') patch.member_aware = 'yes';
      await carryToMember(ctx, r, String(r.member_id));
      carried += 1;
    }
    const keys = Object.keys(patch);
    if (keys.length) {
      await query(`update o_referral set ${keys.map((k, n) => `${k} = $${n + 2}`).join(', ')} where id = $1`, [row.id, ...Object.values(patch)]);
      updated += 1;
    }
  }
  console.log(a.name, { open: rows.length, updated, carried });
}
process.exit(0);
