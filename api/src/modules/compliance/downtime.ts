// Work while the system is down: the procedure, whom to call, and a kit to print ahead of time with paper log sheets, blank forms and what is due.
// Precedents: the downtime toolkit of ONC's SAFER guide "Contingency Planning" (paper forms, a current read-only copy, a practice each year) and the
// business continuity reports of Epic, which print what a site needs before it needs it.
import { keepTags, saveTagged, tagged } from '../../lib/tagged-pdf.js';
import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { addDays, agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { count, usDay } from '../../lib/words.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { getObject } from '../../platform/registry.js';
import { listRecords } from '../../platform/engine.js';
import { refusePaper } from '../clinical/trainees.js';
import { allForms, blanksIn, FORM_LANGUAGES } from '../consents/forms.js';
import { textToPdf } from '../documents/pdf.js';
import { blankPdf } from '../forms/pdf.js';
import { blank, storedBlanks } from '../planforms/blanks.js';
import { blankOf, blanksOf } from '../planforms/hand.js';
import { formSetsFor } from '../planforms/maps.js';
import { protectionOf } from '../planforms/pdf.js';
import { letterheadOf } from '../setup/brand.js';
import { manages } from './flow.js';
import { settingsFor } from './settings.js';
import { openItems } from './work.js';

registerDdl(`create table if not exists downtime_kit (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, made_at timestamptz not null, made_by text not null, made_by_name text not null, parts text[] not null, pages integer not null, apart jsonb not null default '[]')`);

export const KIT_PARTS = { procedure: 'Procedure and contacts', log: 'Paper log sheets', notes: 'Blank contact notes', due: 'What is due in the next 14 days', consents: 'Consent forms', forms: 'Your agency’s forms', plan_forms: 'Health plan forms' } as const;
export type KitPart = keyof typeof KIT_PARTS;
const PARTS = Object.keys(KIT_PARTS) as [KitPart, ...KitPart[]];

/** A starting text. It says "Not confirmed" until the agency saves its own. */
export const STANDARD_STEPS = `1. Check the status page. Tell the privacy officer and your supervisor that the system is down.
2. Take the kit from its place. Write the time the outage began on the first log sheet.
3. Keep seeing members. Record each contact on a log sheet, with the start and end time and your signature.
4. Write each visit on a blank contact note. Ask the member to sign on paper where a form needs a signature.
5. Check what is due before the system is expected back. Meet those dates by phone, fax or mail.
6. When the system is back, enter every contact with the date and time it took place, and scan the signed papers to the member.
7. Mark each line of the log as entered. A supervisor compares the log with the system and keeps it with the incident.`;

interface Apart { title: string; why: string }
const FORMS_ORDER = [{ field: 'name', dir: 'asc' as const }];

/** Every blank that belongs in the kit, by part, without making any of them. */
async function sources(ctx: Ctx) {
  const consents = (await allForms(ctx.agency.id)).filter((f) => f.active && !f.state).flatMap((f) => FORM_LANGUAGES.filter((l) => f.wording[l].status === 'approved').map((l) => ({ form: f, language: l })));
  const own = ctx.can('form_definition.view') ? (await listRecords(ctx, 'form_definition', { filters: [{ field: 'status', op: 'eq', value: 'published' }], sort: FORMS_ORDER, pageSize: 200 })).records : [];
  const payers = await query<Record<string, unknown> & { id: string; name: string }>(`select * from o_payer where agency_id = $1 and deleted_at is null and coalesce(status, 'active') <> 'inactive' order by name`, [ctx.agency.id]);
  const kept = await storedBlanks(); const seen = new Set<string>(); const plan: Array<{ title: string; get: () => Promise<Uint8Array> }> = []; const missing: Apart[] = [];
  for (const p of payers) {
    for (const b of await blanksOf(ctx.agency.id, p.id)) if (!seen.has(b.sha256)) { seen.add(b.sha256); plan.push({ title: `${p.name}: ${b.title}${b.edition ? ` (${b.edition})` : ''}`, get: async () => (await blankOf(ctx.agency.id, b.id)).bytes }); }
    for (const set of formSetsFor(p)) for (const f of set.forms) {
      if (seen.has(f.sha256)) continue; seen.add(f.sha256); const title = `${set.plan}: ${f.title}`;
      if (kept.has(f.sha256)) plan.push({ title, get: () => blank(set, f) }); else missing.push({ title, why: 'The blank is not on file yet. Open the form once to fetch it, or print it from the publisher’s page.' });
    }
  }
  return { consents, own, plan, missing };
}

const W = 792; const H = 612; const EDGE = 40; const INK = rgb(0.1, 0.1, 0.12); const LINE = rgb(0.55, 0.58, 0.63);
/** One log sheet: a line for each contact, and at the end who entered it later. */
function logSheet(doc: PDFDocument, font: PDFFont, bold: PDFFont, agency: string): void {
  const page = doc.addPage([W, H]); let y = H - EDGE;
  page.drawText('Downtime log', { x: EDGE, y: y - 12, size: 15, font: bold, color: INK }); page.drawText(agency, { x: W - EDGE - font.widthOfTextAtSize(agency, 10), y: y - 10, size: 10, font, color: INK }); y -= 34;
  page.drawText('System down from (date and time) ____________________   Back at ____________________   Site ____________________   Sheet ____ of ____', { x: EDGE, y, size: 9.5, font, color: INK }); y -= 14;
  const columns: Array<[string, number]> = [['Date', 58], ['Start', 48], ['End', 48], ['Member name and birth date', 150], ['How (in person, phone, video)', 78], ['Who else took part', 88], ['Staff name and signature', 132], ['Entered by', 62], ['Entered on', 48]];
  const rows = 15; const head = 28; const tall = (y - EDGE - head) / rows; let x = EDGE; const bottom = y - head - rows * tall;
  for (const [title, width] of columns) {
    const words = title.split(' '); const lines: string[] = []; for (const w of words) { const at = lines.length - 1; if (at >= 0 && bold.widthOfTextAtSize(`${lines[at]} ${w}`, 8) < width - 6) lines[at] += ` ${w}`; else lines.push(w); }
    lines.forEach((l, i) => page.drawText(l, { x: x + 3, y: y - 10 - i * 9, size: 8, font: bold, color: INK })); page.drawLine({ start: { x, y }, end: { x, y: bottom }, thickness: 0.6, color: LINE }); x += width;
  }
  page.drawLine({ start: { x, y }, end: { x, y: bottom }, thickness: 0.6, color: LINE });
  page.drawLine({ start: { x: EDGE, y }, end: { x, y }, thickness: 0.8, color: INK }); for (let i = 0; i <= rows; i += 1) page.drawLine({ start: { x: EDGE, y: y - head - i * tall }, end: { x, y: y - head - i * tall }, thickness: i ? 0.5 : 0.8, color: i ? LINE : INK });
}
const BLANK_LINES: Array<[string, number]> = [['Reason for the contact', 2], ['What was done and what the member said', 9], ['Changes in needs, medication, housing or safety', 4], ['Next steps, who does them and by when', 4]];
/** A contact note on paper, with what the note in the system asks for. */
function noteSheet(doc: PDFDocument, font: PDFFont, bold: PDFFont, agency: string): void {
  const page = doc.addPage([H, W]); let y = W - 48; const right = H - 48;
  const row = (text: string) => { page.drawText(text, { x: 48, y, size: 10, font, color: INK }); y -= 24; };
  page.drawText('Contact note', { x: 48, y, size: 15, font: bold, color: INK }); page.drawText(agency, { x: right - font.widthOfTextAtSize(agency, 10), y, size: 10, font, color: INK }); y -= 30;
  row('Member name ________________________________________    Date of birth ____________________'); row('Date ________________    Start time ____________    End time ____________    Site or place ________________'); row('[  ] In person    [  ] Phone    [  ] Video        Language ________________    Interpreter ________________'); row('Others who took part ____________________________________________________________________');
  for (const [title, lines] of BLANK_LINES) { y -= 2; page.drawText(title, { x: 48, y, size: 10, font: bold, color: INK }); y -= 20; for (let i = 0; i < lines; i += 1) { page.drawLine({ start: { x: 48, y }, end: { x: right, y }, thickness: 0.5, color: LINE }); y -= 20; } }
  y -= 4; row('Staff name and title ______________________________________________________________________'); row('Signature ____________________________________________    Date and time ______________________'); row('Entered in the system by ______________________________    Date ______________________________');
}

/** Merge fields become a line to write on. */
const toFill = (t: string) => t.replace(/\{\{[^}]*\}\}/g, '____________________');

