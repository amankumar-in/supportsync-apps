// The records packet: every record that could answer a request, which of them go in, and the one bookmarked PDF that holds them.
// Works like MRO and Epic Release of Information: gather, check, review, build, release.
import { phoneText } from '../../lib/words.js';
import { PDFDocument, PDFHexString, PDFName, PDFNumber, StandardFonts, rgb } from 'pdf-lib';
import { query } from '../../db/client.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { badRequest, ifMissing } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { agencyPicklists, getRecord, resolveObject } from '../../platform/engine.js';
import { categoryOf } from '../health-exchange/sensitivity.js';
import { appMessages } from '../messaging/member-app.js';
import { publishedForm } from '../clinical/forms.js';
import { renderContent } from '../clinical/notes.js';
import { imageToPdf, textToPdf } from '../documents/pdf.js';
import { readBlob } from '../documents/storage.js';
import { buildZip, uniqueNames } from '../documents/zip.js';
/** Drafts are left out: a note or form that nobody signed or finished is not yet part of the record. */
const SOURCES = [
    { section: 'member', object: 'member', day: 'agency_day($1, t.created_at)' }, { section: 'member', object: 'member_contact', day: 'agency_day($1, t.created_at)' }, { section: 'member', object: 'coverage', day: 't.effective_date' },
    { section: 'episode', object: 'episode', day: 'agency_day($1, t.created_at)' }, { section: 'episode', object: 'authorization', day: 't.start_date' }, { section: 'episode', object: 'outreach_attempt', day: 'agency_day($1, t.created_at)' },
    { section: 'assessment', object: 'form_response', day: 't.administered_on', where: `t.status <> 'draft' and t.practice_mode is not true`, sensitive: true },
    { section: 'care_plan', object: 'care_plan', day: 't.start_date', where: `t.status <> 'draft'` },
    { section: 'note', object: 'note', day: 't.service_date', where: "t.status in ('signed', 'amended')", sensitive: true },
    { section: 'health', object: 'diagnosis', day: 't.diagnosed_on', sensitive: true }, { section: 'health', object: 'medication', day: 't.start_date', sensitive: true }, { section: 'health', object: 'allergy', day: 'agency_day($1, t.created_at)' },
    { section: 'health', object: 'vital_sign', day: 'agency_day($1, t.taken_at)' }, { section: 'health', object: 'lab_result', day: 't.collected_on', sensitive: true }, { section: 'health', object: 'immunization', day: 'agency_day($1, t.created_at)' },
    { section: 'referral', object: 'referral', day: 'agency_day($1, t.received_at)' }, { section: 'referral', object: 'referral_out', day: 'agency_day($1, t.created_at)' },
    { section: 'consent', object: 'consent', day: 't.signed_on' },
    { section: 'document', object: 'document', day: 'coalesce(t.document_date, agency_day($1, t.created_at))', sensitive: true, where: `t.kind is distinct from 'record_copy' and not exists (select 1 from doc_link l where l.document_id = t.id and l.object in ('grievance','incident_report','privacy_incident','records_request'))` },
    // Notes and documents of the prior system, as they were signed there. A later version replaces an earlier one.
    { section: 'document', object: 'legacy_record', day: 'coalesce(t.service_date, agency_day($1, t.created_at))', sensitive: 'restricted', where: 't.replaced_by_id is null' },
    { section: 'message', object: 'conversation', day: 'agency_day($1, t.created_at)', until: 'agency_day($1, coalesce(t.last_message_at, t.created_at))', sensitive: true },
    { section: 'billing', object: 'claim', day: 'agency_day($1, t.created_at)' }, { section: 'billing', object: 'member_statement', day: 'agency_day($1, t.created_at)' },
];
/** The member's own secure messages. A representative has a conversation of their own and never sees these. */
const OWN_MESSAGES = `exists (select 1 from msg_message m join msg_participant p on p.thread_id = m.thread_id and p.ref_object = 'member' and p.ref_id = t.member_id where m.thread_id = t.id and m.channel = 'secure' and m.deleted_at is null and (m.author_ref_id = p.ref_id or m.recipient_participant_id = p.id))`;
export const itemsOf = (ctx, requestId) => query(`select id, object, record_id, section, label, item_date::text as item_date, sensitive, state, state_reason, asked_by, asked_by_name, asked_reason, reviewer_id, reviewer_name, reviewer_license, ground, blocking_exception, decided_at, second_reviewer_name, second_decision, second_reason, released
  from records_request_item where agency_id = $1 and request_id = $2 order by array_position(array['member','episode','assessment','care_plan','note','health','referral','consent','document','message','billing'], section), item_date nulls first, label`, [ctx.agency.id, requestId]);
