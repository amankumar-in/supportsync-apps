// Text phrases: a short name typed as .name in a note or form becomes the full text. Precedent: Epic SmartPhrases.
// A phrase is one person's own, or the agency's for all staff. It holds wording, never a finding about a member.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { forbidden, notFound } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { getRecord } from '../../platform/engine.js';

registerDdl(
  `create table if not exists text_phrase (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, user_id text, shortcut text not null, body text not null, updated_by text not null, updated_at timestamptz not null)`,
  `create unique index if not exists text_phrase_one on text_phrase (agency_id, coalesce(user_id, ''), shortcut)`,
);
interface Phrase { id: string; user_id: string | null; shortcut: string; body: string; updated_at: Date }

/** Words in double braces that are filled in when the phrase is used. */
export const PHRASE_FIELDS = ['member.first_name', 'member.name', 'member.age', 'member.date_of_birth', 'today', 'me'] as const;
const forAll = (ctx: Ctx) => ctx.can('setup.customize');
const usDay = (v: unknown) => { const d = String(v instanceof Date ? v.toISOString() : v ?? '').slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d.slice(5, 7)}/${d.slice(8)}/${d.slice(0, 4)}` : ''; };
const ageOn = (born: unknown, day: string) => { const b = String(born instanceof Date ? born.toISOString() : born ?? '').slice(0, 10); return b ? String(Number(day.slice(0, 4)) - Number(b.slice(0, 4)) - (day.slice(5) < b.slice(5) ? 1 : 0)) : ''; };
/** A field with nothing on file stays as an empty blank, so the writer sees it. */
export function fillPhrase(body: string, facts: Record<string, string>): string { return body.replace(/\{\{\s*([a-z_.]+)\s*\}\}/g, (all, key: string) => ((PHRASE_FIELDS as readonly string[]).includes(key) ? facts[key] || '___' : all)); }

/** Fills in what is known without a member. */
const always = (ctx: Ctx) => ({ today: usDay(agencyToday(ctx)), me: ctx.user.name });
defineAction({
  name: 'list_text_phrases', title: 'List text phrases', effect: 'read', permission: [], description: 'The text phrases this person can use in notes, forms and messages: their own and the agency’s. With a member, the fields in the text are filled in from that member’s record.',
  input: z.object({ member_id: z.uuid().nullable().optional().describe('The member the note is about. Left out: the text keeps its fields.') }),
  run: async (ctx, i) => {
    // Note writers use them in notes, and whoever writes messages uses them there (SCRM-149).
    if (!ctx.can('note.view') && !ctx.can('conversation.view')) throw forbidden('Your role cannot use text phrases.');
    const all = await query<Phrase>(`select id, user_id, shortcut, body, updated_at from text_phrase where agency_id = $1 and (user_id is null or user_id = $2) order by shortcut, user_id nulls last`, [ctx.agency.id, ctx.user.id]);
    const m = i.member_id ? await getRecord(ctx, 'member', i.member_id) : null; const day = agencyToday(ctx);
    const facts: Record<string, string> = m ? { 'member.first_name': String(m.preferred_name || m.first_name || ''), 'member.name': `${m.first_name ?? ''} ${m.last_name ?? ''}`.trim(), 'member.age': ageOn(m.date_of_birth, day), 'member.date_of_birth': usDay(m.date_of_birth), today: usDay(day), me: ctx.user.name } : {};
    // A person's own phrase wins over the agency's of the same name.
    const own = new Set(all.filter((p) => p.user_id).map((p) => p.shortcut)); const phrases = m ? all.filter((p) => p.user_id || !own.has(p.shortcut)) : all;
    return { can_share: forAll(ctx), fields: PHRASE_FIELDS, phrases: phrases.map((p) => ({ id: p.id, shortcut: p.shortcut, body: p.body, text: m ? fillPhrase(p.body, facts) : p.body.replace(/\{\{\s*(today|me)\s*\}\}/g, (_, k: 'today' | 'me') => always(ctx)[k]), shared: !p.user_id, updated_at: p.updated_at })) };
  },
});
defineAction({
  name: 'save_text_phrase', title: 'Save a text phrase', effect: 'change', permission: ['note.create'], description: 'Adds or changes a text phrase. Typing a period and its name in a note puts the text in. Fields such as {{member.first_name}} are filled in when it is used.',
  input: z.object({
    phrase_id: z.uuid().optional().describe('The phrase to change. Left out: a new one.'), shortcut: z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9_-]{1,29}$/, 'Use 2 to 30 letters, digits, hyphens, or underscores. Start with a letter.').describe('The name typed after a period, for example homevisit.'),
    body: z.string().trim().min(1, 'Text is required.').max(5000, 'Use 5,000 characters or fewer.').describe('The text it becomes.'), shared: z.boolean().default(false).describe('true: all staff can use it. Needs permission to customize the agency.'),
  }),
  run: async (ctx, i) => {
    const [before] = i.phrase_id ? await query<Phrase>(`select * from text_phrase where id = $1 and agency_id = $2 and (user_id is null or user_id = $3)`, [i.phrase_id, ctx.agency.id, ctx.user.id]) : []; if (i.phrase_id && !before) throw notFound('Text phrase');
    if ((i.shared || (before && !before.user_id)) && !forAll(ctx)) throw forbidden('Your role cannot change text phrases for all staff.');
    const bad = [...i.body.matchAll(/\{\{\s*([^}]*?)\s*\}\}/g)].map((x) => x[1]!).find((f) => !(PHRASE_FIELDS as readonly string[]).includes(f)); if (bad !== undefined) throw fieldError('body', `{{${bad}}} is not a field. Use ${PHRASE_FIELDS.map((f) => `{{${f}}}`).join(', ')}.`);
    const owner = i.shared ? null : ctx.user.id; const [same] = await query<{ id: string }>(`select id from text_phrase where agency_id = $1 and user_id is not distinct from $2 and shortcut = $3 and id is distinct from $4`, [ctx.agency.id, owner, i.shortcut, before?.id ?? null]); if (same) throw fieldError('shortcut', `.${i.shortcut} is already used.`);
    const [p] = before ? await query<Phrase>(`update text_phrase set user_id = $2, shortcut = $3, body = $4, updated_by = $5, updated_at = $6 where id = $1 returning *`, [before.id, owner, i.shortcut, i.body, ctx.user.id, now()]) : await query<Phrase>(`insert into text_phrase (agency_id, user_id, shortcut, body, updated_by, updated_at) values ($1, $2, $3, $4, $5, $6) returning *`, [ctx.agency.id, owner, i.shortcut, i.body, ctx.user.id, now()]);
    if (i.shared || (before && !before.user_id)) await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: `${before ? 'Changed' : 'Added'} the text phrase .${i.shortcut} for all staff`, ip: ctx.ip });
    return { phrase: { id: p!.id, shortcut: p!.shortcut, body: p!.body, shared: !p!.user_id } };
  },
});
defineAction({
  name: 'delete_text_phrase', title: 'Delete a text phrase', effect: 'change', permission: ['note.create'], description: 'Deletes a text phrase. Notes that used it keep their text.', input: z.object({ phrase_id: z.uuid('Text phrase is required.').describe('The phrase.') }),
  run: async (ctx, i) => { const [p] = await query<Phrase>(`select * from text_phrase where id = $1 and agency_id = $2 and (user_id is null or user_id = $3)`, [i.phrase_id, ctx.agency.id, ctx.user.id]); if (!p) throw notFound('Text phrase'); if (!p.user_id && !forAll(ctx)) throw forbidden('Your role cannot change text phrases for all staff.'); await query(`delete from text_phrase where id = $1`, [p.id]); if (!p.user_id) await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: `Deleted the text phrase .${p.shortcut} for all staff`, ip: ctx.ip }); return { ok: true }; },
});
