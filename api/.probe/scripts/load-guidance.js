// Fills the guidance library from a folder of published documents and the table that describes them.
// Run: node --env-file=.env --import tsx src/scripts/load-guidance.ts <api address> <table.csv> <folder> [--activate]
// Signs in as an Operator (SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD, or LIVE_ADMIN_…). Columns read: source_id, issuer, use_class,
// title_as_printed, printed_number, edition_as_printed, language, registry_status, url, retrieved, local_file, use_restriction, plan, notes.
import { readFileSync } from 'node:fs';
import path from 'node:path';
function csv(text) {
    const rows = [[]];
    let cell = '';
    let quoted = false;
    const t = text.replace(/^\uFEFF/, '');
    for (let i = 0; i < t.length; i++) {
        const c = t[i];
        if (quoted) {
            if (c === '"' && t[i + 1] === '"') {
                cell += '"';
                i++;
            }
            else if (c === '"')
                quoted = false;
            else
                cell += c;
        }
        else if (c === '"')
            quoted = true;
        else if (c === ',') {
            rows.at(-1).push(cell);
            cell = '';
        }
        else if (c === '\n') {
            rows.at(-1).push(cell.replace(/\r$/, ''));
            cell = '';
            rows.push([]);
        }
        else
            cell += c;
    }
    if (cell || rows.at(-1).length)
        rows.at(-1).push(cell);
    const [head, ...rest] = rows.filter((r) => r.some(Boolean));
    return rest.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}
const [api, table, folder] = process.argv.slice(2);
const activate = process.argv.includes('--activate');
const email = process.env.LIVE_ADMIN_EMAIL ?? process.env.SEED_ADMIN_EMAIL;
const password = process.env.LIVE_ADMIN_PASSWORD ?? process.env.SEED_ADMIN_PASSWORD;
const signed = await fetch(`${api}/api/auth/sign-in/email`, { method: 'POST', headers: { 'content-type': 'application/json', origin: process.env.LIVE_WEB_URL ?? 'http://localhost:5183' }, body: JSON.stringify({ email, password }) });
const cookie = signed.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
if (!cookie)
    throw new Error(`Could not sign in (${signed.status})`);
// Forms are filled in the app from their own blanks, and what is only proposed is not a rule.
const LABEL = { POLICY: 'state', DATA_STANDARD: 'state', TEMPLATE_STANDARD: 'state', MODEL_LANGUAGE: 'reference', REFERENCE: 'reference', LAW_REFERENCE: 'law', PLAN: 'plan' };
let added = 0;
let skipped = 0;
for (const r of csv(readFileSync(table, 'utf8'))) {
    const label = LABEL[r.use_class ?? ''];
    if (!label || r.registry_status !== 'ACTIVE' || !r.local_file) {
        skipped++;
        continue;
    }
    const title = r.title_as_printed;
    const programs = /community supports?/i.test(title) && !/ecm|enhanced care/i.test(title) ? ['cs'] : /\becm\b|enhanced care/i.test(title) && !/community supports?/i.test(title) ? ['ecm'] : [];
    const meta = { key: r.source_id, title, issuer: r.issuer, label, number: r.printed_number || null, edition: r.edition_as_printed || 'Undated', language: r.language || 'English', plan: r.plan || null, programs, url: /^https?:/.test(r.url ?? '') ? r.url : null, checked_on: /^\d{4}-\d{2}-\d{2}$/.test(r.retrieved ?? '') ? r.retrieved : null };
    const form = new FormData();
    form.set('meta', JSON.stringify(meta));
    form.set('file', new Blob([new Uint8Array(readFileSync(path.join(folder, r.local_file)))], { type: 'application/pdf' }), path.basename(r.local_file));
    const made = await fetch(`${api}/api/console/guidance`, { method: 'POST', headers: { cookie }, body: form });
    const b = await made.json();
    if (!b.id) {
        console.log(`${r.source_id}  ${b.message}`);
        skipped++;
        continue;
    }
    if (activate)
        await fetch(`${api}/api/console/guidance/${b.id}/activate`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: '{}' });
    added++;
    console.log(`${r.source_id}  ${b.passages} passages  ${title.slice(0, 70)}`);
}
console.log(`${added} added, ${skipped} left out`);
