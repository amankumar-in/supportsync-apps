// A saved reconciliation report on paper and as a spreadsheet.
import PDFDocument from 'pdfkit';
const money = (n) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
export function reportRows(s) {
    const r = s.data.report;
    const out = [['Section', 'Item', 'In the export', 'Added', 'Updated', 'No change', 'To review', 'Waiting', 'Left out', 'Failed', 'Here now', 'Gap']];
    for (const t of r.types)
        out.push(['Records', t.label, ...[t.source, t.states.created, t.states.updated, t.states.unchanged, t.states.quarantined, t.states.held, t.states.skipped, t.states.failed, t.here, t.gap].map(String)]);
    for (const m of r.member_differences)
        out.push(['Members with a difference', m.member, ...Object.entries(m.counts).map(([k, c]) => `${k}: ${c.source} in the export, ${c.here} here`)]);
    for (const m of r.money)
        out.push(['Balances', `${m.payer}, ${m.bucket} days`, String(m.source_balance), String(m.balance), m.explanation ?? '']);
    out.push(['Units used', `${r.units.authorizations} authorizations`, String(r.units.source_used), String(r.units.used)], ['Originals', 'Checked', String(r.originals.checked)], ['Originals', 'Missing', String(r.originals.missing.length)], ['Originals', 'Changed', String(r.originals.changed.length)]);
    for (const e of s.data.exceptions)
        out.push(['Exceptions', String(e.title), String(e.state), String(e.decision ?? ''), String(e.decided_by_name ?? '')]);
    return out;
}
export async function reportPdf(p, s) {
    const doc = new PDFDocument({ size: 'LETTER', margin: 48, info: { Title: `Reconciliation report ${s.number}` } });
    const parts = [];
    doc.on('data', (d) => parts.push(d));
    const end = new Promise((res) => doc.on('end', () => res(Buffer.concat(parts))));
    const r = s.data.report;
    const line = (cells, widths, bold = false) => { if (doc.y > 720)
        doc.addPage(); const y = doc.y; doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5); let x = 48; const h = Math.max(...cells.map((c, i) => doc.heightOfString(c, { width: widths[i] - 6 }))); cells.forEach((c, i) => { doc.text(c, x, y, { width: widths[i] - 6, align: i ? 'right' : 'left' }); x += widths[i]; }); doc.x = 48; doc.y = y + h + 4; };
    const title = (t) => { if (doc.y > 660)
        doc.addPage(); doc.moveDown(0.8).font('Helvetica-Bold').fontSize(11).text(t, 48).moveDown(0.3); };
    doc.font('Helvetica-Bold').fontSize(16).text(`Reconciliation report ${s.number}`).font('Helvetica').fontSize(10).text(`${p.name}. Prior system: ${p.source_system}. Mapping version ${r.mapping_version ?? '-'}. Runs ${r.runs.join(', ') || '-'}.`).text(`${s.made_by_name}, ${new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: p.source_zone }).format(new Date(s.made_at))}`).text(`Fingerprint ${s.hash}`);
    title('Records');
    const w = [140, 47, 47, 47, 47, 47, 47, 47, 47];
    line(['', 'Export', 'Added', 'Updated', 'Same', 'Review', 'Left out', 'Failed', 'Gap'], w, true);
    for (const t of r.types)
        line([t.label, ...[t.source, t.states.created, t.states.updated, t.states.unchanged, t.states.quarantined + t.states.held, t.states.skipped, t.states.failed, t.gap].map(String)], w);
    title(`Members with a difference: ${r.member_differences.filter((m) => !m.stranger).length} of ${r.members_checked}`);
    for (const m of r.member_differences.slice(0, 200))
        line([m.stranger ? `${m.member} (not in the export)` : m.member, Object.entries(m.counts).map(([k, c]) => `${r.types.find((t) => t.object === k)?.label ?? k}: ${c.source} and ${c.here}`).join('; ')], [120, 396]);
    if (r.money.length) {
        title('Open balances');
        const mw = [150, 70, 90, 90, 116];
        line(['Payer', 'Days', 'Prior system', 'Here', 'Explanation'], mw, true);
        for (const m of r.money)
            line([m.payer, m.bucket, money(m.source_balance), money(m.balance), m.explanation ?? ''], mw);
    }
    title('Originals and units');
    line(['Originals checked', String(r.originals.checked)], [300, 100]);
    line(['Originals missing', String(r.originals.missing.length)], [300, 100]);
    line(['Originals changed', String(r.originals.changed.length)], [300, 100]);
    line(['Units used, prior system', String(r.units.source_used)], [300, 100]);
    line(['Units used, here', String(r.units.used)], [300, 100]);
    title('Exceptions');
    if (!s.data.exceptions.length)
        line(['None', ''], [300, 100]);
    for (const e of s.data.exceptions)
        line([String(e.title), String(e.decision ?? (e.state === 'open' ? 'Open' : 'Closed'))], [300, 216]);
    doc.end();
    return end;
}
