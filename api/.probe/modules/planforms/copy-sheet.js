// The copy sheet: every value of a form with its page and printed label, to copy onto the plan's own blank where the plan takes only that. It is not the form and says so on each page.
import { PDFDocument, rgb, StandardFonts } from '@cantoo/pdf-lib';
import { audit } from '../../platform/audit.js';
import { view } from './forms.js';
const wrap = (font, text, size, width) => { const out = []; for (const part of text.split('\n')) {
    let line = '';
    for (const word of part.split(' ')) {
        const next = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(next, size) <= width)
            line = next;
        else {
            if (line)
                out.push(line);
            line = word;
            while (font.widthOfTextAtSize(line, size) > width) {
                let n = line.length;
                while (n > 1 && font.widthOfTextAtSize(line.slice(0, n), size) > width)
                    n--;
                out.push(line.slice(0, n));
                line = line.slice(n);
            }
        }
    }
    out.push(line);
} return out; };
export async function copySheet(ctx, id) {
    const v = await view(ctx, id);
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    const can = new Set(font.getCharacterSet());
    const safe = (s) => [...s].map((ch) => (ch === '\n' || can.has(ch.codePointAt(0)) ? ch : '?')).join('');
    const rows = v.controls.filter((c) => c.mode !== 'never' && (c.type === 'check' ? c.checked : c.text)).map((c) => ({ page: c.page, label: safe(c.label.replace(/[*:]+/g, '').trim() || 'No label printed'), value: safe(c.type === 'check' ? 'Tick' : String(c.text)), from: safe(c.mode === 'record' ? c.from ?? 'a record' : 'staff') }));
    const X = [40, 78, 300, 500];
    const W = [30, 212, 190, 72];
    let page = doc.addPage([612, 792]);
    let y = 0;
    let n = 0;
    const head = () => { n++; page.drawText(safe(`${v.form.title}${v.form.number ? `, ${v.form.number}` : ''}`).slice(0, 90), { x: 40, y: 748, size: 13, font: bold }); page.drawText(safe(`${String(v.number)}, version ${v.version}. Copy sheet, not the form. Copy each value onto the plan’s own form.`), { x: 40, y: 732, size: 9, font }); ['Page', 'Box', 'Value', 'From'].forEach((t, i) => page.drawText(t, { x: X[i], y: 712, size: 9, font: bold })); page.drawLine({ start: { x: 40, y: 706 }, end: { x: 572, y: 706 }, thickness: 0.7, color: rgb(0.5, 0.5, 0.5) }); page.drawText(`Page ${n}`, { x: 540, y: 28, size: 8, font }); y = 692; };
    head();
    for (const r of rows) {
        const cells = [String(r.page), r.label, r.value, r.from].map((t, i) => wrap(font, t, 9, W[i]));
        const lines = Math.max(...cells.map((c) => c.length));
        for (let l = 0; l < lines; l++) {
            if (y < 48) {
                page = doc.addPage([612, 792]);
                head();
            }
            cells.forEach((c, i) => { if (c[l])
                page.drawText(c[l], { x: X[i], y, size: 9, font }); });
            y -= 12;
        }
        y -= 4;
    }
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: 'plan_form', recordId: id, recordLabel: String(v.number), summary: 'Made a copy sheet', ip: ctx.ip, userAgent: ctx.userAgent });
    return { bytes: await doc.save(), name: `${String(v.number)} copy sheet.pdf` };
}
