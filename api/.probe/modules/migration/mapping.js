// Matching the export to the fields here, as numbered versions. A published version is never edited: a change makes the next
// one, with its author and reason. Every column ends up matched or left out by a named decision. Precedent: Flatfile spaces; PL-222.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { picklistOptions, resolveObject } from '../../platform/engine.js';
import { guessFields, guessValue, norm, profile } from '../imports/detect.js';
import { cellOf } from '../imports/rows.js';
import { currentFiles, refreshCategories, stagedTable } from './files.js';
import { log, openProject, reach, SPECIALS } from './tables.js';
import { OWN_EXPORT, ownKind, ownStaff } from './own-export.js';
import { isCredential, LEFT_OUT, targetFields, TARGETS } from './targets.js';
/** A later export of the same report has the same name but for its date, so dates and numbers in a name are left out. */
export const sheetKey = (f) => `${f.name.toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/[\d_\-. ()]+/g, ' ').trim()}${f.sheet ? `|${f.sheet.toLowerCase()}` : ''}`;
export const sheetFor = (m, f) => m.content.sheets.find((s) => s.file_name === sheetKey(f)) ?? m.content.sheets.find((s) => s.object === f.object && s.columns.every((c) => f.headers.includes(c.column)));
export const fieldsOf = async (agencyId, object) => targetFields(object, (await resolveObject(agencyId, object)).fields);
export async function latestMapping(projectId, published = false) { const [m] = await query(`select * from mig_mapping where project_id = $1 ${published ? `and state = 'published'` : ''} order by version desc limit 1`, [projectId]); return m ?? null; }
const SPECIAL_WORDS = { external_id: /^(id|record id|(client|member|patient|note|claim|appointment|document|authorization|case|task)( |_)?(id|number|#))$/i, created: /created|entered|date added/i, modified: /modified|updated|changed/i, author: /author|written by|signed by|rendering|clinician|staff name/i, label: /restrict|sensitiv|confidential|privacy|class/i, file: /file ?name|attachment|document name|^file$|path/i, documented: /documented|note (written|on file|exists)|billed\??$/i };
/** A first draft: headings of the files, what this product and earlier migrations from the same system know about them. Nothing is assumed about a system nobody has moved from. */
export async function draftSheet(p, f) {
    const object = f.object;
    const target = TARGETS[object];
    const fields = await fieldsOf(p.agency_id, object);
    const known = {};
    for (const t of await query(`select content from mig_template order by (lower(source_system) = lower($1)), made_at`, [p.source_system]))
        for (const s of t.content.sheets)
            if (s.object === object)
                for (const c of s.columns)
                    if (c.field)
                        known[norm(c.column)] = c.field;
    const special = {};
    for (const s of target.specials) {
        const h = f.headers.find((x) => SPECIAL_WORDS[s].test(x) && !Object.values(special).includes(x));
        if (h)
            special[s] = h;
    }
    const guesses = guessFields(f.headers, fields, known);
    const table = await stagedTable(p.agency_id, f);
    // “Program ID” beside “Program”: a record that comes along in this export is found by its ID, everything else (staff, programs, payers) by its name.
    for (const [i, h] of f.headers.entries()) {
        const j = f.headers.indexOf(h.replace(/ ID$/, ''));
        if (!/ ID$/.test(h) || j < 0 || !(guesses[i].field || guesses[j].field))
            continue;
        const key = guesses[i].field ?? guesses[j].field;
        const field = fields.find((x) => x.key === key);
        if (!field || !['lookup', 'user'].includes(field.type))
            continue;
        const byId = target.parents.includes(field.key);
        guesses[i] = { ...guesses[i], field: byId ? key : null, sure: byId };
        guesses[j] = { ...guesses[j], field: byId ? null : key, sure: !byId };
    }
    const columns = await Promise.all(f.headers.map(async (column, i) => {
        if (isCredential(column))
            return { column, field: null, skip_reason: 'Sign-in details are never imported.' };
        const field = guesses[i].sure ? guesses[i].field : null;
        if (!field)
            return { column, field: null };
        return fill(p, fields, { column, field }, table.rows.map((r) => r[i] ?? ''));
    }));
    return { file_name: sheetKey(f), object, columns, special, decisions: {} };
}
async function fill(p, fields, map, values) {
    const f = fields.find((x) => x.key === map.field);
    if (!f)
        return map;
    if ((f.type === 'date' || f.type === 'datetime') && map.date_order === undefined)
        return { ...map, date_order: profile(values.map((v) => v.split(/[ T]/)[0])).dates?.order ?? null };
    if (f.type === 'picklist' && !map.values) {
        const options = await picklistOptions(p.agency_id, f.picklist);
        const known = {};
        for (const v of new Set(values.map((x) => x.trim()).filter(Boolean))) {
            const g = guessValue(v, options);
            if (g.target !== null)
                known[v] = g.target;
        }
        return { ...map, values: known };
    }
    return map;
}
/** The working draft. Changing a published version starts the next one from it. */
export async function draftMapping(ctx, projectId) {
    const p = await openProject(ctx, projectId, { lead: true });
    const last = await latestMapping(p.id);
    const tables = (await currentFiles(p.id)).filter((f) => f.kind === 'table');
    const files = tables.filter((f) => f.object && TARGETS[f.object]);
    if (!files.length && !tables.some((f) => f.object === OWN_EXPORT))
        throw badRequest('Upload a spreadsheet and choose its record type first.');
    const out = new Set(tables.filter((f) => f.object === LEFT_OUT).map(sheetKey));
    const sheets = (last?.content.sheets ?? []).filter((x) => !out.has(x.file_name));
    let changed = !last || sheets.length !== last.content.sheets.length;
    for (const f of files) {
        const at = sheets.findIndex((s) => s.file_name === sheetKey(f));
        if (at < 0 || sheets[at].object !== f.object) {
            const s = await draftSheet(p, f);
            if (at < 0)
                sheets.push(s);
            else
                sheets[at] = s;
            changed = true;
        }
        else {
            const fresh = f.headers.filter((h) => !sheets[at].columns.some((c) => c.column === h));
            if (fresh.length) {
                sheets[at] = { ...sheets[at], columns: [...sheets[at].columns, ...fresh.map((column) => ({ column, field: null }))] };
                changed = true;
            }
        }
    }
    if (last?.state === 'draft') {
        if (!changed)
            return last;
        const [m] = await query(`update mig_mapping set content = $2 where id = $1 returning *`, [last.id, JSON.stringify({ sheets })]);
        return m;
    }
    const [m] = await query(`insert into mig_mapping (project_id, version, content, author_name, created_at) values ($1,$2,$3,$4,$5) returning *`, [p.id, (last?.version ?? 0) + 1, JSON.stringify({ sheets }), ctx.user.name, now()]);
    await reach(p.id, 'mapping');
    return m;
}
export async function setSheet(ctx, projectId, sheet) {
    const p = await openProject(ctx, projectId, { lead: true });
    const m = await draftMapping(ctx, projectId);
    const f = (await currentFiles(p.id)).find((x) => sheetKey(x) === sheet.file_name);
    if (!f)
        throw notFound('File');
    if (!TARGETS[sheet.object])
        throw badRequest('Record type: choose one from the list.');
    const fields = await fieldsOf(p.agency_id, sheet.object);
    const allowed = new Set(fields.map((x) => x.key));
    const seen = new Set();
    const table = await stagedTable(p.agency_id, f);
    for (const c of sheet.columns) {
        if (![c.column, ...(c.join ?? [])].every((x) => f.headers.includes(x)))
            throw badRequest(`“${c.column}” is not a column of this file.`);
        if (!c.field)
            continue;
        if (isCredential(c.column))
            throw badRequest('Sign-in details are never imported. Members and helpers enroll again.');
        if (!allowed.has(c.field))
            throw badRequest(`“${c.field}” cannot be filled from a prior system.`);
        if (seen.has(c.field))
            throw badRequest(`Two columns are matched to ${fields.find((x) => x.key === c.field).label}.`);
        seen.add(c.field);
    }
    for (const [k, h] of Object.entries(sheet.special))
        if (!(k in SPECIALS) || (h && !f.headers.includes(h)))
            throw badRequest(`“${h}” is not a column of this file.`);
    sheet.columns = await Promise.all(sheet.columns.map((c) => fill(p, fields, c, table.rows.map((r) => cellOf({ ...c, fallback: null }, (x) => r[f.headers.indexOf(x)] ?? '')))));
    const [saved] = await query(`update mig_mapping set content = $2, author_name = $3 where id = $1 and state = 'draft' returning *`, [m.id, JSON.stringify({ sheets: m.content.sheets.map((s) => (s.file_name === sheet.file_name ? sheet : s)) }), ctx.user.name]);
    if (!saved)
        throw conflict('This version was published meanwhile.');
    return saved;
}
/** What still stops a sheet: a column nobody decided on, a missing ID, a date that can be read two ways. */
export async function sheetProblems(p, s, f) {
    const out = [];
    const target = TARGETS[s.object];
    const fields = await fieldsOf(p.agency_id, s.object);
    const used = new Set([...Object.values(s.special), ...s.columns.flatMap((c) => c.join ?? [])]);
    if (!s.special.external_id)
        out.push('ID in prior system is required.');
    if (s.object === 'legacy_record' && !s.special.file)
        out.push('File name is required.');
    const open = s.columns.filter((c) => !c.field && !used.has(c.column) && !c.skip_reason?.trim());
    if (open.length)
        out.push(`${open.length === 1 ? `“${open[0].column}” needs` : `${open.length} columns need`} a field or a reason to leave ${open.length === 1 ? 'it' : 'them'} out.`);
    for (const parent of target.parents.filter((k) => k === 'member_id'))
        if (!s.columns.some((c) => c.field === parent))
            out.push(`${fields.find((x) => x.key === parent).label} is required.`);
    for (const c of s.columns) {
        const field = fields.find((x) => x.key === c.field);
        if (!field || !['date', 'datetime'].includes(field.type) || c.date_order)
            continue;
        const table = await stagedTable(p.agency_id, f);
        const i = f.headers.indexOf(c.column);
        const d = profile(table.rows.map((r) => (r[i] ?? '').split(/[ T]/)[0])).dates;
        if (d?.ambiguous || d?.mixed)
            out.push(`Date format is required for “${c.column}”.`);
    }
    return out;
}
export async function publishMapping(ctx, projectId, reason) {
    const p = await openProject(ctx, projectId, { lead: true });
    const m = await latestMapping(p.id);
    if (!m || m.state !== 'draft')
        throw badRequest('There is no draft to publish.');
    if (m.version > 1 && !reason.trim())
        throw badRequest('Reason is required.');
    const files = (await currentFiles(p.id)).filter((f) => f.kind === 'table');
    const stop = [];
    for (const s of m.content.sheets) {
        const f = files.find((x) => sheetKey(x) === s.file_name);
        if (!f)
            continue;
        for (const x of await sheetProblems(p, s, f))
            stop.push(`${f.name}: ${x}`);
    }
    if (stop.length)
        throw badRequest(stop.slice(0, 5).join(' '));
    const loose = files.filter((f) => ![LEFT_OUT, OWN_EXPORT].includes(f.object ?? '') && !m.content.sheets.some((s) => s.file_name === sheetKey(f)));
    if (loose.length)
        throw badRequest(`${loose[0].name} has no record type. Choose one or replace the file.`);
    if (!m.content.sheets.length && !files.some((f) => f.object === OWN_EXPORT))
        throw badRequest('There is nothing to publish.');
    const [x] = await query(`update mig_mapping set state = 'published', published_at = $2, reason = $3, author_name = $4 where id = $1 and state = 'draft' returning *`, [m.id, now(), reason.trim() || null, ctx.user.name]);
    await refreshCategories(p.id);
    await log(ctx, p.id, 'publish_mapping', `Version ${m.version}`);
    return x;
}
// ---------- Staff ----------
/** Every name of a staff member in the export, so that each is matched to a person here or kept as former staff. */
export async function staffNames(p) {
    const m = await latestMapping(p.id);
    const files = (await currentFiles(p.id)).filter((f) => f.kind === 'table');
    const seen = new Map();
    for (const s of m?.content.sheets ?? []) {
        const f = files.find((x) => sheetKey(x) === s.file_name);
        if (!f)
            continue;
        const fields = await fieldsOf(p.agency_id, s.object);
        const table = await stagedTable(p.agency_id, f);
        const maps = [...s.columns.filter((c) => fields.find((x) => x.key === c.field)?.type === 'user'), ...(s.special.author ? [{ column: s.special.author, field: 'author' }] : [])];
        for (const r of table.rows)
            for (const c of maps) {
                const v = cellOf(c, (x) => r[f.headers.indexOf(x)] ?? '');
                if (v)
                    seen.set(v, (seen.get(v) ?? 0) + 1);
            }
    }
    const mine = [];
    for (const f of files)
        if (f.object === OWN_EXPORT)
            mine.push({ file: f, kind: ownKind(f.name, f.headers), headers: f.headers, rows: (await stagedTable(p.agency_id, f)).rows });
    for (const [name, n] of await ownStaff(p.agency_id, mine))
        seen.set(name, (seen.get(name) ?? 0) + n);
    const decided = new Map((await query(`select s.source, s.user_id, s.historical, u.name from mig_staff s left join "user" u on u.id = s.user_id where s.project_id = $1`, [p.id])).map((x) => [x.source, x]));
    const people = await query(`select u.id, u.name, u.email from membership m join "user" u on u.id = m.user_id where m.agency_id = $1`, [p.agency_id]);
    const same = (v) => people.filter((u) => u.email.toLowerCase() === v.toLowerCase() || norm(u.name) === norm(v.includes(',') ? v.split(',').reverse().join(' ') : v));
    return [...seen].sort((a, b) => b[1] - a[1]).map(([source, count]) => { const d = decided.get(source); const s = same(source); return { source, count, name: d?.name ?? null, user_id: d?.user_id ?? null, historical: d?.historical ?? false, suggested: !d && s.length === 1 ? s[0].id : null }; });
}
/** Links a name to a person here, or keeps the name as former staff: a staff record that can never sign in. */
export async function setStaff(ctx, projectId, source, input) {
    const p = await openProject(ctx, projectId, { lead: true });
    let userId = input.user_id ?? null;
    if (!source.trim())
        throw badRequest('Name is required.');
    if (input.former) {
        const [kept] = await query(`select user_id from mig_staff where project_id = $1 and source = $2 and historical`, [p.id, source]);
        userId = kept?.user_id ?? (await formerStaff(ctx, source));
    }
    else if (!userId || !(await query(`select 1 from membership where agency_id = $1 and user_id = $2`, [p.agency_id, userId])).length)
        throw badRequest('Staff: choose a person in this agency.');
    await query(`insert into mig_staff (project_id, source, name, user_id, historical) values ($1,$2,$2,$3,$4) on conflict (project_id, source) do update set user_id = excluded.user_id, historical = excluded.historical`, [p.id, source, userId, Boolean(input.former)]);
    await query(`insert into import_external_id (agency_id, object, system, external_id, record_key, created_at) values ($1,'user',$2,$3,$4,$5) on conflict (agency_id, object, system, external_id) do update set record_key = excluded.record_key`, [p.agency_id, systemOf(p), source, userId, now()]);
    await log(ctx, p.id, 'staff', input.former ? 'Kept a name as former staff' : 'Linked a name to a staff member');
    return { user_id: userId };
}
async function formerStaff(ctx, name) {
    const { auth } = await import('../../auth/auth.js');
    const { ensureProfiles } = await import('../workforce/identity.js');
    const { randomUUID } = await import('node:crypto');
    const clean = (name.includes(',') ? name.split(',').reverse().join(' ') : name).replace(/\s+/g, ' ').trim().slice(0, 120);
    const [role] = await query(`select id from role where agency_id = $1 order by (key = 'auditor') desc limit 1`, [ctx.agency.id]);
    const u = await (await auth.$context).internalAdapter.createUser({ name: clean, email: `former-${randomUUID()}@staff.invalid`, emailVerified: false }, { method: 'email-password' });
    await query(`insert into membership (agency_id, user_id, role_id, status, created_at, updated_at) values ($1,$2,$3,'deactivated',$4,$4)`, [ctx.agency.id, u.id, role.id, now()]);
    await ensureProfiles(ctx.agency.id);
    await query(`update o_staff_profile set job_title = 'Former staff' where agency_id = $1 and user_id = $2`, [ctx.agency.id, u.id]);
    return u.id;
}
export const systemOf = (p) => p.source_system.trim().toLowerCase();
