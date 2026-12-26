// A completed form on paper: the agency's header and logo, page numbers, a blank copy with fillable boxes for people who write by hand, and,
// where the agency has its own PDF, that PDF with the answers in its boxes. Signatures are drawn only by the signing engine, never here.
import { saveTagged, tagged } from '../../lib/tagged-pdf.js';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from '@cantoo/pdf-lib';
import type { Ctx } from '../../lib/context.js';
import { drawLine, linesFor, simplified } from '../../lib/any-script.js';
import { audit } from '../../platform/audit.js';
import { getRecord } from '../../platform/engine.js';
import { allFields, buildPrintPayload, evaluateForm, formWords, isSignature, tr, type Lang, type FormDefinition, type FormField, type PrintPayload } from '../clinical/forms-eval.js';
import { assertLicensed, printResponse, publishedForm } from '../clinical/forms.js';
import { getDocument } from '../documents/files.js';
import { readBlob } from '../documents/storage.js';
import { ifMissing } from '../../lib/errors.js';
import { settingsNow, themeOf, type FormTheme } from './governance.js';
import { filledPdf } from './own-pdf.js';
import { rulesOf, type FormRules } from './rules.js';

const ACCENT: Record<FormTheme['accent'], [number, number, number]> = { coral: [0.66, 0.2, 0.13], blue: [0.1, 0.3, 0.6], teal: [0.05, 0.4, 0.42], green: [0.13, 0.4, 0.2], plum: [0.42, 0.16, 0.4], slate: [0.22, 0.27, 0.34] };
const WIDTH = 612; const HEIGHT = 792; const EDGE = 54;

export const wrap = (text: string, font: PDFFont, size: number, width: number): string[] => linesFor(text, font, size, width);

/** Writes down the pages, starting a new one when the last is full, then adds the header and "Page n of m" to each. */
async function writer(agencyName: string, title: string, theme: FormTheme, print: FormRules['print'] = null, lang = 'en-US') {
  const doc = await PDFDocument.create(); doc.setTitle(simplified(title)); const tags = tagged(doc);
  const font = await doc.embedFont(StandardFonts.Helvetica); const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const [r, g, b] = ACCENT[theme.accent]; const accent = rgb(r, g, b);
  const logo = theme.logo?.startsWith('data:image/png') ? await doc.embedPng(theme.logo) : theme.logo?.startsWith('data:image/jp') ? await doc.embedJpg(theme.logo) : null;
  let page!: PDFPage; let y = 0;
  const add = () => { page = doc.addPage([WIDTH, HEIGHT]); y = HEIGHT - 96; };
  add();
  const room = (need: number) => { if (y - need < 60) add(); };
  const text = (value: string, o: { size?: number; bold?: boolean; accent?: boolean; indent?: number; gap?: number } = {}) => {
    const size = o.size ?? 10; const face = o.bold ? bold : font;
    tags.as(o.bold && size >= 14 ? 'H1' : o.bold && size >= 12 ? 'H2' : o.bold && size >= 11 ? 'H3' : 'P', () => { for (const line of wrap(value, face, size, WIDTH - 2 * EDGE - (o.indent ?? 0))) { room(size + 4); drawLine(page, line, { x: EDGE + (o.indent ?? 0), y: y - size, size, font: face, bold: o.bold, color: o.accent ? accent : rgb(0.1, 0.1, 0.12), width: WIDTH - 2 * EDGE - (o.indent ?? 0) }); y -= size + 4; } });
    y -= o.gap ?? 2;
  };
  const finish = async () => {
    const pages = doc.getPages();
    pages.forEach((p, i) => tags.quiet(() => {
      const heading = print?.heading || agencyName; const under = (print?.subheading || title).slice(0, 120); const at = print?.logoAt ?? 'left';
      const mark = logo && print?.logo !== false ? { image: logo, ...logo.scaleToFit(96, 30) } : null;
      if (mark) p.drawImage(mark.image, { x: at === 'left' ? EDGE : at === 'right' ? WIDTH - EDGE - mark.width : (WIDTH - mark.width) / 2, y: HEIGHT - 62, width: mark.width, height: mark.height });
      const x = mark && at === 'left' ? EDGE + mark.width + 10 : EDGE; const room = mark ? (at === 'center' ? (WIDTH - mark.width) / 2 - EDGE - 10 : WIDTH - 2 * EDGE - mark.width - 10) : WIDTH - 2 * EDGE;
      drawLine(p, wrap(heading, bold, 9, room)[0] ?? '', { x, y: HEIGHT - 44, size: 9, font: bold, bold: true, color: accent });
      drawLine(p, wrap(under, font, 9, room)[0] ?? '', { x, y: HEIGHT - 56, size: 9, font });
      p.drawLine({ start: { x: EDGE, y: HEIGHT - 72 }, end: { x: WIDTH - EDGE, y: HEIGHT - 72 }, thickness: 1, color: accent });
      if (print?.footer) wrap(print.footer, font, 8, WIDTH - 2 * EDGE - 80).slice(0, 2).forEach((l, n) => drawLine(p, l, { x: EDGE, y: 32 - n * 10, size: 8, font }));
      if (print?.pages !== false) p.drawText(`Page ${i + 1} of ${pages.length}`, { x: WIDTH - EDGE - 60, y: 32, size: 8, font });
    }));
    return saveTagged(doc, { lang });
  };
  return { doc, font, text, room, finish, at: () => ({ page, y }), move: (by: number) => { y -= by; } };
}

