// What the member website may show of the chart besides the care plan: signed notes (which ones is decided in one place, release.ts;
// CLIN-066, PORT-168), and the safety and crisis plans the member agreed to see there (CLIN-159).
// Precedent: MyChart's Visits with shared notes.
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { publishedForm } from '../clinical/forms.js';
import { renderContent } from '../clinical/notes.js';
import type { Answers } from '../clinical/forms-eval.js';
import { memberNotes } from './release.js';
import { allowed, type View } from './service.js';

const scope = 'notes' as const;
export async function sharedRecords(view: View) {
  const agencyId = view.agency.id;
  const ctx = { agency: view.agency } as unknown as Ctx;
  const { notes, held } = allowed(view, { scope: 'health' }).allow ? await memberNotes(view) : { notes: [], held: [] };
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
  return { notes, held, plans };
}
