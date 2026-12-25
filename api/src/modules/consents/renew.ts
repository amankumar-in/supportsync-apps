// A signed state sharing form (ASCMI) that ends within the agency's reminder days (30 unless changed) gets one new form to sign, once: the member finds it under
// their to-dos and is told only when they agreed to texts on the last form; staff have their own reminder (PORT-125, CLIN-198). Where the form cannot be made, staff get one task instead.
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { agencyDay } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { createTask, settingsOf, todayOf } from '../clinical/common.js';
import { addDays } from '../clinical/rules.js';
import { ctxForUser } from '../reports/store.js';
import { systemCtx } from '../workflow/store.js';
import { consentOptions, sendConsents } from './send.js';

interface Ending { contact_choice: string | null; id: string; agency_id: string; member_id: string; type: string; ends: string; child_treatment?: boolean | null; criteria: { managed_care: boolean; bh_services: boolean; ji_prerelease: boolean } | null; determined_by: string | null; collected_by: string | null; language: string | null }

export async function renewSharingForms(onlyAgency?: string): Promise<number> {
  // Everything ending within the longest reminder an agency can set is looked at, then judged on the agency's own day.
  const rows = await query<Ending>(
    `select c.id, c.agency_id, c.member_id, c.type, to_char(c.expires_on, 'YYYY-MM-DD') as ends, c.criteria, c.determined_by, c.collected_by, c.language, c.child_treatment, c.contact_choice from o_consent c join o_member m on m.id = c.member_id and m.deleted_at is null and coalesce(m.status, '') <> 'deceased'
      where c.deleted_at is null and c.type in ('ascmi_ab133', 'ascmi_non_ab133') and c.signed_on is not null and coalesce(c.declined, false) = false and c.revocation_signed_on is null and c.superseded_on is null and c.ended_on is null
        and c.expires_on is not null and c.expires_on between $1::date - 1 and $1::date + 181 and ($2::uuid is null or c.agency_id = $2)
        and not exists (select 1 from o_signature_request r where r.agency_id = c.agency_id and r.keys->>'renews' = c.id::text)
        and not exists (select 1 from o_task t where t.agency_id = c.agency_id and t.source_key = 'consent_renew:' || c.id::text)`, [now(), onlyAgency ?? null]);
  let made = 0;
  for (const row of rows) {
    let ctx: Ctx | null = null;
    try {
      // In the name of the person who decided who signs the last one, when they are still with the agency.
      const by = row.determined_by ?? row.collected_by;
      ctx = (by ? await ctxForUser(row.agency_id, by) : null) ?? await systemCtx(row.agency_id);
      const today = todayOf(ctx);
      if (row.ends < today || row.ends > addDays(today, settingsOf(ctx).consentReminderDays)) continue;
      const options = await consentOptions(ctx, row.member_id);
      if (options.waiting.some((w) => w.form_key === row.type)) continue;
      const open = options.signers.filter((s) => !s.blocked);
      const signer = open.find((s) => s.kind === 'member') ?? open.find((s) => s.kind === 'helper');
      if (!signer) throw new Error('No one listed on the record can sign it.');
      const delivery = options.agreement.state === 'withdrawn' || (!signer.email && !signer.phone) ? 'paper' as const : 'send' as const;
      const criteria = row.criteria ?? options.criteria;
      // A young child: the last answer about treatment stands, and with it both sign.
      const treatment = options.child_treatment.on_file ? true : row.child_treatment ?? null; const child = options.signers.find((x) => x.kind === 'member' && x.signs_too); const adult = open.find((x) => x.kind === 'helper');
      const both = treatment && child && adult ? [{ kind: 'member' as const }, { kind: 'helper' as const, contact_id: adult.contact_id as string }] : undefined;
      const sent = await sendConsents(ctx, { member_id: row.member_id, forms: [row.type], criteria, delivery, signers: both ?? [{ kind: signer.kind as 'member' | 'helper', contact_id: (signer.contact_id as string | undefined) ?? undefined }], child_treatment: treatment, language: row.language === 'spanish' ? 'spanish' : null, english_if_missing: true, quiet: !/text/i.test(row.contact_choice ?? '') });
      await query(`update o_signature_request set keys = coalesce(keys, '{}'::jsonb) || jsonb_build_object('renews', $3::text) where agency_id = $1 and id = any($2::uuid[])`, [row.agency_id, sent.requests.map((r) => r.id), row.id]);
      made++;
    } catch (error) {
      if (!ctx) { console.error('A sharing form could not be renewed', row.id, error); continue; }
      const [asked] = await query(`select 1 from o_task where agency_id = $1 and source_key = $2 and deleted_at is null and status not in ('done', 'cancelled')`, [row.agency_id, `consent_expiry:${row.id}`]);
      if (!asked) await createTask(ctx, {
        subject: 'Get a new sharing form signed', type: 'follow_up', due_date: todayOf(ctx), member_id: row.member_id, source: 'Consents', source_key: `consent_renew:${row.id}`,
        description: `The signed form ends on ${agencyDay(ctx, row.ends)} and a new one could not be made automatically: ${error instanceof Error ? error.message : 'open the member’s consents'}`.slice(0, 500),
      });
    }
  }
  return made;
}
