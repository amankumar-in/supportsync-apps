// Giving directory listings to a member: by text, email or on paper, in the member's written language where a translation is on file (EXCH-189), kept on the member's timeline (EXCH-190).
// The words are facts about the programs and nothing about the member. Precedent: findhelp ("share" by text, email or print with the member's name on nothing).
import { type Mail, type MailBlock, mailIn, mailText, small } from '../messaging/mail.js';
import { z } from 'zod';
import type { Ctx } from '../../lib/context.js';
import { now } from '../../lib/clock.js';
import { badRequest, fieldError, notFound } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { defineAction } from '../../platform/actions.js';
import { getRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { sysCreate, sysUpdate } from '../clinical/common.js';
import { documentToPdf, plainBlocks, type Block } from '../documents/doc-pdf.js';
import { langOf } from '../messaging/rules.js';
import { sendToPerson, type SendAnswer } from '../messaging/send.js';
import { letterheadOf } from '../setup/brand.js';
import { hoursWords, type Hours } from './hours.js';

type Lang = 'en' | 'es';
/** Texts of a listing that can be translated. */
export const TRANSLATED = ['description', 'eligibility', 'documents_needed', 'how_to_apply', 'cost_note', 'hours_note'] as const;
const LABEL: Record<Lang, Record<string, string>> = {
  en: { what: 'Services', who: 'Who can get help', bring: 'What to bring', apply: 'How to apply', where: 'Address', hours: 'Hours', phone: 'Phone', email: 'Email', web: 'Website', cost: 'Cost', call: 'Call for the address', title: 'Community resources', free: 'Free', sliding: 'Based on income', medi_cal: 'Covered by Medi-Cal', insurance: 'Insurance', fee: 'There is a fee', ask: 'Please call before you go. Hours and services can change.' },
  es: { what: 'Servicios', who: 'Quién puede recibir ayuda', bring: 'Qué llevar', apply: 'Cómo solicitar', where: 'Dirección', hours: 'Horario', phone: 'Teléfono', email: 'Correo electrónico', web: 'Sitio web', cost: 'Costo', call: 'Llame para pedir la dirección', title: 'Recursos comunitarios', free: 'Gratis', sliding: 'Según sus ingresos', medi_cal: 'Cubierto por Medi-Cal', insurance: 'Seguro médico', fee: 'Tiene costo', ask: 'Por favor llame antes de ir. El horario y los servicios pueden cambiar.' },
};
const text = (v: unknown) => String(v ?? '').trim();
const phoneWords = (v: unknown) => { const d = text(v).replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''); return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : text(v); };
/** A field in the language asked for, else as it stands. */
export function inLanguage(r: RecordRow, key: string, language: string): string { const all = (r.translations ?? {}) as Record<string, Record<string, string> | undefined>; return text(all[language]?.[key]) || text(r[key]); }
/** The listing's own words are in this language: it is English, or its description has a translation. */
export const speaks = (r: RecordRow, language: string): boolean => language === 'english' || Boolean(text(((r.translations ?? {}) as Record<string, Record<string, string> | undefined>)[language]?.description));