async function dueList(ctx: Ctx): Promise<string> {
  const today = agencyToday(ctx); const until = addDays(today, 14); const out: string[] = [`# What is due until ${usDay(until)}`, `As of ${usDay(today)}. This page names members: keep it locked and shred it when a newer kit replaces it.`, ''];
  const items = (await openItems(ctx, false)).filter((i) => i.due_on && i.due_on <= until);
  out.push('## Compliance'); out.push(...(items.length ? items.map((i) => `- ${usDay(i.due_on!)}: ${getObject(i.object)?.label ?? 'Item'} ${i.number ?? i.title}${i.assigned_name ? `, ${i.assigned_name}` : ''}`) : ['Nothing due.']));
  const tasks = await listRecords(ctx, 'task', { filters: [{ field: 'status', op: 'in', value: ['open', 'in_progress', 'waiting'] }, { field: 'due_date', op: 'lte', value: until }], sort: [{ field: 'due_date', dir: 'asc' }], pageSize: 500 });
  const label = (r: Record<string, unknown>, k: string) => (r._labels as Record<string, string> | undefined)?.[k];
  out.push('', '## Tasks'); out.push(...(tasks.records.length ? tasks.records.map((t) => `- ${usDay(String(t.due_date).slice(0, 10))}: ${String(t.subject ?? 'Task')}${label(t, 'member_id') ? `. Member: ${label(t, 'member_id')}` : ''}${label(t, 'assignee_id') ? `. ${label(t, 'assignee_id')}` : ''}`) : ['Nothing due.']));
  if (tasks.total > tasks.records.length) out.push('', `${count(tasks.total - tasks.records.length, 'later task')} not listed.`);
  return out.join('\n');
}

