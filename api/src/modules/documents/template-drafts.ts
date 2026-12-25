// A document template in use and its next wording side by side (CUST-152): changes to a template in use are a draft until somebody publishes them, now or from a day on. Every version keeps the days it was in use,
// and a document keeps the version it was made with. Precedent: draft, active and scheduled versions of the letter templates of large CRM products.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { usDay } from '../../lib/words.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { updateRecord } from '../../platform/engine.js';
import { registerDdl } from '../../platform/ddl.js';
import { templateUses } from '../messaging/template-tools.js';
import { internal } from './internal.js';
import { notifyMany, registerNotificationEvent } from '../messaging/notify.js';
import './tables.js';
import { parseTemplate } from './template.js';
import { getTemplate } from './templates.js';
import { refuseFaults } from './template-check.js';

registerDdl(
  `create table if not exists doc_template_next (
     template_id uuid primary key, agency_id uuid not null references agency(id) on delete cascade, values jsonb not null, starts_on date,
     written_by text, written_at timestamptz not null, published_by text)`,
);

const EDITABLE = ['name', 'category', 'letter_use', 'language', 'program_ids', 'role_ids', 'body', 'font_size', 'summary', 'what_it_means', 'verbal_allowed', 'verbal_script', 'signing_message', 'lawyer_approval', 'translator_review'] as const;
interface Next { template_id: string; values: Record<string, unknown>; starts_on: string | null; written_by: string | null; written_by_name: string | null; written_at: string; published_by: string | null }
const nextOf = async (ctx: Ctx, id: string): Promise<Next | null> => (await query<Next>(`select n.template_id, n.values, to_char(n.starts_on, 'YYYY-MM-DD') as starts_on, n.written_by, u.name as written_by_name, n.written_at, n.published_by from doc_template_next n left join "user" u on u.id = n.written_by where n.agency_id = $1 and n.template_id = $2`, [ctx.agency.id, id]))[0] ?? null;
const log = (ctx: Ctx, t: { id: string; name: string }, summary: string) => audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'document_template', recordId: t.id, recordLabel: t.name, summary, ip: ctx.ip });

async function apply(ctx: Ctx, id: string, values: Record<string, unknown>) {
  const { approved_at, approved_by, ...rest } = values; let saved = await updateRecord(ctx, 'document_template', id, rest);
  if (approved_at) saved = await updateRecord(ctx, 'document_template', id, internal({ approved_at, approved_by }), { system: true }); await query(`delete from doc_template_next where agency_id = $1 and template_id = $2`, [ctx.agency.id, id]); return saved;
}