export async function renderPrint(agencyName: string, theme: FormTheme, p: PrintPayload, print: FormRules['print'] = null): Promise<Uint8Array> {
  const w = await writer(agencyName, p.title, theme, print);
  w.text(p.title, { size: 15, bold: true, accent: true, gap: 4 });
  if (p.watermark) w.text(p.watermark, { size: 12, bold: true });
  if (print?.details !== false) w.text(p.header.filter((h) => h.value).map((h) => `${h.label}: ${h.value}`).join('   '), { size: 9, gap: 8 });
  for (const page of p.pages) {
    if (page.title) w.text(page.title, { size: 12, bold: true, accent: true, gap: 4 });
    for (const section of page.sections) {
      if (section.title) w.text(section.title, { size: 11, bold: true });
      if (section.description) w.text(section.description, { size: 9 });
      for (const row of section.rows) {
        if (row.kind === 'image' || row.kind === 'divider') continue;
        if (row.kind === 'heading' || row.kind === 'instructions') { w.text(row.label, { bold: row.kind === 'heading', size: 9, gap: 4 }); continue; }
        w.room(30);
        w.text(`${row.number ? `${row.number}. ` : ''}${row.label}`, { bold: true, size: 9, gap: 0 });
        w.text(row.kind === 'signature' || row.kind === 'initials' ? 'Signed in the signing record' : row.value || 'Not answered', { indent: 10, gap: 6 });
      }
    }
  }
  if (p.scores.length) for (const s of p.scores) w.text(`${s.label}: ${s.restricted ? 'Restricted' : s.value ?? 'Not scored'}${s.max != null ? ` of ${s.max}` : ''}${s.band ? `, ${s.band}` : ''}`, { bold: true });
  for (const s of p.signatures) w.text(`${s.role}: ${s.name}${s.credentials ? `, ${s.credentials}` : ''}, ${s.signedAt ?? ''}`, { gap: 4 });
  for (const a of p.amendments) w.text(`Amendment by ${a.by} on ${a.at.slice(0, 10)} (${a.reason}): ${a.text}`, { gap: 4 });
  if (p.source || p.license) w.text([p.source, p.license].filter(Boolean).join('. '), { size: 8 });
  return w.finish();
}

export async function responsePdf(ctx: Ctx, id: string): Promise<{ name: string; bytes: Buffer }> {
  const payload = await printResponse(ctx, id);
  const response = await getRecord(ctx, 'form_response', id);
  const form = await getRecord(ctx, 'form_definition', String(response.form_id), { system: true });
  // Signed on the agency's own PDF: that signed copy, with its certificate, is the form. Whoever may not open it gets the PDF without what is restricted.
  const request = response.signature_status === 'signed' && rulesOf(form).pdf ? await getRecord(ctx, 'signature_request', String(response.signature_request_id), { system: true }).catch(ifMissing(null)) : null;
  const signed = request?.signed_document_id ? await getDocument(ctx, String(request.signed_document_id)).then((d) => readBlob(ctx.agency.id, d.sha256), ifMissing(null)) : null;
  const bytes = signed ?? (await filledPdf(ctx, id))?.bytes ?? await renderPrint(ctx.agency.name, themeOf(await settingsNow(ctx.agency.id), rulesOf(form)), payload, rulesOf(form).print);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: 'form_response', recordId: id, recordLabel: String(response.number), summary: 'Downloaded as PDF', ip: ctx.ip, userAgent: ctx.userAgent });
  return { name: `${String(response.number)}.pdf`, bytes: Buffer.from(bytes) };
}