export async function downtimeKit(ctx: Ctx, ask: { parts: KitPart[]; sheets: number }): Promise<{ name: string; bytes: Uint8Array }> {
  if (!manages(ctx)) throw forbidden('Your role cannot make the downtime kit.'); refusePaper(ctx);
  const chosen = PARTS.filter((p) => p === 'procedure' || ask.parts.includes(p)); const has = (p: KitPart) => chosen.includes(p);
  const s = await settingsFor(ctx.agency.id); const from = await sources(ctx); const letterhead = await letterheadOf(ctx.agency); const out = await PDFDocument.create(); const font = await out.embedFont(StandardFonts.Helvetica);
  const inside: string[] = []; const apart: Apart[] = []; const today = agencyToday(ctx); const known = new Set(font.getCharacterSet()); const name = [...ctx.agency.name].map((c) => (known.has(c.codePointAt(0)!) ? c : '?')).join('');
  const append = async (doc: PDFDocument, bytes: Uint8Array) => { const other = await PDFDocument.load(bytes, { updateMetadata: false }); keepTags(other); for (const p of await doc.copyPages(other, other.getPageIndices())) doc.addPage(p); };
  const paper = (title: string, body: string, more: Partial<Parameters<typeof textToPdf>[0]> = {}) => textToPdf({ title, body, agencyName: ctx.agency.name, letterhead: { ...letterhead, footer: null }, fontSize: 10.5, noFooter: true, ...more });
  // The blanks first: the front page says which ones are inside and which have to be printed by themselves.
  const rest = await PDFDocument.create(); tagged(rest); const restFont = await rest.embedFont(StandardFonts.Helvetica); const restBold = await rest.embedFont(StandardFonts.HelveticaBold);
  if (has('log')) { for (let i = 0; i < ask.sheets; i += 1) logSheet(rest, restFont, restBold, name); inside.push(`${count(ask.sheets, 'log sheet')}`); }
  if (has('notes')) { for (let i = 0; i < ask.sheets; i += 1) noteSheet(rest, restFont, restBold, name); inside.push(`${count(ask.sheets, 'blank contact note')}`); }
  if (has('due')) { await append(rest, await paper('What is due', await dueList(ctx))); inside.push('What is due'); }
  if (has('consents')) for (const { form, language } of from.consents) {
    const t = form.wording[language].texts; const title = `${t.title ?? form.name}${language === 'spanish' ? ' (Spanish)' : ''}`; if (blanksIn(t).length) { apart.push({ title, why: 'The wording still has blanks to fill in.' }); continue; }
    const questions = form.questions.map((q) => ({ key: q.key, text: t[`question_${q.key}`] ?? q.text, answers: q.answers.map((a, i) => t[`answer_${q.key}_${i}`] ?? a) }));
    const es = language === 'spanish'; await append(rest, await paper(title, `# ${t.title ?? form.name}\n\n${es ? 'Nombre' : 'Name'}: ______________________________   ${es ? 'Fecha de nacimiento' : 'Date of birth'}: ________________\n\n${toFill(t.body ?? '')}`, { questions, signatureLines: [es ? 'Firma' : 'Signature'], ...(es ? { captions: { signature: 'Firma', date: 'Fecha' } } : {}), ...(form.font_size ? { fontSize: form.font_size } : {}) })); inside.push(title);
  }
  const whole = async (title: string, get: () => Promise<Uint8Array>) => {
    try { const bytes = await get(); if (protectionOf(bytes)) { apart.push({ title, why: 'The publisher protects this file, so it is printed by itself.' }); return; } await append(rest, bytes); inside.push(title); }
    catch (e) { apart.push({ title, why: e instanceof Error && 'statusCode' in e ? e.message : 'The file could not be read. Print it from its own page.' }); }
  };
  if (has('forms')) for (const f of from.own) await whole(String(f.name), async () => (await blankPdf(ctx, String(f.id))).bytes);
  if (has('plan_forms')) { for (const f of from.plan) await whole(f.title, f.get); apart.push(...from.missing); }
  const contacts = [...s.incident_contacts.map((c) => `- ${c.role}: ${c.name}, ${c.phone}${c.email ? `, ${c.email}` : ''}`)];
  const body = [`# Downtime kit`, `Printed ${usDay(today)} by ${ctx.user.name}. Replace it when a form changes, and at least once a year.`, '', '## What to do', s.downtime_steps?.trim() || `${STANDARD_STEPS}\n\nNot confirmed: this is a starting text. Your agency has not saved its own procedure yet.`, '', '## Whom to call', ...(contacts.length ? contacts : ['No contacts are on file. Add them in Compliance settings, Incident contacts.']),
    '', '## In this kit', ...inside.map((t) => `- ${t}`), ...(apart.length ? ['', '## Print these separately', ...apart.map((a) => `- ${a.title}. ${a.why}`)] : [])].join('\n');
  await append(out, await paper('Downtime kit', body)); await append(out, await saveTagged(rest));
  const pages = out.getPages(); const words = `Downtime kit of ${usDay(today)}`; pages.forEach((p, i) => { const { width } = p.getSize(); const t = `${words}, page ${i + 1} of ${pages.length}`; p.drawText(t, { x: (width - font.widthOfTextAtSize(t, 7)) / 2, y: 12, size: 7, font, color: rgb(0.36, 0.42, 0.5) }); });
  out.setTitle('Downtime kit'); out.setProducer('SupportSync'); out.setCreator('SupportSync'); const bytes = await saveTagged(out);
  await query(`insert into downtime_kit (agency_id, made_at, made_by, made_by_name, parts, pages, apart) values ($1,$2,$3,$4,$5,$6,$7)`, [ctx.agency.id, now(), ctx.user.id, ctx.user.name, chosen, pages.length, JSON.stringify(apart)]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'print', object: 'agency', recordId: ctx.agency.id, summary: `Made the downtime kit, ${count(pages.length, 'page')}${has('due') ? ', with the list of what is due' : ''}`, ip: ctx.ip, userAgent: ctx.userAgent });
  return { name: `Downtime kit ${today}.pdf`, bytes };
}