const template_id = z.uuid().describe('The document template.');
defineAction({
  name: 'get_document_template_state', title: 'Draft, versions and use of a template', effect: 'read', permission: ['document_template.view'], input: z.object({ template_id }),
  description: 'Shows the draft of a document template beside the version in use, its earlier versions with their first day, and the rules, workflows and settings that use it.',
  run: async (ctx, i) => {
    const t = await getTemplate(ctx, i.template_id);
    const versions = await query<{ version: number; created_at: string; created_by_name: string | null }>(`select v.version, v.created_at, u.name as created_by_name from doc_template_version v left join "user" u on u.id = v.created_by where v.agency_id = $1 and v.template_id = $2 order by v.version desc limit 50`, [ctx.agency.id, t.id]);
    return { next: await nextOf(ctx, t.id), versions, uses: await templateUses(ctx.agency.id, t.id) };
  },
});
defineAction({
  name: 'save_document_template_draft', title: 'Save a template draft', effect: 'change', permission: ['document_template.edit'],
  description: 'Keeps changes to a document template that is in use as a draft. The version in use stays as it is until the draft is published.',
  input: z.object({ template_id, values: z.partialRecord(z.enum(EDITABLE), z.unknown()).describe('The changed fields of the template and their new values.') }),
  run: async (ctx, i) => {
    const t = await getTemplate(ctx, i.template_id); if (t.status !== 'active') throw badRequest('Only a template in use has a draft beside it. Save the template itself.');
    if (typeof i.values.body === 'string' && i.values.body.trim()) parseTemplate(i.values.body);
    await query(`insert into doc_template_next (template_id, agency_id, values, written_by, written_at) values ($1,$2,$3,$4,$5) on conflict (template_id) do update set values = (doc_template_next.values - 'approved_at' - 'approved_by') || excluded.values, starts_on = null, published_by = null, written_by = excluded.written_by, written_at = excluded.written_at`, [t.id, ctx.agency.id, JSON.stringify(i.values), ctx.user.id, now()]);
    await log(ctx, t, 'Saved a draft beside the template in use'); return { next: await nextOf(ctx, t.id) };
  },
});
defineAction({
  name: 'publish_document_template', title: 'Publish a template draft', effect: 'change', permission: ['document_template.edit'],
  description: 'Puts the draft of a document template in use, now or from a later day. Documents already made keep the version they were made with.',
  input: z.object({ template_id, starts_on: z.iso.date().nullable().optional().describe('The first day of the new version (YYYY-MM-DD). Leave empty for now.') }),
  run: async (ctx, i) => {
    const t = await getTemplate(ctx, i.template_id); const next = await nextOf(ctx, t.id); if (!next) throw badRequest('This template has no draft.');
    await refuseFaults(ctx.agency.id, { ...t, ...next.values });
    if (i.starts_on && i.starts_on > agencyToday(ctx)) {
      await query(`update doc_template_next set starts_on = $3, published_by = $4 where agency_id = $1 and template_id = $2`, [ctx.agency.id, t.id, i.starts_on, ctx.user.id]);
      await log(ctx, t, `Published the next version from ${usDay(i.starts_on)}`); return { starts_on: i.starts_on };
    }
    await apply(ctx, t.id, next.values); return { starts_on: null };
  },
});
registerNotificationEvent({ key: 'template.approval', group: 'Documents', label: 'A document template needs my approval', defaults: { email: 'instant' } });
defineAction({
  name: 'approve_document_template', title: 'Approve a template', effect: 'change', permission: ['setup.customize'],
  description: 'Records that the wording of a document template, or of its draft, may be used with real members: who approved it and when. The reference of a lawyer is optional. New wording needs a new approval.',
  input: z.object({ template_id, draft: z.boolean().optional().describe('true: the draft beside the version in use.'), lawyer_approval: z.string().trim().max(300).nullable().optional().describe('Which lawyer approved it, and when.'), translator_review: z.string().trim().max(300).nullable().optional().describe('Who reviewed the translation. Needed when the template is not in English.') }),
  run: async (ctx, i) => {
    const t = await getTemplate(ctx, i.template_id); const next = i.draft ? await nextOf(ctx, t.id) : null; if (i.draft && !next) throw badRequest('This template has no draft.'); const v = { ...t, ...next?.values } as Record<string, unknown>;
    if (!String(v.body ?? '').trim() && !t.blank_document_id) throw badRequest('This template has no text yet.');
    await refuseFaults(ctx.agency.id, v, 'be approved');
    if (String(v.language ?? 'English').toLowerCase() !== 'english' && !(i.translator_review ?? String(v.translator_review ?? '')).trim()) throw fieldError('translator_review', 'Enter who reviewed the translation.');
    const set = { approved_at: now().toISOString(), approved_by: ctx.user.id, ...(i.lawyer_approval ? { lawyer_approval: i.lawyer_approval } : {}), ...(i.translator_review ? { translator_review: i.translator_review } : {}) };
    if (next) await query(`update doc_template_next set values = values || $3::jsonb where agency_id = $1 and template_id = $2`, [ctx.agency.id, t.id, JSON.stringify(set)]); else await updateRecord(ctx, 'document_template', t.id, internal(set), { system: true });
    await log(ctx, t, `Approved the wording for members${next ? ' (draft)' : `, version ${t.version ?? 1}`}`); return { approved_at: set.approved_at };
  },
});
defineAction({
  name: 'ask_template_approval', title: 'Ask for a template’s approval', effect: 'change', permission: ['document_template.view'], description: 'Asks the administrators to approve a document template for real members.', input: z.object({ template_id }),
  run: async (ctx, i) => {
    const t = await getTemplate(ctx, i.template_id); if (t.approved_at) throw badRequest('This template is approved already.');
    const who = (await query<{ user_id: string }>(`select user_id from membership where agency_id = $1 and status = 'active' and user_id <> $2 and held_permissions(agency_id, user_id) && array['setup.customize', '*']::text[]`, [ctx.agency.id, ctx.user.id])).map((r) => r.user_id); if (!who.length) throw badRequest('Your agency has no administrator to approve it.');
    await notifyMany(ctx.agency.id, who, { event: 'template.approval', kind: 'template', title: `Approve “${t.name}”`, body: `${ctx.user.name} needs this template for a member.`, link: `/documents/templates/${t.id}` }); await log(ctx, t, 'Asked for approval of the template'); return { asked: who.length };
  },
});
defineAction({
  name: 'discard_document_template_draft', title: 'Discard a template draft', effect: 'change', permission: ['document_template.edit'], input: z.object({ template_id }),
  description: 'Throws away the draft of a document template. The version in use stays.',
  run: async (ctx, i) => { const t = await getTemplate(ctx, i.template_id); await query(`delete from doc_template_next where agency_id = $1 and template_id = $2`, [ctx.agency.id, t.id]); await log(ctx, t, 'Discarded the draft of the template'); return { ok: true }; },
});

/** Versions whose first day has come. The template may have been retired meanwhile: then the draft stays a draft. */
export async function startDueTemplates(): Promise<number> {
  const due = await query<{ template_id: string; agency_id: string; timezone: string; starts_on: string }>(`select n.template_id, n.agency_id, a.timezone, to_char(n.starts_on, 'YYYY-MM-DD') as starts_on from doc_template_next n join agency a on a.id = n.agency_id where n.starts_on <= $1::date + 1`, [now().toISOString()]); let started = 0;
  for (const d of due) if (d.starts_on <= dayIn(d.timezone)) await inAgency(d.agency_id, async () => {
    const { systemCtx } = await import('../workflow/store.js'); const ctx = await systemCtx(d.agency_id); const t = await getTemplate(ctx, d.template_id); const next = await nextOf(ctx, d.template_id);
    if (t.status !== 'active' || !next) { await query(`update doc_template_next set starts_on = null where agency_id = $1 and template_id = $2`, [d.agency_id, d.template_id]); return; }
    await apply(ctx, d.template_id, next.values); started += 1;
  });
  return started;
}