/** Lists every record of the member that the request could cover. Decisions already made on an item are kept. */
export async function gather(ctx, r) {
    const member = await getRecord(ctx, 'member', String(r.member_id), { system: true });
    const helper = r.requester === 'representative';
    const sections = new Set(r.scope ?? []);
    let found = 0;
    for (const s of SOURCES) {
        const def = await resolveObject(ctx.agency.id, s.object).catch(ifMissing(null));
        if (!def)
            continue;
        const own = s.object === 'member' ? 't.id = $2' : 't.member_id = $2';
        const rows = await query(`select t.id, ${def.fields.some((f) => f.key === 'number') ? 't.number' : 'null::text'} as number, (${s.day})::date::text as day, ${s.until ? `(${s.until})::date::text` : 'null::text'} as until, ${s.object === 'conversation' ? OWN_MESSAGES : 'false'} as own_messages, t.created_at as at, ${s.sensitive ? `coalesce(t.${s.sensitive === true ? 'sensitive' : s.sensitive}, false)` : 'false'} as sensitive, ${titleOf(s.object)} as title
         from o_${s.object} t where t.agency_id = $1 and ${own} and t.deleted_at is null ${s.where ? `and ${s.where}` : ''}`, [ctx.agency.id, r.member_id]);
        for (const row of rows) {
            const day = row.day ?? dayIn(ctx.agency.timezone, row.at);
            const label = [def.label, row.title, row.number].filter(Boolean).join(' · ');
            const outside = (sections.size > 0 && !sections.has(s.section)) || Boolean(r.from_date && (row.until ?? day) < String(r.from_date).slice(0, 10)) || Boolean(r.to_date && day > String(r.to_date).slice(0, 10));
            const hidden = !helper ? null : member.is_minor_consent ? 'The member consented to these services alone' : row.own_messages ? 'The member’s own messages' : row.sensitive ? 'Restricted record' : null;
            // A third party gets only what the release names; restricted records stay out until a person puts them in.
            const guarded = !hidden && row.sensitive && ['third_party', 'court'].includes(String(r.requester));
            const state = hidden ? 'hidden' : outside || guarded ? 'left_out' : 'included';
            await query(`insert into records_request_item (agency_id, request_id, object, record_id, section, label, item_date, sensitive, state, state_reason) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         on conflict (request_id, object, record_id) do update set label = excluded.label, item_date = excluded.item_date, sensitive = excluded.sensitive,
           state = case when excluded.state = 'hidden' then 'hidden' when records_request_item.state in ('withheld','included') and records_request_item.decided_at is not null then records_request_item.state else excluded.state end, state_reason = excluded.state_reason`, [ctx.agency.id, r.id, s.object, row.id, s.section, label, day, row.sensitive, state, hidden ?? (guarded ? 'Restricted record: include it only if the release covers it' : outside ? 'Outside the request' : null)]);
            if (state === 'included')
                found += 1;
        }
    }
    // Before the Inbox and the member app had one store, the app's messages were one item of their own. They are in the conversations now.
    await query(`delete from records_request_item where agency_id = $1 and request_id = $2 and object = 'portal_message' and decided_at is null and not released`, [ctx.agency.id, r.id]);
    const [d] = await query(`select ((select count(*) from o_note where agency_id = $1 and member_id = $2 and deleted_at is null and signed_at is null) + (select count(*) from o_form_response where agency_id = $1 and member_id = $2 and deleted_at is null and status = 'draft' and practice_mode is not true))::int as n`, [ctx.agency.id, r.member_id]);
    return { found, drafts: d.n };
}
const titleOf = (object) => ({ document: 't.name', legacy_record: 't.title', form_response: 't.form_name', conversation: 't.subject', medication: 't.name', diagnosis: 't.description', lab_result: 't.test_name', member_contact: `concat_ws(' ', t.first_name, t.last_name)` }[object] ?? 'null::text');
/** Which kinds of protected information the included records hold, each with the first record it was found in. A diagnosis, medicine or result says it by its code or name; for text that a person wrote
 *  only a restricted mark is known (`unsorted`), and a person names the kind. */
