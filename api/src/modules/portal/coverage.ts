// The member's insurance in the member app: what is on file, the last answer from the plan, and a photo of a new card.
// A photo changes nothing by itself: staff review it and check eligibility (PORT-213). Precedent: Epic MyChart's
// insurance page.
import { query } from '../../db/client.js';
import { badRequest } from '../../lib/errors.js';
import { cardTaskKey, keepScan, type Photo } from '../cards/scans.js';
import { allowed, assertAllowed, followUp, logEvent, type View } from './service.js';

export async function memberCoverage(view: View) {
  if (!allowed(view, { scope: 'coverage' }).allow) return { available: false, coverage: [], waiting: [] };
  const coverage = await query<{ id: string; payer: string | null; plan: string | null; member_number: string | null; starts: string | null; ends: string | null; checked_on: string | null; active: boolean | null }>(
    `select c.id, p.name as payer, c.plan_name as plan, c.member_number_text as member_number, to_char(c.effective_date, 'YYYY-MM-DD') as starts, to_char(c.end_date, 'YYYY-MM-DD') as ends,
            to_char(c.last_verified_on, 'YYYY-MM-DD') as checked_on, k.active
       from o_coverage c left join o_payer p on p.id = c.payer_id left join o_eligibility_check k on k.id = c.last_check_id
      where c.agency_id = $1 and c.member_id = $2 and c.deleted_at is null and coalesce(c.status, 'active') = 'active' and (c.end_date is null or c.end_date >= $3::date) order by c.rank nulls last`, [view.agency.id, view.member.id, view.today]);
  const waiting = await query<{ id: string; sent_at: Date }>(`select id, created_at as sent_at from card_scan where agency_id = $1 and member_id = $2 and source = 'member_app' and status = 'open' order by created_at desc`, [view.agency.id, view.member.id]);
  return { available: true, coverage, waiting: waiting.map((w) => ({ id: w.id, sent_at: w.sent_at.toISOString() })) };
}

export async function sendCard(view: View, photos: { front: Photo; back: Photo | null }, note: string | null): Promise<{ ok: true }> {
  if (view.preview) throw badRequest('The preview is read-only.');
  await assertAllowed(view, { scope: 'coverage' }, 'coverage');
  const id = await keepScan({ agencyId: view.agency.id, memberId: view.member.id, kind: 'insurance', source: 'member_app', ...photos, note, by: { id: null, name: view.self ? 'the member' : `${view.actorName} (helper)` } });
  await followUp(view, ['Review the insurance card', 'Review the insurance card'], note ? `Note with the photo: ${note}` : 'A photo of an insurance card was sent. Review it, then check eligibility.', 'follow_up', cardTaskKey(id));
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: view.self ? 'member' : 'helper', actorName: view.actorName, action: 'insurance_card_sent', detail: { scan: id } });
  return { ok: true };
}
