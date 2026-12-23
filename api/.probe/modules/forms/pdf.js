// A completed form on paper: the agency's header and logo, page numbers, a blank copy with fillable boxes for people who write by hand, and,
// where the agency has its own PDF, that PDF with the answers in its boxes. Signatures are drawn only by the signing engine, never here.
import { PDFCheckBox, PDFDocument, PDFRadioGroup, PDFDropdown, PDFTextField, StandardFonts, rgb } from '@cantoo/pdf-lib';
import { query } from '../../db/client.js';
import { badRequest } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { getRecord } from '../../platform/engine.js';
import { allFields, isSignature, tr } from '../clinical/forms-eval.js';
import { printResponse, publishedForm } from '../clinical/forms.js';
import { getDocument } from '../documents/files.js';
import { readBlob } from '../documents/storage.js';
import { settingsNow, themeOf } from './governance.js';
import { rulesOf } from './rules.js';
const ACCENT = { blue: [0.1, 0.3, 0.6], teal: [0.05, 0.4, 0.42], green: [0.13, 0.4, 0.2], plum: [0.42, 0.16, 0.4], slate: [0.22, 0.27, 0.34] };
const WIDTH = 612;
const HEIGHT = 792;
const EDGE = 54;
/** The built-in PDF fonts write Latin text only. */
const plain = (s) => s.replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[–—]/g, '-').replace(/…/g, '...').replace(/[^\n\x20-\x7e¡-ÿ]/g, '?');
export function wrap(text, font, size, width) {
    const lines = [];
    for (const paragraph of plain(text).split('\n')) {
        let line = '';
        for (const word of paragraph.split(/\s+/)) {
            const next = line ? `${line} ${word}` : word;
            if (font.widthOfTextAtSize(next, size) <= width) {
                line = next;
                continue;
            }
            if (line)
                lines.push(line);
            line = word;
            while (font.widthOfTextAtSize(line, size) > width) {
                let cut = line.length - 1;
                while (cut > 1 && font.widthOfTextAtSize(line.slice(0, cut), size) > width)
                    cut--;
                lines.push(line.slice(0, cut));
                line = line.slice(cut);
            }
        }
        lines.push(line);
    }
    return lines;
}
/** Writes down the pages, starting a new one when the last is full, then adds the header and "Page n of m" to each. */
async function writer(agencyName, title, theme) {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    const [r, g, b] = ACCENT[theme.accent];
    const accent = rgb(r, g, b);
    const logo = theme.logo?.startsWith('data:image/png') ? await doc.embedPng(theme.logo) : theme.logo?.startsWith('data:image/jp') ? await doc.embedJpg(theme.logo) : null;
    let page;
    let y = 0;
    const add = () => { page = doc.addPage([WIDTH, HEIGHT]); y = HEIGHT - 96; };
    add();
    const room = (need) => { if (y - need < 60)
        add(); };
    const text = (value, o = {}) => {
        const size = o.size ?? 10;
        const face = o.bold ? bold : font;
        for (const line of wrap(value, face, size, WIDTH - 2 * EDGE - (o.indent ?? 0))) {
            room(size + 4);
            page.drawText(line, { x: EDGE + (o.indent ?? 0), y: y - size, size, font: face, color: o.accent ? accent : rgb(0.1, 0.1, 0.12) });
            y -= size + 4;
        }
        y -= o.gap ?? 2;
    };
    const finish = async () => {
        const pages = doc.getPages();
        pages.forEach((p, i) => {
            let x = EDGE;
            if (logo) {
                const s = logo.scaleToFit(96, 30);
                p.drawImage(logo, { x, y: HEIGHT - 62, width: s.width, height: s.height });
                x += s.width + 10;
            }
            p.drawText(plain(agencyName), { x, y: HEIGHT - 44, size: 9, font: bold, color: accent });
            p.drawText(plain(title).slice(0, 90), { x, y: HEIGHT - 56, size: 9, font });
            p.drawLine({ start: { x: EDGE, y: HEIGHT - 72 }, end: { x: WIDTH - EDGE, y: HEIGHT - 72 }, thickness: 1, color: accent });
            p.drawText(`Page ${i + 1} of ${pages.length}`, { x: WIDTH - EDGE - 60, y: 32, size: 8, font });
        });
        return doc.save();
    };
    return { doc, font, text, room, finish, at: () => ({ page, y }), move: (by) => { y -= by; } };
}
export async function renderPrint(agencyName, theme, p) {
    const w = await writer(agencyName, p.title, theme);
    w.text(p.title, { size: 15, bold: true, accent: true, gap: 4 });
    if (p.watermark)
        w.text(p.watermark, { size: 12, bold: true });
    w.text(p.header.filter((h) => h.value).map((h) => `${h.label}: ${h.value}`).join('   '), { size: 9, gap: 8 });
    for (const page of p.pages) {
        if (page.title)
            w.text(page.title, { size: 12, bold: true, accent: true, gap: 4 });
        for (const section of page.sections) {
            if (section.title)
                w.text(section.title, { size: 11, bold: true });
            if (section.description)
                w.text(section.description, { size: 9 });
            for (const row of section.rows) {
                if (row.kind === 'image' || row.kind === 'divider')
                    continue;
                if (row.kind === 'heading' || row.kind === 'instructions') {
                    w.text(row.label, { bold: row.kind === 'heading', size: 9, gap: 4 });
                    continue;
                }
                w.room(30);
                w.text(`${row.number ? `${row.number}. ` : ''}${row.label}`, { bold: true, size: 9, gap: 0 });
                w.text(row.kind === 'signature' || row.kind === 'initials' ? 'Signed in the signing record' : row.value || 'Not answered', { indent: 10, gap: 6 });
            }
        }
    }
    if (p.scores.length)
        for (const s of p.scores)
            w.text(`${s.label}: ${s.value ?? 'Not scored'}${s.max != null ? ` of ${s.max}` : ''}${s.band ? `, ${s.band}` : ''}`, { bold: true });
    for (const s of p.signatures)
        w.text(`${s.role}: ${s.name}${s.credentials ? `, ${s.credentials}` : ''}, ${s.signedAt ?? ''}`, { gap: 4 });
    for (const a of p.amendments)
        w.text(`Amendment by ${a.by} on ${a.at.slice(0, 10)} (${a.reason}): ${a.text}`, { gap: 4 });
    if (p.source || p.license)
        w.text([p.source, p.license].filter(Boolean).join('. '), { size: 8 });
    return w.finish();
}
export async function responsePdf(ctx, id) {
    const payload = await printResponse(ctx, id);
    const response = await getRecord(ctx, 'form_response', id);
    const form = await getRecord(ctx, 'form_definition', String(response.form_id), { system: true });
    const map = rulesOf(form).pdf;
    const bytes = map ? await ownPdf(ctx, map, id, payload) : await renderPrint(ctx.agency.name, themeOf(await settingsNow(ctx.agency.id), rulesOf(form)), payload);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: 'form_response', recordId: id, recordLabel: String(response.number), summary: 'Downloaded as PDF', ip: ctx.ip, userAgent: ctx.userAgent });
    return { name: `${String(response.number)}.pdf`, bytes: Buffer.from(bytes) };
}
/** The agency's own PDF with the answers in it: by the name of its boxes, or at the places chosen on its pages. */
async function ownPdf(ctx, map, responseId, payload) {
    const source = await getDocument(ctx, map.documentId, { viaRecord: true });
    const doc = await PDFDocument.load(await readBlob(ctx.agency.id, source.sha256));
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const values = new Map(payload.pages.flatMap((p) => p.sections.flatMap((s) => s.rows.map((r) => [r.key, r]))));
    const [r] = await query(`select answers from o_form_response where agency_id = $1 and id = $2`, [ctx.agency.id, responseId]);
    for (const to of map.fields) {
        const row = values.get(to.field);
        if (!row || row.kind === 'signature' || row.kind === 'initials' || !row.value)
            continue;
        if (to.control) {
            const box = doc.getForm().getFieldMaybe(to.control);
            if (box instanceof PDFTextField)
                box.setText(plain(row.value));
            else if (box instanceof PDFCheckBox) {
                if (['Yes', 'Accepted'].includes(row.value))
                    box.check();
            }
            else if ((box instanceof PDFRadioGroup || box instanceof PDFDropdown) && box.getOptions().includes(String(r?.answers?.[to.field])))
                box.select(String(r.answers[to.field]));
        }
        else if (to.page !== undefined) {
            const page = doc.getPages()[to.page - 1];
            if (!page)
                continue;
            const { width, height } = page.getSize();
            wrap(row.value, font, 10, (to.w ?? 0.4) * width).slice(0, Math.max(1, Math.floor(((to.h ?? 0.03) * height) / 12))).forEach((line, i) => page.drawText(line, { x: (to.x ?? 0) * width, y: height - (to.y ?? 0) * height - 10 - i * 12, size: 10, font }));
        }
    }
    return doc.save();
}
const tall = (f) => (['long_text', 'table', 'matrix', 'grid', 'address'].includes(f.type) ? 60 : 18);
/** A blank copy to fill in by hand or on screen, with a box for every question of the published version. */
export async function blankPdf(ctx, formId, lang = 'en') {
    const form = await getRecord(ctx, 'form_definition', formId);
    if (form.license_status === 'permission_needed' && !form.license_confirmed_at)
        throw badRequest('Confirm the license of this form before printing it.');
    const { definition: def } = await publishedForm(ctx, formId);
    const w = await writer(ctx.agency.name, tr(def.title, lang), themeOf(await settingsNow(ctx.agency.id), rulesOf(form)));
    const boxes = w.doc.getForm();
    w.text(tr(def.title, lang), { size: 15, bold: true, accent: true, gap: 6 });
    w.text(lang === 'es' ? 'Nombre: ______________________   Fecha de nacimiento: ______________' : 'Name: ______________________   Date of birth: ______________', { gap: 10 });
    if (def.instructions)
        w.text(tr(def.instructions, lang), { gap: 8 });
    const shown = new Set(allFields(def).filter((f) => !f.hidden && !['hidden', 'score', 'calculated', 'unique_id', 'sequence', 'timestamp', 'image', 'divider'].includes(f.type)).map((f) => f.key));
    for (const page of def.pages)
        for (const section of page.sections) {
            if (section.title)
                w.text(tr(section.title, lang), { size: 11, bold: true, accent: true });
            for (const f of section.fields.filter((x) => shown.has(x.key))) {
                w.room(tall(f) + 30);
                w.text(`${f.number ? `${f.number}. ` : ''}${tr(f.label, lang)}`, { bold: !['heading', 'instructions'].includes(f.type), size: 10 });
                if (f.type === 'heading' || f.type === 'instructions')
                    continue;
                if (f.type === 'terms')
                    w.text(tr(f.help, lang), { size: 9 });
                if (isSignature(f)) {
                    w.move(20);
                    w.text('______________________________     ____________', { gap: 0 });
                    w.text(lang === 'es' ? 'Firma                                                     Fecha' : 'Signature                                                Date', { size: 8, gap: 8 });
                    continue;
                }
                const choices = f.type === 'yes_no' ? [{ value: 'yes', label: { en: 'Yes', es: 'Sí' } }, { value: 'no', label: 'No' }] : ['single_choice', 'multi_choice', 'dropdown'].includes(f.type) ? f.options ?? [] : f.type === 'terms' ? [{ value: 'accepted', label: { en: 'I accept', es: 'Acepto' } }] : null;
                if (choices) {
                    for (const o of choices) {
                        w.room(16);
                        const { page: p, y } = w.at();
                        boxes.createCheckBox(`${f.key}.${o.value}`).addToPage(p, { x: EDGE + 6, y: y - 11, width: 10, height: 10 });
                        w.text(tr(o.label, lang), { indent: 24, gap: 0 });
                    }
                    w.move(6);
                }
                else {
                    const { page: p, y } = w.at();
                    const h = tall(f);
                    const box = boxes.createTextField(f.key);
                    if (h > 20)
                        box.enableMultiline();
                    box.addToPage(p, { x: EDGE, y: y - h, width: WIDTH - 2 * EDGE, height: h });
                    box.setFontSize(10);
                    w.move(h + 10);
                }
            }
        }
    return { name: `${String(form.key)}-blank.pdf`, bytes: Buffer.from(await w.finish()) };
}
