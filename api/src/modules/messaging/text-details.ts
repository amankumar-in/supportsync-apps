// "Details by text": a text to a member tells the day, time or place of something only after the member was told that texts are not encrypted, and wants that all the same. The words of that warning are
// the agency's own template, approved by its lawyer. What was read to the member, when and by whom is kept; it can be turned off at any moment.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { getRecord } from '../../platform/engine.js';
import { langOf, pickVariant } from './rules.js';
import { templatesFor } from './service.js';
import { messagingSettings } from './settings.js';

export interface TextDetailRow { id: string; how: 'told' | 'read' | 'paper'; language: string; words: string; shown_at: string; shown_by_name: string | null; ended_at: string | null; ended_why: string | null; ended_by_name: string | null }

/** Whether a text to this member may tell details. The setting "all" is the agency's own decision and stands as not confirmed. */
export async function detailsAllowed(agency: Parameters<typeof messagingSettings>[0] & { id: string }, memberId: string): Promise<boolean> {
  return messagingSettings(agency).textDetails === 'all' || (await query(`select 1 from msg_text_detail where agency_id = $1 and member_id = $2 and ended_at is null limit 1`, [agency.id, memberId])).length > 0;
}
/** The approved warning in the member's language, or null while there is none. */
async function warningFor(agencyId: string, language: string | null): Promise<{ words: string; language: string; versionId: string | null } | null> {
  const [root] = await query<{ id: string }>(`select id from o_message_template where agency_id = $1 and used_for = 'text_warning' and variant_of_id is null and approved and coalesce(active, true) and deleted_at is null limit 1`, [agencyId]); if (!root) return null;
  const { template, usedFallback } = pickVariant(await templatesFor(agencyId, null), root.id, language ?? 'english'); if (!template || (usedFallback && langOf(language) !== 'en')) return null;
  const [version] = await query<{ id: string }>(`select id from msg_template_version where template_id = $1 and state = 'approved' limit 1`, [template.id]); return { words: template.body, language: template.language ?? 'english', versionId: version?.id ?? null };
}
const member_id = z.uuid().describe('The member.');
async function look(ctx: Ctx, id: string) {
  const m = await getRecord(ctx, 'member', id); const rows = await query<TextDetailRow>(`select d.id, d.how, d.language, d.words, d.shown_at, u.name as shown_by_name, d.ended_at, d.ended_why, e.name as ended_by_name from msg_text_detail d left join "user" u on u.id = d.shown_by left join "user" e on e.id = d.ended_by where d.agency_id = $1 and d.member_id = $2 order by d.shown_at desc limit 50`, [ctx.agency.id, id]);
  const warning = await warningFor(ctx.agency.id, m.written_language as string | null);
  return { on: rows.some((r) => !r.ended_at), for_all: messagingSettings(ctx.agency).textDetails === 'all', history: rows, warning, missing: warning ? null : 'The warning about unencrypted texts is not approved in the member’s language. An administrator approves it in Message templates.', held: m.safety_hold === true };
}
defineAction({ name: 'get_text_details', title: 'Details by text', effect: 'read', permission: ['member.view'], description: 'Whether texts to a member may tell the day, time and place of an appointment, the warning to read to them first, and the history.', input: z.object({ member_id }), run: (ctx, i) => look(ctx, i.member_id) });
defineAction({
  name: 'allow_text_details', title: 'Allow details in texts', effect: 'change', permission: ['conversation.edit'], description: 'Records that the member was told texts are not encrypted and still wants the day, time and place of appointments in them. Only after the member really heard or read the warning and agreed.',
  input: z.object({ member_id, how: z.enum(['told', 'read', 'paper']).describe('told: read out to the member. read: the member read it. paper: signed on paper.'), agreed: z.literal(true).describe('The member agreed after the warning.') }),
  run: async (ctx, i) => {
    const s = await look(ctx, i.member_id); if (s.on) throw conflict('Text details are already on for this member.'); if (s.held) throw badRequest('The member has a safety hold. Details can’t be sent by text.'); if (!s.warning) throw badRequest(s.missing!);
    await query(`insert into msg_text_detail (agency_id, member_id, how, language, words, version_id, shown_at, shown_by) values ($1,$2,$3,$4,$5,$6,$7,$8)`, [ctx.agency.id, i.member_id, i.how, s.warning.language, s.warning.words, s.warning.versionId, now(), ctx.user.id]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'member', recordId: i.member_id, recordLabel: null, summary: 'Recorded that the member heard the unencrypted text warning and wants details in texts', ip: ctx.ip }); return { ok: true };
  },
});
defineAction({
  name: 'stop_text_details', title: 'Stop details in texts', effect: 'change', permission: ['conversation.edit'], description: 'Texts to this member no longer tell the day, time or place of an appointment.', input: z.object({ member_id, why: z.string().max(300).nullable().optional().describe('Why it ended.') }),
  run: async (ctx, i) => {
    await getRecord(ctx, 'member', i.member_id); const gone = await query(`update msg_text_detail set ended_at = $3, ended_by = $4, ended_why = $5 where agency_id = $1 and member_id = $2 and ended_at is null returning id`, [ctx.agency.id, i.member_id, now(), ctx.user.id, i.why?.trim() || null]); if (!gone.length) throw conflict('Text details aren’t on for this member.');
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'member', recordId: i.member_id, recordLabel: null, summary: 'Turned off details in texts', reason: i.why ?? null, ip: ctx.ip }); return { ok: true };
  },
});