export async function kindsIn(ctx, items, minorConsent) {
    const kinds = new Map();
    const unsorted = [];
    const add = (k, i) => { if (!kinds.has(k))
        kinds.set(k, i.label); };
    const coded = { diagnosis: ['problem', `select id, description as name, code, 'icd10' as system, null::text as why from o_diagnosis`], medication: ['medication', `select id, name, rxnorm_code as code, 'rxnorm' as system, indication as why from o_medication`], lab_result: ['result', `select id, test_name as name, loinc_code as code, 'loinc' as system, null::text as why from o_lab_result`] };
    const facts = new Map();
    for (const [object, [, sql]] of Object.entries(coded)) {
        const ids = items.filter((i) => i.object === object).map((i) => i.record_id);
        if (ids.length)
            for (const r of await query(`${sql} where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, ids]))
                facts.set(r.id, r);
    }
    for (const i of items) {
        if (['claim', 'member_statement', 'coverage'].includes(i.object)) {
            add('health_insurance', i);
            continue;
        }
        const f = facts.get(i.record_id);
        const kind = categoryOf({ kind: f ? coded[i.object][0] : 'text', name: f?.name ?? i.label, code: f?.code ?? null, system: (f?.system ?? null), sensitive: i.sensitive, data: { indication: f?.why } });
        if (kind === 'unsorted')
            unsorted.push(i);
        else
            add(minorConsent && ['general_medical', 'mental_health'].includes(kind) ? 'minor_consent_service' : kind, i);
    }
    return { kinds, unsorted };
}
const labelsFor = async (ctx) => new Map((await agencyPicklists(ctx.agency.id)).map((l) => [l.key, new Map(l.options.map((o) => [o.value, o.label]))]));
const day = (v) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v instanceof Date ? v.toISOString() : String(v)); return m ? `${m[2]}/${m[3]}/${m[1]}` : String(v); };
const moment = (ctx, v) => new Date(v).toLocaleString('en-US', { timeZone: ctx.agency.timezone, dateStyle: 'medium', timeStyle: 'short' });
function show(ctx, f, r, labels) {
    const v = r[f.key] ?? r.custom?.[f.key];
    if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length) || f.type === 'json')
        return null;
    const pickLabel = (x) => labels.get(f.picklist ?? '')?.get(String(x)) ?? String(x);
    switch (f.type) {
        case 'lookup':
        case 'user': return r._labels?.[f.key] || null;
        case 'picklist': return pickLabel(v);
        case 'multipicklist': return v.map(pickLabel).join(', ');
        case 'tags': return v.join(', ');
        case 'boolean': return v === true ? 'Yes' : 'No';
        case 'date': return day(v);
        case 'datetime': return moment(ctx, v);
        case 'currency': return `$${Number(v).toFixed(2)}`;
        default: return String(v);
    }
}
/** A line that starts like a heading or list mark in the record's own text must not change the layout. */
const plain = (s) => s.split('\n').map((l) => (/^(#{1,2} |-{3,}\s*$|\*\*)/.test(l) ? ` ${l}`.replace(/^ -/, ' –') : l)).join('\n');
/** Internal bookkeeping that is not part of the care record. */
const SKIP = new Set(['content_hash', 'number', 'link_token_hash', 'claims_hold', 'starred', 'sha256', 'draft_version', 'visit_id', 'lineage_id', 'outside_id']);
async function textOf(ctx, item, labels) {
    if (item.object === 'portal_message') {
        const rows = (await appMessages(ctx.agency.id, { object: 'member', id: item.record_id, memberId: item.record_id })).map((m) => ({ at: m.created_at, author_name: m.author_name, body: m.body }));
        return rows.map((m) => `**${moment(ctx, m.at)} · ${m.author_name ?? ctx.agency.name}**\n${plain(m.body)}`).join('\n');
    }
    // The request was already checked: reading each item as the system keeps a reader's own role from silently thinning the packet.
    const r = await getRecord(ctx, item.object, item.record_id, { system: true });
    const def = await resolveObject(ctx.agency.id, item.object);
    const lines = [];
    for (const f of def.fields) {
        if (SKIP.has(f.key))
            continue;
        const text = show(ctx, f, r, labels);
        if (text !== null)
            lines.push(text.length > 90 || text.includes('\n') ? `**${f.label}**\n${plain(text)}` : `${f.label}: ${plain(text)}`);
    }
    if (item.object === 'form_response') {
        const { definition } = await publishedForm(ctx, String(r.form_id), Number(r.version) || undefined);
        lines.push('## Answers', plain(renderContent(definition, (r.answers ?? {}))));
    }
    if (item.object === 'care_plan') {
        const goalDef = await resolveObject(ctx.agency.id, 'care_plan_goal');
        for (const g of await query(`select id from o_care_plan_goal where agency_id = $1 and care_plan_id = $2 and deleted_at is null order by position nulls last, created_at`, [ctx.agency.id, item.record_id])) {
            const goal = await getRecord(ctx, 'care_plan_goal', g.id, { system: true });
            lines.push('## Goal', ...goalDef.fields.map((f) => { const t = SKIP.has(f.key) ? null : show(ctx, f, goal, labels); return t === null ? '' : `${f.label}: ${plain(t)}`; }).filter(Boolean));
            for (const step of await query(`select id from o_care_plan_intervention where agency_id = $1 and goal_id = $2 and deleted_at is null order by created_at`, [ctx.agency.id, g.id])) {
                const s = await getRecord(ctx, 'care_plan_intervention', step.id, { system: true });
                lines.push(`- ${plain(String(s._name ?? s.description ?? ''))}`);
            }
        }
    }
    for (const a of (Array.isArray(r.amendments) ? r.amendments : []))
        lines.push('## Amendment', `${moment(ctx, a.at)} · ${a.by_name} · ${a.reason}`, plain(a.text));
    if (item.object === 'conversation') {
        const messages = await query(`select created_at as at, author_name, direction, body from msg_message where agency_id = $1 and thread_id = $2 and deleted_at is null and direction <> 'internal' and status <> 'blocked' order by created_at`, [ctx.agency.id, item.record_id]);
        lines.push('## Messages', ...messages.map((m) => `**${moment(ctx, m.at)} · ${m.author_name ?? (m.direction === 'in' ? 'Member' : ctx.agency.name)}**\n${plain(m.body)}`));
    }
    return lines.join('\n');
}
/** pdf-lib has no bookmarks of its own, so the outline is written as the PDF standard describes it (ISO 32000, 12.3.3). */
function addBookmarks(doc, marks) {
    const tops = marks.filter((m) => m.level === 0);
    if (!tops.length)
        return;
    const c = doc.context;
    const pages = doc.getPages();
    const root = c.nextRef();
    const refs = new Map(marks.map((m) => [m, c.nextRef()]));
    const kids = (top) => { const from = marks.indexOf(top) + 1; const to = marks.findIndex((m, i) => i >= from && m.level === 0); return marks.slice(from, to < 0 ? undefined : to); };
    const write = (list, parent) => list.forEach((m, i) => {
        const children = m.level === 0 ? kids(m) : [];
        const dict = c.obj({ Title: PDFHexString.fromText(m.title), Parent: parent, Dest: [pages[m.page].ref, PDFName.of('Fit')] });
        if (i > 0)
            dict.set(PDFName.of('Prev'), refs.get(list[i - 1]));
        if (i < list.length - 1)
            dict.set(PDFName.of('Next'), refs.get(list[i + 1]));
        if (children.length) {
            dict.set(PDFName.of('First'), refs.get(children[0]));
            dict.set(PDFName.of('Last'), refs.get(children.at(-1)));
            dict.set(PDFName.of('Count'), PDFNumber.of(-children.length));
            write(children, refs.get(m));
        }
        c.assign(refs.get(m), dict);
    });
    write(tops, root);
    c.assign(root, c.obj({ Type: 'Outlines', First: refs.get(tops[0]), Last: refs.get(tops.at(-1)), Count: tops.length }));
    doc.catalog.set(PDFName.of('Outlines'), root);
    doc.catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'));
}
export const WITHHELD_NOTICE = 'Some records were not included. You can ask why and ask for a review.';
/** Builds the packet from the included items only. What was left out is told to a member; for a representative nothing says that more exists. */
export async function buildPacket(ctx, r, memberName) {
    const all = await itemsOf(ctx, r.id);
    const items = all.filter((i) => i.state === 'included');
    if (!items.length)
        throw badRequest('No records are included. Include at least one record first.');
    const labels = await labelsFor(ctx);
    const sections = labels.get('records_section') ?? new Map();
    const doc = await PDFDocument.create();
    doc.setTitle(`Records ${r.number}`);
    doc.setProducer('SupportSync');
    doc.setCreator('SupportSync');
    const marks = [];
    const files = [];
    const separate = [];
    const append = async (bytes) => { const src = await PDFDocument.load(bytes, { updateMetadata: false }); for (const p of await doc.copyPages(src, src.getPageIndices()))
        doc.addPage(p); };
    const bodies = [];
    for (const item of items) {
        const old = item.object === 'legacy_record' ? await getRecord(ctx, 'legacy_record', item.record_id, { system: true }) : null;
        if (item.object !== 'document' && !old?.sha256) {
            bodies.push({ item, bytes: await textToPdf({ title: item.label, body: `# ${item.label}\n${await textOf(ctx, item, labels)}`, agencyName: ctx.agency.name, noFooter: true }) });
            continue;
        }
        const d = old ? { ...old, name: old.file_name ?? old.title } : await getRecord(ctx, 'document', item.record_id, { system: true });
        const raw = await readBlob(ctx.agency.id, String(d.sha256));
        let bytes;
        // A locked or damaged PDF, or a file with no pages (a spreadsheet, a recording), goes along as the original file.
        try {
            if (d.mime === 'application/pdf') {
                await PDFDocument.load(raw, { updateMetadata: false });
                bytes = raw;
            }
            else if (d.mime === 'image/png' || d.mime === 'image/jpeg')
                bytes = await imageToPdf(raw, String(d.mime), String(d.name));
        }
        catch {
            bytes = undefined;
        }
        if (!bytes) {
            files.push({ name: String(d.name), data: raw });
            separate.push(item.label);
        }
        bodies.push({ item, bytes });
    }
    const withheld = all.some((i) => i.state === 'withheld') && r.requester === 'member';
    const listed = [...new Set(items.map((i) => i.section))].map((s) => `## ${sections.get(s) ?? s}\n${items.filter((i) => i.section === s).map((i) => `- ${plain(i.label)}${i.item_date ? `, ${day(i.item_date)}` : ''}${separate.includes(i.label) ? ' (separate file)' : ''}`).join('\n')}`).join('\n');
    await append(await textToPdf({ title: 'Records', agencyName: ctx.agency.name, noFooter: true, body: `# Records of ${memberName}\nRequest: ${r.number}\nReceived: ${day(r.received_on)}\nPrepared: ${day(dayIn(ctx.agency.timezone, now()))}\nPrepared by: ${ctx.agency.name}${ctx.agency.phone ? `, ${phoneText(ctx.agency.phone)}` : ''}\n${withheld ? `\n**${WITHHELD_NOTICE}**\n` : ''}\n# Contents\n${count(items.length, 'record')}\n${listed}` }));
    marks.push({ title: 'Contents', page: 0, level: 0 });
    let section = '';
    for (const { item, bytes } of bodies) {
        if (!bytes)
            continue;
        const page = doc.getPageCount();
        await append(bytes);
        if (item.section !== section) {
            section = item.section;
            marks.push({ title: sections.get(section) ?? section, page, level: 0 });
        }
        marks.push({ title: `${item.label}${item.item_date ? ` · ${day(item.item_date)}` : ''}`, page, level: 1 });
    }
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const total = doc.getPageCount();
    doc.getPages().forEach((p, i) => p.drawText(`${r.number} · Page ${i + 1} of ${total}`, { x: 24, y: 14, size: 8, font, color: rgb(0.4, 0.4, 0.45) }));
    addBookmarks(doc, marks);
    const pdf = await doc.save();
    if (!files.length)
        return { data: pdf, mime: 'application/pdf', extension: 'pdf', pages: total, items, separate };
    const names = uniqueNames([`Records ${r.number}.pdf`, ...files.map((f) => f.name)]);
    return { data: buildZip([Buffer.from(pdf), ...files.map((f) => f.data)].map((data, i) => ({ name: names[i], data })), now()), mime: 'application/zip', extension: 'zip', pages: total, items, separate };
}
