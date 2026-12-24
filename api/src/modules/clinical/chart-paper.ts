// The chart on paper: the parts and days a person chooses become one PDF, with who printed it and page numbers on every page (CLIN-276).
// It holds the same pages as the fixed copies in Documents. Precedent: Epic's Release of Information "print chart", for use inside the agency.
// A copy that leaves the agency goes through a records request, which checks what may be shared.
import { keepTags, saveTagged } from '../../lib/tagged-pdf.js';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { Ctx } from '../../lib/context.js';
import { assertCan } from '../../lib/context.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { count, usDay } from '../../lib/words.js';
import { audit } from '../../platform/audit.js';
import { agencyPicklists, getRecord, listRecords } from '../../platform/engine.js';
import type { Filter, RecordRow } from '../../platform/types.js';
import { documentToPdf } from '../documents/doc-pdf.js';
import { textToPdf } from '../documents/pdf.js';
import { KINDS } from '../documents/record-copies.js';
import { letterheadOf } from '../setup/brand.js';
import { refusePaper } from './trainees.js';

export const CHART_PARTS = ['summary', 'care_plans', 'notes', 'assessments'] as const;
export type ChartPart = (typeof CHART_PARTS)[number];
const NEEDS: Record<ChartPart, string> = { summary: 'diagnosis.view', care_plans: 'care_plan.view', notes: 'note.view', assessments: 'form_response.view' };
const MOST = 300;

/** Problems, medications, allergies and immunizations as they stand today. */
async function summary(ctx: Ctx, memberId: string): Promise<{ body: string; left: number }> {
  const lists = new Map((await agencyPicklists(ctx.agency.id)).map((l) => [l.key, new Map(l.options.map((o) => [o.value, o.label]))])); const say = (list: string, v: unknown) => (v ? lists.get(list)?.get(String(v)) ?? '' : '');
  let left = 0; const parts: string[] = [];
  const part = async (object: string, title: string, sort: string, filters: Filter[], line: (r: RecordRow) => Array<string | null | undefined | false>) => {
    if (!ctx.can(`${object}.view`)) return; const { records } = await listRecords(ctx, object, { filters: [{ field: 'member_id', op: 'eq', value: memberId }, ...filters], sort: [{ field: sort, dir: 'asc' }], pageSize: 500 });
    const shown = records.filter((r) => r.sensitive !== true); left += records.length - shown.length;
    parts.push(`## ${title}\n${shown.length ? shown.map((r) => `- ${line(r).filter(Boolean).join(', ').replace(/\n/g, ' ')}`).join('\n') : 'None recorded'}`);
  };
  await part('diagnosis', 'Problems', 'description', [{ field: 'status', op: 'eq', value: 'active' }], (r) => [`${[r.code, r.description].filter(Boolean).join(' ')}`, r.onset_date ? `since ${usDay(String(r.onset_date).slice(0, 10))}` : null]);
  await part('allergy', 'Allergies', 'allergen', [{ field: 'status', op: 'eq', value: 'active' }], (r) => [r.no_known_allergies ? 'No known allergies' : String(r.allergen ?? ''), r.reaction as string | null, say('allergy_severity', r.severity)]);
  await part('medication', 'Medications', 'name', [{ field: 'status', op: 'eq', value: 'active' }], (r) => [r.name as string, r.dose as string | null, say('med_route', r.route), r.frequency as string | null, r.prescriber ? `prescribed by ${String(r.prescriber)}` : null]);
  await part('immunization', 'Immunizations', 'vaccine', [{ field: 'status', op: 'in', value: ['given', 'reported'] }], (r) => [r.vaccine as string, r.given_on ? usDay(String(r.given_on).slice(0, 10)) : null]);
  return { body: parts.join('\n\n'), left };
}