defineAction({
  name: 'show_downtime_kit', title: 'Downtime plan', effect: 'read', permission: ['compliance.manage'], description: 'What to do when the system is down: the procedure, whom to call, what the printed kit holds, and the kits made before.', input: z.object({}),
  run: async (ctx) => {
    if (!manages(ctx)) throw badRequest('Your role cannot open the downtime plan.'); const s = await settingsFor(ctx.agency.id); const from = await sources(ctx);
    const kits = await query(`select id, made_at, made_by_name, parts, pages, apart from downtime_kit where agency_id = $1 order by made_at desc limit 20`, [ctx.agency.id]);
    const [duty] = await query<{ id: string; next_due: string; last_done_on: string | null }>(`select id, next_due::text, last_done_on::text from o_compliance_duty where agency_id = $1 and deleted_at is null and active is not false and standard_key = 'downtime_drill' limit 1`, [ctx.agency.id]);
    return { steps: s.downtime_steps?.trim() || STANDARD_STEPS, confirmed: Boolean(s.downtime_steps?.trim()), contacts: s.incident_contacts, parts: PARTS.map((key) => ({ key, name: KIT_PARTS[key], count: key === 'consents' ? from.consents.length : key === 'forms' ? from.own.length : key === 'plan_forms' ? from.plan.length : null })), missing: from.missing, kits, practice: duty ?? null };
  },
});
defineAction({
  name: 'save_downtime_steps', title: 'Save the downtime procedure', effect: 'change', permission: ['compliance.manage'], description: 'Saves what staff do when the system is down. It is printed on the first page of the downtime kit.', input: z.object({ steps: z.string().trim().min(20, 'Write what staff do, step by step.').max(6000).describe('One step per line.') }),
  run: async (ctx, i) => { if (!manages(ctx)) throw forbidden('Your role cannot change this.'); const { saveSettings } = await import('./settings.js'); await saveSettings(ctx, { downtime_steps: i.steps }); return { saved: true }; },
});
