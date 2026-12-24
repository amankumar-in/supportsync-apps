// The end of the agreement, on the agency's side: its Privacy Officer or administrator says that the final export was opened and is complete, and chooses
// in writing between return and deletion. SupportSync deletes nothing without both (platform-console/tenants/deletion.ts). Research: COMP-195, COMP-196.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { conflict } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { CHOICES, closingOf, keep } from '../platform-console/tenants/closing.js';

const MAY = 'data.approve_disposal';
const open = async (agencyId: string) => { const c = await closingOf(agencyId); if (!c.current) throw conflict('The agreement with SupportSync is not ending.'); return { ...c, current: c.current }; };

defineAction({
  name: 'show_agreement_end', title: 'See how the agreement with SupportSync ends', effect: 'read', permission: [], description: 'The last working day, the final export and the instruction on the agency’s records, while the agreement is ending. Answers null otherwise.', input: z.object({}),
  run: async (ctx) => {
    const { current: c, exports } = await closingOf(ctx.agency.id); if (!c || !(ctx.can(MAY) || ctx.can('data.export'))) return { ending: null };
    return { ending: { last_day: c.last_day, can_decide: ctx.can(MAY), exports, export_at: c.export_at, export_to: c.export_to, choice: c.choice, choice_label: c.choice ? CHOICES[c.choice] : null, choice_by: c.choice_by_name, choice_at: c.keep_at, keep_until: c.keep_until, text: c.keep_text } };
  },
});
defineAction({
  name: 'confirm_final_export', title: 'Confirm the final export', effect: 'final', permission: [MAY], description: 'Records that this person opened the final full export and that the agency has it complete. Needed before SupportSync may delete the agency’s records.',
  input: z.object({ export_id: z.uuid('Export is required.').describe('A finished full export made after the closing started, as show_agreement_end lists them.'), checked: z.literal(true, 'Open the files first.').describe('The person says that the files open and are complete.') }),
  run: async (ctx, i) => {
    const { current, exports } = await open(ctx.agency.id); if (current.export_at) throw conflict('The final export is confirmed already.');
    if (!exports.some((e) => (e as { id: string }).id === i.export_id)) throw fieldError('export_id', 'Export: choose a finished full export with records, documents, health records and the audit log, made after the closing started.');
    await query(`update pc_closing set export_id = $2, export_to = $3, export_at = $4, export_by_name = $3 where id = $1 and state = 'open'`, [current.id, i.export_id, ctx.user.name, now()]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'confirm', object: 'data_export', recordId: i.export_id, summary: 'Confirmed that the final export opens and is complete', ip: ctx.ip, userAgent: ctx.userAgent }); return { ok: true };
  },
});
defineAction({
  name: 'instruct_agreement_end', title: 'Choose return or deletion of the agency’s records', effect: 'final', permission: [MAY], description: 'The agency’s written instruction on its records at the end of the agreement. SupportSync deletes its copy only after it, and not before the chosen date.',
  input: z.object({ choice: z.enum(['return', 'delete'], 'Choose return or deletion.').describe('return: the agency takes its records with the final export, then SupportSync deletes its copy. delete: SupportSync deletes the records and the agency needs nothing more.'), keep_until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date.').nullable().optional().describe('SupportSync deletes nothing before the day after this one.'), text: z.string().trim().max(2000).nullable().optional().describe('Further instructions.') }),
  run: async (ctx, i) => {
    const { current } = await open(ctx.agency.id); if (i.keep_until && i.keep_until < current.last_day) throw fieldError('keep_until', 'Keep until: choose a day after the last working day.');
    await keep(current, { choice: i.choice, text: i.text ?? null, until: i.keep_until ?? null, reference: 'Given in SupportSync', by: ctx.user.name, title: ctx.membership.title ?? ctx.role.name }, ctx.user.name);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'instruct', object: null, recordId: null, summary: `Instructed SupportSync on the agency’s records: ${CHOICES[i.choice]}`, ip: ctx.ip, userAgent: ctx.userAgent }); return { ok: true };
  },
});
