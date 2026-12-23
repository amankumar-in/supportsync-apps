// What the member website may show of the chart besides the care plan: signed notes of the note types the agency shares
// (CLIN-066), and the safety and crisis plans the member agreed to see there (CLIN-159). Restricted notes and notes an
// author withheld are never listed; the one visibility check of access.ts decides for helpers and minor consent.
// Precedent: MyChart's Visits with shared notes.
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { picklistOptions } from '../../platform/engine.js';
import { publishedForm } from '../clinical/forms.js';
import { renderContent } from '../clinical/notes.js';
import type { Answers } from '../clinical/forms-eval.js';
import { ruleFor } from '../clinical/note-rules.js';
import { allowed, type View } from './service.js';

const scope = 'notes' as const;
interface NoteRow { id: string; type: string; day: string; author: string | null; narrative: string | null; member_response: string | null; plan: string | null; amendments: Array<{ text: string; at: string }> | null; episode_id: string | null; program_id: string | null; sensitive: boolean; restriction_reason: string | null }

export async function sharedRecords(view: View) {
  const agencyId = view.agency.id;
  const ctx = { agency: view.agency } as unknown as Ctx;
  const rows = await query<NoteRow>(
    `select n.id, n.type, to_char(n.service_date, 'YYYY-MM-DD') as day, n.signer_name as author, n.narrative, n.member_response, n.plan, n.amendments, n.episode_id, n.program_id, coalesce(n.sensitive, false) as sensitive, n.restriction_reason
       from o_note n where n.agency_id = $1 and n.member_id = $2 and n.deleted_at is null and n.status in ('signed', 'amended') and coalesce(n.encounter_status, 'completed') = 'completed'
        and n.portal_withheld_reason is null and coalesce(n.sensitive, false) = false order by n.service_date desc limit 200`, [agencyId, view.member.id]);
  const types = new Map((await picklistOptions(agencyId, 'note_type')).map((o) => [o.value, o.label]));
  const notes = [];
  for (const n of rows) {
    if (!allowed(view, { scope, sensitive: n.sensitive, minorConsent: n.restriction_reason === 'minor_consent' }).allow) continue;
    if ((await ruleFor(ctx, n as unknown as Record<string, unknown>)).share_portal !== true) continue;
    notes.push({ id: n.id, date: n.day, type: types.get(n.type) ?? 'Note', author: n.author, narrative: n.narrative, member_response: n.member_response, plan: n.plan, amendments: (n.amendments ?? []).map((a) => ({ at: a.at, text: a.text })) });
  }
  const plans = [];
  if (allowed(view, { scope }).allow) {
    const shared = await query<{ id: string; form_id: string; version: number; form_name: string; answers: Answers; on: string; sensitive: boolean }>(
      `select id, form_id, version, form_name, answers, to_char(shared_to_member_at, 'YYYY-MM-DD') as "on", coalesce(sensitive, false) as sensitive from o_form_response
        where agency_id = $1 and member_id = $2 and deleted_at is null and status <> 'draft' and shared_to_member_at is not null order by shared_to_member_at desc`, [agencyId, view.member.id]);
    for (const p of shared) {
      if (!allowed(view, { scope, sensitive: p.sensitive }).allow) continue;
      const { definition } = await publishedForm({ ...ctx, can: () => true } as unknown as Ctx, p.form_id, p.version);
      plans.push({ id: p.id, name: p.form_name, date: p.on, text: renderContent(definition, p.answers ?? {}) });
    }
  }
  return { notes, plans };
}