interface Line { label: string; value: string }
function facts(r: RecordRow, language: string, lang: Lang): Line[] {
  const L = LABEL[lang]; const t = (k: string) => inLanguage(r, k, language); const place = [text(r.city), [text(r.state), text(r.zip)].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const where = r.confidential_address === true ? [text(r.city), L.call!].filter(Boolean).join('. ') : [[text(r.street), text(r.unit)].filter(Boolean).join(' '), place].filter(Boolean).join(', ');
  const cost = [r.cost && r.cost !== 'unknown' ? L[String(r.cost)] : '', t('cost_note')].filter(Boolean).join('. ');
  return [[L.what, t('description')], [L.who, t('eligibility')], [L.bring, t('documents_needed')], [L.apply, t('how_to_apply')], [L.where, where], [L.hours, [hoursWords(r.hours as Hours | null, lang), t('hours_note')].filter(Boolean).join('. ')], [L.phone, r.phone ? phoneWords(r.phone) : ''], [L.email, text(r.email)], [L.web, text(r.website)], [L.cost, cost]].filter(([, v]) => v).map(([label, value]) => ({ label: label!, value: value! }));
}
/** A text message holds what a person needs to go or call; an email holds everything. */
const forText = (list: RecordRow[], language: string, lang: Lang) => list.map((r) => { const f = facts(r, language, lang); const L = LABEL[lang]; const one = (label: string) => f.find((x) => x.label === label)?.value; return [text(r.name), one(L.where!), one(L.phone!), one(L.web!)].filter(Boolean).join('\n'); }).join('\n\n');

const mailOfListings = (list: RecordRow[], language: string, lang: Lang): Mail => mailIn(lang, LABEL[lang].title!, ...list.flatMap((r): MailBlock[] => [{ kind: 'heading', text: text(r.name) }, { kind: 'facts', facts: facts(r, language, lang) }]), small(LABEL[lang].ask!));

const ids = z.array(z.uuid()).min(1).max(10).describe('The listings, at most 10.'); const MAX_TEXT = 3;
async function listings(ctx: Ctx, wanted: string[]): Promise<RecordRow[]> { const out: RecordRow[] = []; for (const id of new Set(wanted)) { const r = await getRecord(ctx, 'resource', id); if (r.status !== 'active') throw badRequest(`${text(r.name)} is closed.`); out.push(r); } return out; }
/** What goes to the member by one way: the words, and whether the rules let it go. `ask` only asks. */
async function go(ctx: Ctx, member: RecordRow, list: RecordRow[], way: 'text' | 'email', language: string, ask: boolean, share?: { id: string; episodeId: string | null }): Promise<{ words: string; answer: SendAnswer }> {
  const lang = langOf(language); const mail = way === 'email' ? mailOfListings(list, language, lang) : null; const words = mail ? mailText(mail) : forText(list, language, lang);
  if (way === 'text' && list.length > MAX_TEXT) return { words, answer: { sent: false, reasons: [`A text message holds at most ${MAX_TEXT} listings. Send an email or print them.`], checks: [] } };
  return { words, answer: await sendToPerson({ agencyId: ctx.agency.id, userId: ctx.user.id, to: { memberId: member.id }, channel: way === 'text' ? 'sms' : 'email', use: 'resources', words, ...(mail ? { mail: { en: mail, es: mail } } : {}), ...(way === 'email' ? { subject: LABEL[lang].title! } : {}), ...(share ? { about: { object: 'resource_share', id: share.id }, episodeId: share.episodeId, key: `resource_share:${share.id}` } : {}), ask }) };
}
const writtenIn = (m: RecordRow) => text(m.written_language) || 'english';

defineAction({
  name: 'check_resource_share', title: 'Prepare listings for a member', effect: 'read', permission: ['resource.view', 'member.view'], description: 'Shows what a member would receive about chosen listings, in which language, and which ways of sending are possible. Nothing is sent.',
  input: z.object({ member_id: z.uuid().describe('The member.'), resource_ids: ids }),
  run: async (ctx, i) => {
    const member = await getRecord(ctx, 'member', i.member_id); const list = await listings(ctx, i.resource_ids); const language = writtenIn(member); const [sms, mail] = [await go(ctx, member, list, 'text', language, true), await go(ctx, member, list, 'email', language, true)]; const said = (a: SendAnswer) => (a.sent ? { ok: true, reasons: [] as string[], waits: a.waits } : { ok: false, reasons: a.reasons, waits: null });
    return { language, not_translated: list.filter((r) => !speaks(r, language)).map((r) => ({ id: r.id, name: text(r.name) })), text: { words: sms.words, ...said(sms.answer) }, email: { words: mail.words, ...said(mail.answer) } };
  },
});
defineAction({
  name: 'share_resources', title: 'Share listings with a member', effect: 'final', permission: ['resource_share.create', 'member.view'], description: 'Gives directory listings to a member by text message, email, on paper or in conversation, and records it on the member’s timeline.',
  input: z.object({ member_id: z.uuid().describe('The member.'), episode_id: z.uuid().nullish().describe('The case it belongs to.'), resource_ids: ids, method: z.enum(['text', 'email', 'print', 'told']).describe('How the member gets them.') }),
  run: async (ctx, i) => {
    const member = await getRecord(ctx, 'member', i.member_id); const list = await listings(ctx, i.resource_ids); const language = writtenIn(member);
    if (i.episode_id && (await getRecord(ctx, 'episode', i.episode_id)).member_id !== member.id) throw fieldError('episode_id', 'Choose an episode of this member.');
    // Asked before anything is written: a message that may not go leaves no record of having been given.
    if (i.method === 'text' || i.method === 'email') { const { answer } = await go(ctx, member, list, i.method, language, true); if (!answer.sent) throw fieldError('method', answer.reasons.join(' ')); }
    const share = await sysCreate(ctx, 'resource_share', { member_id: member.id, episode_id: i.episode_id ?? null, items: list.map((r) => r.id), summary: list.map((r) => text(r.name)).join('; ').slice(0, 1000), method: i.method, language, shared_at: now().toISOString(), shared_by: ctx.user.id });
    let waits: string | null = null; if (i.method === 'text' || i.method === 'email') { const { answer } = await go(ctx, member, list, i.method, language, false, { id: share.id, episodeId: i.episode_id ?? null }); if (!answer.sent) throw badRequest(answer.reasons.join(' ')); waits = answer.waits; if (answer.messageId) await sysUpdate(ctx, 'resource_share', share.id, { message_id: answer.messageId }); }
    return { id: share.id, waits, shared: count(list.length, 'listing') };
  },
});

/** Letters the fonts of a printed page have. Any other language is printed in English, and the page says so to staff beforehand. */
const printable = (v: string) => !/[^\u0000-\u00ff\u2010-\u201f\u2022\u2026]/.test(v);
export async function sharePaper(ctx: Ctx, shareId: string): Promise<{ bytes: Buffer; name: string; memberId: string; listings: number }> {
  const share = await getRecord(ctx, 'resource_share', shareId); const wanted = Array.isArray(share.items) ? share.items as string[] : []; if (!wanted.length) throw notFound('Listings'); const asked = text(share.language) || 'english'; const lang = langOf(asked); const L = LABEL[lang];
  const list: RecordRow[] = []; for (const id of wanted) list.push(await getRecord(ctx, 'resource', id));
  const blocks: Block[] = list.flatMap((r): Block[] => { const own = facts(r, asked, lang); const lines = own.every((x) => printable(x.value)) ? own : facts(r, 'english', lang); return [{ kind: 'heading', text: text(r.name) }, ...lines.map((x): Block => ({ kind: 'words', lead: `${x.label}:`, blocks: plainBlocks(x.value) }))]; });
  const bytes = Buffer.from(await documentToPdf({ title: L.title!, agency: ctx.agency.name, letterhead: await letterheadOf(ctx.agency), facts: [], blocks: [...blocks, { kind: 'about', text: L.ask! }], footer: L.title! }));
  return { bytes, name: `${L.title}.pdf`, memberId: String(share.member_id), listings: list.length };
}