const tall = (f: FormField) => (['long_text', 'table', 'matrix', 'grid', 'address'].includes(f.type) ? 60 : 18);
/** A blank copy to fill in by hand or on screen, with a box for every question of the published version. */
export async function blankPdf(ctx: Ctx, formId: string, lang: Lang = 'en'): Promise<{ name: string; bytes: Buffer }> {
  const form = await getRecord(ctx, 'form_definition', formId);
  assertLicensed(form, 'print');
  const { definition: def }: { definition: FormDefinition } = await publishedForm(ctx, formId);
  const w = await writer(ctx.agency.name, tr(def.title, lang), themeOf(await settingsNow(ctx.agency.id), rulesOf(form)), rulesOf(form).print, lang === 'es' ? 'es-US' : 'en-US');
  const boxes = w.doc.getForm(); const t = formWords(def, lang);
  w.text(tr(def.title, lang), { size: 15, bold: true, accent: true, gap: 6 });
  w.text(lang === 'es' ? 'Nombre: ______________________   Fecha de nacimiento: ______________' : 'Name: ______________________   Date of birth: ______________', { gap: 10 });
  if (def.instructions) w.text(tr(def.instructions, lang), { gap: 8 });
  const shown = new Set(allFields(def).filter((f) => !f.hidden && !['hidden', 'score', 'calculated', 'unique_id', 'sequence', 'timestamp', 'image', 'divider'].includes(f.type)).map((f) => f.key));
  for (const page of def.pages) for (const section of page.sections) {
    if (section.title) w.text(tr(section.title, lang), { size: 11, bold: true, accent: true });
    for (const f of section.fields.filter((x) => shown.has(x.key))) {
      w.room(tall(f) + 30);
      w.text(`${f.number ? `${f.number}. ` : ''}${tr(f.label, lang)}`, { bold: !['heading', 'instructions'].includes(f.type), size: 10 });
      if (f.type === 'heading' || f.type === 'instructions') continue;
      if (f.type === 'terms') w.text(tr(f.help, lang), { size: 9 });
      if (isSignature(f)) { w.move(20); w.text('______________________________     ____________', { gap: 0 }); w.text(lang === 'es' ? 'Firma                                                     Fecha' : 'Signature                                                Date', { size: 8, gap: 8 }); continue; }
      const choices = f.type === 'yes_no' ? [{ value: 'yes', label: t.yes! }, { value: 'no', label: t.no! }] : ['single_choice', 'multi_choice', 'dropdown'].includes(f.type) ? f.options ?? [] : f.type === 'terms' ? [{ value: 'accepted', label: t.accept! }] : null;
      if (choices) {
        for (const o of choices) { w.room(16); const { page: p, y } = w.at(); boxes.createCheckBox(`${f.key}.${o.value}`).addToPage(p, { x: EDGE + 6, y: y - 11, width: 10, height: 10 }); w.text(tr(o.label, lang), { indent: 24, gap: 0 }); }
        w.move(6);
      } else {
        const { page: p, y } = w.at(); const h = tall(f);
        const box = boxes.createTextField(f.key); if (h > 20) box.enableMultiline(); box.addToPage(p, { x: EDGE, y: y - h, width: WIDTH - 2 * EDGE, height: h }); box.setFontSize(10);
        w.move(h + 10);
      }
    }
  }
  return { name: `${String(form.key)}-blank.pdf`, bytes: Buffer.from(await w.finish()) };
}

/** The printed page of a form as its settings on screen would make it, with no answers, before they are saved. */
export async function printSample(ctx: Ctx, formId: string, print: FormRules['print']): Promise<Uint8Array> {
  const form = await getRecord(ctx, 'form_definition', formId); const def = (form.draft ?? (await publishedForm(ctx, formId)).definition) as FormDefinition;
  const evaluation = evaluateForm(def, {}, { today: '2026-12-01' });
  const payload = buildPrintPayload(def, evaluation, { header: [{ label: 'Member', value: 'Sample Member' }, { label: 'Date of birth', value: 'Jan 15, 1980' }, { label: 'Date given', value: 'Dec 1, 2026' }, { label: 'Form number', value: 'FR-1001' }] });
  return renderPrint(ctx.agency.name, themeOf(await settingsNow(ctx.agency.id), rulesOf(form)), payload, print);
}
