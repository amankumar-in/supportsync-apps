// Taking an Operator off ends the console at once, and with it their place in SupportSync's own sales workspace and as a host of demos.
// Their account and their work at any agency stay as they are.
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';

/** Whoever no longer works in our sales gives no demos, and their own calendar there reaches nobody outside. */
export async function leaveSales(userId: string, by: { id: string; name: string; ip?: string | null } | null): Promise<void> {
  const { companyAgency } = await import('./sales/company.js'); const company = await companyAgency(); if (!company) return;
  await inAgency(company.id, async () => {
    await query(`update o_booking_page set staff_ids = staff_ids - $2::text, updated_at = $3 where agency_id = $1 and staff_ids ? $2`, [company.id, userId, now()]);
    await (await import('../scheduling/interop.js')).revokeCalendarAccessOf(company.id, userId, { id: by?.id ?? null, name: by?.name ?? 'SupportSync', ip: by?.ip ?? null });
  });
}
export async function endOperator(userId: string, by: { id: string; name: string; ip?: string | null } | null): Promise<void> {
  await query(`delete from platform_admin where user_id = $1`, [userId]);
  await query(`delete from pc_operator where user_id = $1`, [userId]);
  await leaveSales(userId, by);
  const { companyAgency } = await import('./sales/company.js'); const company = await companyAgency();
  if (!company) return;
  await inAgency(company.id, async () => {
    const [has] = await query(`select 1 from membership where agency_id = $1 and user_id = $2 and status <> 'deactivated'`, [company.id, userId]);
    if (has) await (await import('../workforce/leaving.js')).endAccess(company.id, userId, by);
  });
}
