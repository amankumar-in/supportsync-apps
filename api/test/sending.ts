// Lets a made-up agency send to made-up connections in a test: every condition of the send gate on record.
import { query } from '../src/db/client.js';

export async function allowSending(agencyId: string): Promise<void> {
  const payers = await query<{ id: string }>(`select id from o_payer where agency_id = $1`, [agencyId]);
  await query(`update agency set settings = jsonb_set(settings, '{platform}', $2::jsonb) where id = $1`, [agencyId, JSON.stringify({ kind: 'production', baaReference: 'ZZTEST', goAhead: { reference: 'ZZTEST', by: 'ZZTEST', at: '2026-01-01T00:00:00Z' }, payerPlans: Object.fromEntries(payers.map((p) => [p.id, 'other'])) })]);
}