export async function chartPaper(ctx: Ctx, memberId: string, ask: { parts: ChartPart[]; from?: string | null; to?: string | null }): Promise<{ name: string; bytes: Uint8Array; records: number; left: number }> {
  refusePaper(ctx); assertCan(ctx, 'member.view'); if (!ask.parts.length) throw badRequest('Choose at least one part of the chart.');
  if (ask.from && ask.to && ask.from > ask.to) throw badRequest('“From” cannot be after “To”.');
  for (const p of ask.parts) assertCan(ctx, NEEDS[p]); const member = await getRecord(ctx, 'member', memberId, { audit: true }); if (!member) throw notFound('Member');
  const letterhead = await letterheadOf(ctx.agency); const out = await PDFDocument.create(); let left = 0; let records = 0; const open: Array<[number, number]> = [];
  const add = async (bytes: Uint8Array | Buffer, waiting = false) => { const src = await PDFDocument.load(bytes, { updateMetadata: false }); keepTags(src); const start = out.getPageCount(); for (const p of await out.copyPages(src, src.getPageIndices())) out.addPage(p); if (waiting) open.push([start, out.getPageCount()]); };
  if (ask.parts.includes('summary')) { const s = await summary(ctx, memberId); left += s.left; records += 1; await add(await textToPdf({ title: 'Chart summary', agencyName: ctx.agency.name, letterhead, fontSize: 10, noFooter: true, body: `# Chart summary\nMember: ${member.first_name} ${member.last_name}\nDate of birth: ${member.date_of_birth ? usDay(String(member.date_of_birth).slice(0, 10)) : 'Not recorded'}\nMember number: ${String(member.number ?? '')}\nAs of: ${usDay(agencyToday(ctx))}\n\n${s.body}` })); }
  const sources = [
    { part: 'care_plans', object: 'care_plan', day: 'start_date', filters: [{ field: 'status', op: 'not_in', value: ['draft', 'in_review', 'returned'] }] },
    { part: 'assessments', object: 'form_response', day: 'administered_on', filters: [{ field: 'status', op: 'in', value: ['signed', 'amended'] }] },
    { part: 'notes', object: 'note', day: 'service_date', filters: [{ field: 'status', op: 'in', value: ['signed', 'amended', 'pending_cosign'] }] },
  ] as const;
  for (const s of sources) {
    if (!ask.parts.includes(s.part)) continue;
    const found = await listRecords(ctx, s.object, { filters: [{ field: 'member_id', op: 'eq', value: memberId }, ...(s.filters as unknown as Filter[]), ...(ask.from ? [{ field: s.day, op: 'gte', value: ask.from } as Filter] : []), ...(ask.to ? [{ field: s.day, op: 'lte', value: ask.to } as Filter] : [])], sort: [{ field: s.day, dir: 'asc' }], pageSize: MOST + 1 });
    if (found.total > MOST) throw badRequest(`${found.total} records are more than one file can hold. Choose fewer days.`);
    // A restricted record is printed on its own page, never as one of many.
    const shown = found.records.filter((r) => r.sensitive !== true); left += found.records.length - shown.length;
    for (const r of shown) {
      const c = await KINDS[s.object]!.make(ctx, r.id); if (!c) continue; if (c.sensitive) { left += 1; continue; } records += 1;
      await add(c.document ? await documentToPdf({ ...c.document, title: c.title, agency: ctx.agency.name, letterhead: { ...letterhead, footer: null }, footer: c.footer }) : await textToPdf({ title: c.title, body: `# ${c.title}\n${c.body ?? ''}`, agencyName: ctx.agency.name, letterhead: { ...letterhead, footer: null }, footer: c.footer, fontSize: 10 }), r.status === 'pending_cosign');
    }
  }
  if (!records) throw badRequest(left ? 'Only restricted records match. Open and print each one on its own page.' : 'No records match these dates.');
  const font = await out.embedFont(StandardFonts.Helvetica); const known = new Set(font.getCharacterSet()); const safe = (t: string) => [...t].map((c) => (known.has(c.codePointAt(0)!) ? c : '?')).join('');
  const who = `${member.first_name} ${member.last_name}${member.date_of_birth ? `, born ${usDay(String(member.date_of_birth).slice(0, 10))}` : ''}`; const when = now().toLocaleString('en-US', { timeZone: ctx.agency.timezone, dateStyle: 'medium', timeStyle: 'short' }); const pages = out.getPages(); const quiet = rgb(0.36, 0.42, 0.5);
  pages.forEach((p, i) => {
    const { width, height } = p.getSize(); const right = `Page ${i + 1} of ${pages.length}`; p.drawText(safe(who), { x: 54, y: height - 26, size: 8, font, color: quiet }); p.drawText(right, { x: width - 54 - font.widthOfTextAtSize(right, 8), y: height - 26, size: 8, font, color: quiet });
    p.drawText(safe(`Printed by ${ctx.user.name}, ${when}${left ? `. ${count(left, 'restricted record')} left out` : ''}`), { x: 54, y: 18, size: 8, font, color: quiet });
    if (open.some(([a, b]) => i >= a && i < b)) { const words = 'Not final: waiting for co-signature'; p.drawText(words, { x: width / 2 - font.widthOfTextAtSize(words, 9) / 2, y: height - 26, size: 9, font, color: rgb(0.7, 0.15, 0.15) }); }
  });
  out.setTitle('Chart'); out.setProducer('SupportSync'); out.setCreator('SupportSync');
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'print', object: 'member', recordId: memberId, recordLabel: String(member._name ?? ''), summary: `Printed ${count(records, 'record')} of the chart${ask.from || ask.to ? `, ${[ask.from && `from ${usDay(ask.from)}`, ask.to && `to ${usDay(ask.to)}`].filter(Boolean).join(' ')}` : ''}`, rows: records, ip: ctx.ip, userAgent: ctx.userAgent });
  return { name: `Chart ${String(member.number ?? '')}.pdf`, bytes: await saveTagged(out), records, left };
}
