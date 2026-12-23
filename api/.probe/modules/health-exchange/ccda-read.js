// Reads a C-CDA document (CCD, discharge summary, referral note and the other types) and the older CCR into the shared
// summary. Senders fill these differently, so every reader looks in the places in use (code, translation, original text,
// the reference into the printed table) and says what it could not read instead of guessing.
import { all, attr, one, readXml, textOf } from './xml.js';
import { flagOf, routeOf, severityOf, systemByOid, toDate, toMoment, vitalOf, words } from './model.js';
import { badRequest } from '../../lib/errors.js';
const SECTION_KIND = {
    '11450-4': 'problem', '46239-0': 'problem', '11348-0': 'problem', '10160-0': 'medication', '10183-2': 'medication', '42346-7': 'medication', '48765-2': 'allergy', '11369-6': 'immunization', '30954-2': 'result', '8716-3': 'vital', '61146-7': 'goal',
    '46240-8': 'visit', '47519-4': 'procedure', '85847-2': 'team', '85847-1': 'team',
};
export const DOCUMENT_NAMES = {
    '34133-9': 'Continuity of care document', '18842-5': 'Discharge summary', '57133-1': 'Referral note', '11488-4': 'Consultation note', '34117-2': 'History and physical', '11506-3': 'Progress note', '52521-2': 'Care plan', '18761-7': 'Transfer summary', '51845-6': 'Consultation note', '34109-9': 'Note',
};
/** Every element with an ID, so a code that only points at the printed table can be read. */
function idIndex(root) {
    const found = new Map();
    const walk = (n) => { if (Array.isArray(n))
        return n.forEach(walk); if (!n || typeof n !== 'object')
        return; const id = attr(n, 'ID'); if (id)
        found.set(id, textOf(n)); Object.entries(n).forEach(([k, v]) => { if (!k.startsWith('@'))
        walk(v); }); };
    walk(root);
    return found;
}
export function readCcda(text, zoned) {
    const doc = one(readXml(text), 'ClinicalDocument');
    if (!doc)
        throw badRequest('This XML file is not a clinical document.');
    const ids = idIndex(doc);
    const warnings = [];
    const entries = [];
    const refText = (n) => { const ref = attr(one(n, 'reference'), 'value'); return (ref ? ids.get(ref.replace(/^#/, '')) : '') || textOf(n); };
    /** The name and best code of a coded element. `prefer` is the code set the chart keeps. */
    const coded = (n, prefer) => {
        const options = [n, ...all(n, 'translation')].filter((x) => Boolean(x && attr(x, 'code'))).map((x) => ({ code: attr(x, 'code'), system: systemByOid(attr(x, 'codeSystem')), name: attr(x, 'displayName') }));
        const best = prefer.map((s) => options.find((o) => o.system === s)).find(Boolean) ?? options[0];
        const name = attr(n, 'displayName') || refText(one(n, 'originalText')) || options.find((o) => o.name)?.name || '';
        return { name: name.trim(), code: best?.code ?? null, system: best?.system ?? null };
    };
    const range = (n) => { const list = all(n, 'effectiveTime'); const t = list.find((x) => one(x, 'low') || one(x, 'high')) ?? list.find((x) => attr(x, 'value')); return { low: toDate(attr(one(t, 'low'), 'value') ?? attr(t, 'value')), high: toDate(attr(one(t, 'high'), 'value')), raw: attr(one(t, 'low'), 'value') ?? attr(t, 'value') }; };
    const name = (n) => { const p = one(n, 'name'); if (!p)
        return ''; const given = all(p, 'given').map(textOf); const family = all(p, 'family').map(textOf); return given.length || family.length ? words(...given, ...family, ...all(p, 'suffix').map(textOf)) : textOf(p); };
    const orgName = (n) => textOf(one(n, 'name')) || null;
    const push = (e) => { if (!e.name.trim()) {
        warnings.push('An entry has no name and was left out. Check the original document.');
        return;
    } entries.push({ ...e, name: e.name.slice(0, 250) }); };
    const template = (n, root) => all(n, 'templateId').some((t) => attr(t, 'root') === root);
    const reader = {
        problem: (entry) => {
            const act = one(entry, 'act') ?? one(entry, 'observation');
            if (!act)
                return;
            for (const obs of one(entry, 'act') ? all(act, 'entryRelationship', 'observation') : [act]) {
                if (attr(obs, 'negationInd') === 'true')
                    continue;
                const c = coded(one(obs, 'value'), ['icd10', 'snomed']);
                const t = range(obs);
                const status = all(obs, 'entryRelationship', 'observation').find((x) => template(x, '2.16.840.1.113883.10.20.22.4.6'));
                const says = String(attr(one(status, 'value'), 'displayName') ?? attr(one(status, 'value'), 'code') ?? '').toLowerCase();
                const done = Boolean(t.high) || /resolved|inactive|413322009|73425007/.test(says) || attr(one(act, 'statusCode'), 'code') === 'completed';
                push({ kind: 'problem', id: attr(one(obs, 'id'), 'extension') ?? attr(one(obs, 'id'), 'root'), name: c.name, code: c.code, system: c.system, date: t.low, data: { description: c.name, code: c.system === 'icd10' ? c.code : null, status: done ? 'resolved' : 'active', onset_date: t.low, resolved_date: t.high } });
            }
        },
        medication: (entry) => {
            const s = one(entry, 'substanceAdministration') ?? one(entry, 'act', 'entryRelationship', 'substanceAdministration');
            if (!s || attr(s, 'negationInd') === 'true')
                return;
            const c = coded(one(s, 'consumable', 'manufacturedProduct', 'manufacturedMaterial', 'code'), ['rxnorm', 'ndc']);
            const named = textOf(one(s, 'consumable', 'manufacturedProduct', 'manufacturedMaterial', 'name'));
            const t = range(s);
            const period = all(s, 'effectiveTime').map((x) => one(x, 'period')).find(Boolean);
            const every = period && attr(period, 'value') ? `every ${attr(period, 'value')} ${{ h: 'hours', d: 'days', wk: 'weeks', mo: 'months', min: 'minutes' }[attr(period, 'unit') ?? ''] ?? attr(period, 'unit') ?? ''}`.trim() : null;
            const dose = one(s, 'doseQuantity');
            const amount = attr(dose, 'value') ? words(attr(dose, 'value'), attr(dose, 'unit') === '1' ? '' : attr(dose, 'unit')) : null;
            const route = one(s, 'routeCode');
            const sig = all(s, 'entryRelationship').map((r) => one(r, 'substanceAdministration') ?? one(r, 'act')).filter((x) => x && (template(x, '2.16.840.1.113883.10.20.22.4.147') || template(x, '2.16.840.1.113883.10.20.22.4.20'))).map((x) => refText(one(x, 'text'))).find(Boolean) ?? null;
            const state = attr(one(s, 'statusCode'), 'code');
            const reason = all(s, 'entryRelationship').filter((r) => attr(r, 'typeCode') === 'RSON').map((r) => coded(one(r, 'observation', 'value'), ['icd10', 'snomed']).name).find(Boolean) ?? null;
            const ended = ['completed', 'aborted', 'cancelled'].includes(state ?? '');
            push({ kind: 'medication', id: attr(one(s, 'id'), 'extension') ?? attr(one(s, 'id'), 'root'), name: c.name || named, code: c.code, system: c.system, date: t.low, data: {
                    name: c.name || named, rxnorm_code: c.system === 'rxnorm' ? c.code : null, dose: amount, frequency: sig ?? every, route: routeOf(attr(route, 'displayName') ?? attr(route, 'code')), as_needed: all(s, 'precondition').length > 0 || /as needed|\bprn\b/i.test(sig ?? '') || null, indication: reason,
                    prescriber: name(one(s, 'author', 'assignedAuthor', 'assignedPerson')) || null, start_date: t.low, stop_date: ended ? t.high : null, status: state === 'suspended' ? 'on_hold' : ended ? 'stopped' : 'active'
                } });
        },
        allergy: (entry) => {
            const act = one(entry, 'act');
            for (const obs of act ? all(act, 'entryRelationship', 'observation') : all(entry, 'observation')) {
                if (attr(obs, 'negationInd') === 'true') {
                    push({ kind: 'allergy', name: 'No known allergies', data: { allergen: 'No known allergies', no_known_allergies: true, status: 'active' } });
                    continue;
                }
                const what = one(obs, 'participant', 'participantRole', 'playingEntity');
                const c = coded(one(what, 'code'), ['rxnorm', 'snomed']);
                const label = c.name || textOf(one(what, 'name'));
                const kind = coded(one(obs, 'value'), ['snomed']);
                const t = range(obs);
                const inner = all(obs, 'entryRelationship', 'observation');
                const reaction = inner.find((x) => template(x, '2.16.840.1.113883.10.20.22.4.9'));
                const sev = [...inner, ...all(reaction, 'entryRelationship', 'observation')].find((x) => template(x, '2.16.840.1.113883.10.20.22.4.8'));
                const type = /food/i.test(kind.name) || kind.code === '414285001' ? 'food' : /latex/i.test(`${kind.name} ${label}`) ? 'latex' : /drug|medic/i.test(kind.name) || ['416098002', '419511003', '59037007'].includes(kind.code ?? '') ? 'medication' : /environment/i.test(kind.name) || kind.code === '426232007' ? 'environmental' : 'other';
                push({ kind: 'allergy', id: attr(one(obs, 'id'), 'extension') ?? attr(one(obs, 'id'), 'root'), name: label, code: c.code, system: c.system, date: t.low, data: { allergen: label, type, reaction: coded(one(reaction, 'value'), ['snomed']).name || refText(one(reaction, 'text')) || null, severity: severityOf(coded(one(sev, 'value'), ['snomed']).name), status: t.high || attr(one(act, 'statusCode'), 'code') === 'completed' ? 'inactive' : 'active', onset_date: t.low } });
            }
        },
        immunization: (entry) => {
            const s = one(entry, 'substanceAdministration');
            if (!s)
                return;
            const m = one(s, 'consumable', 'manufacturedProduct', 'manufacturedMaterial');
            const c = coded(one(m, 'code'), ['cvx']);
            const day = range(s).low;
            push({ kind: 'immunization', id: attr(one(s, 'id'), 'extension') ?? attr(one(s, 'id'), 'root'), name: c.name, code: c.code, system: c.system, date: day, data: { vaccine: c.name, cvx_code: c.system === 'cvx' ? c.code : null, given_on: day, status: attr(s, 'negationInd') === 'true' ? 'declined' : 'given', lot_number: textOf(one(m, 'lotNumberText')) || null, administered_by: orgName(one(s, 'performer', 'assignedEntity', 'representedOrganization')) || name(one(s, 'performer', 'assignedEntity', 'assignedPerson')) || null } });
        },
        result: (entry) => {
            const org = one(entry, 'organizer');
            const panel = coded(one(org, 'code'), ['loinc']).name;
            for (const obs of org ? all(org, 'component', 'observation') : all(entry, 'observation')) {
                const c = coded(one(obs, 'code'), ['loinc']);
                const v = one(obs, 'value');
                const kind = attr(v, 'type') ?? '';
                const t = range(obs);
                const day = t.low ?? range(org).low;
                const low = attr(one(v, 'low'), 'value');
                const high = attr(one(v, 'high'), 'value');
                const value = kind.endsWith('PQ') && !kind.startsWith('IVL') ? attr(v, 'value') : low || high ? [low && high ? `${low} to ${high}` : low ? `>${low}` : `<${high}`][0] : attr(v, 'displayName') ?? attr(v, 'value') ?? refText(v);
                if (!value) {
                    warnings.push(`${c.name || 'A result'} has no value and was left out.`);
                    continue;
                }
                const rr = one(obs, 'referenceRange', 'observationRange');
                const rl = attr(one(rr, 'value', 'low'), 'value');
                const rh = attr(one(rr, 'value', 'high'), 'value');
                const state = attr(one(obs, 'statusCode'), 'code');
                push({ kind: 'result', id: attr(one(obs, 'id'), 'extension') ?? attr(one(obs, 'id'), 'root'), name: c.name, code: c.code, system: c.system, date: day, data: { test_name: c.name, loinc_code: c.system === 'loinc' ? c.code : null, value, unit: attr(v, 'unit') ?? attr(one(v, 'low'), 'unit') ?? attr(one(v, 'high'), 'unit'), reference_range: refText(one(rr, 'text')) || (rl || rh ? [rl, rh].filter(Boolean).join(' - ') : null), flag: flagOf(attr(one(obs, 'interpretationCode'), 'code')), collected_on: day, panel: panel || null,
                        lab_name: orgName(one(org ?? obs, 'performer', 'assignedEntity', 'representedOrganization')) ?? orgName(one(obs, 'performer', 'assignedEntity', 'representedOrganization')), result_status: state === 'active' ? 'preliminary' : 'final' } });
            }
        },
        vital: (entry) => {
            const org = one(entry, 'organizer');
            const groups = new Map();
            for (const obs of org ? all(org, 'component', 'observation') : all(entry, 'observation')) {
                const at = range(obs).raw ?? range(org).raw;
                const v = one(obs, 'value');
                const codes = [one(obs, 'code'), ...all(obs, 'code', 'translation')].map((x) => attr(x, 'code'));
                const read = codes.map((c) => vitalOf(c, attr(v, 'value'), attr(v, 'unit'))).find(Boolean);
                if (!read || !at || !toDate(at))
                    continue;
                groups.set(at, { ...(groups.get(at) ?? {}), [read.field]: read.value });
            }
            for (const [at, data] of groups) {
                const m = toMoment(at);
                push({ kind: 'vital', name: 'Vital signs', date: toDate(at), data: { ...data, taken_at: m ? (m.zoned ? new Date(m.iso).toISOString() : zoned(m.iso)) : zoned(`${toDate(at)}T12:00:00`), time_known: Boolean(m) } });
            }
        },
        goal: (entry) => { const o = one(entry, 'observation'); if (!o)
            return; const v = one(o, 'value'); const c = coded(one(o, 'code'), ['loinc', 'snomed']); const said = textOf(v) || attr(v, 'displayName') || refText(one(o, 'text')) || c.name; const t = range(o); push({ kind: 'goal', name: said, date: t.low, data: { goal: said, target_date: t.high } }); },
        procedure: (entry) => { const p = one(entry, 'procedure') ?? one(entry, 'act') ?? one(entry, 'observation'); if (!p)
            return; const c = coded(one(p, 'code'), ['cpt', 'snomed']); push({ kind: 'procedure', name: c.name, code: c.code, system: c.system, date: range(p).low, data: { name: c.name, code: c.system === 'cpt' ? c.code : null, happened_on: range(p).low, provider: name(one(p, 'performer', 'assignedEntity', 'assignedPerson')) || null } }); },
        visit: (entry) => {
            const e = one(entry, 'encounter');
            if (!e)
                return;
            const c = coded(one(e, 'code'), ['cpt', 'snomed']);
            const t = range(e);
            const codes = [one(e, 'code'), ...all(e, 'code', 'translation')].map((x) => attr(x, 'code') ?? '');
            const place = textOf(one(e, 'participant', 'participantRole', 'playingEntity', 'name')) || null;
            const reason = all(e, 'entryRelationship').map((r) => coded(one(r, 'observation', 'value') ?? one(r, 'act', 'entryRelationship', 'observation', 'value'), ['icd10', 'snomed'])).find((x) => x.name) ?? null;
            const stay = codes.some((x) => ['IMP', 'ACUTE', 'NONAC'].includes(x)) || /inpatient|hospital admission/i.test(c.name) ? 'hospital_admission' : codes.includes('EMER') || /emergency/i.test(c.name) ? 'ed_visit' : null;
            if (stay)
                push({ kind: 'stay', name: words(stay === 'ed_visit' ? 'Emergency department visit' : 'Hospital stay', place ? `at ${place}` : ''), date: t.low, data: { type: stay, facility: place, admit_date: t.low, discharge_date: stay === 'ed_visit' ? t.high ?? t.low : t.high, reason: reason?.name ?? null, diagnosis_code: reason?.system === 'icd10' ? reason.code : null } });
            else
                push({ kind: 'visit', name: c.name || 'Visit', date: t.low, data: { provider: name(one(e, 'performer', 'assignedEntity', 'assignedPerson')) || null, location: place, reason: reason?.name ?? null } });
        },
        team: (entry) => { for (const act of all(entry, 'organizer', 'component', 'act'))
            for (const p of all(act, 'performer'))
                person(p); },
    };
    const person = (performer) => {
        const a = one(performer, 'assignedEntity');
        const who = name(one(a, 'assignedPerson'));
        const org = orgName(one(a, 'representedOrganization'));
        if (!who && !org)
            return;
        const role = coded(one(performer, 'functionCode'), []).name || coded(one(a, 'code'), []).name;
        const phone = all(a, 'telecom').map((t) => attr(t, 'value')).find((v) => v?.startsWith('tel:'))?.slice(4) ?? null;
        const npi = all(a, 'id').find((i) => attr(i, 'root') === '2.16.840.1.113883.4.6');
        if (entries.some((x) => x.kind === 'team' && x.name === (who || org)))
            return;
        entries.push({ kind: 'team', name: who || org, data: { kind: 'outside', name: who || org, role: roleOf(role), role_text: role || null, organization_name: org, phone, npi: npi ? attr(npi, 'extension') : null } });
    };
    const sections = (parent) => all(parent, 'component', 'section').flatMap((s) => [s, ...sections(s)]);
    const list = sections(one(doc, 'component', 'structuredBody'));
    if (!list.length)
        warnings.push('The document has no sections that can be read one by one. Read the original.');
    for (const s of list) {
        const code = attr(one(s, 'code'), 'code') ?? '';
        const kind = SECTION_KIND[code];
        const read = kind ? reader[kind] : undefined;
        const title = textOf(one(s, 'title')) || attr(one(s, 'code'), 'displayName') || 'Section';
        const before = entries.length;
        if (read)
            for (const e of all(s, 'entry')) {
                try {
                    read(e);
                }
                catch {
                    warnings.push(`An entry under ${title} could not be read.`);
                }
            }
        // A section that is only printed, or of a kind the chart has no place for, is kept for reading.
        if (entries.length === before && !attr(s, 'nullFlavor')) {
            const printed = textOf(one(s, 'text'));
            if (printed && (read || !kind) && !/^no information recorded|^no entries in this summary|^not included/i.test(printed)) {
                entries.push({ kind: 'text', name: title, data: { text: printed.slice(0, 20_000) } });
                if (read && printed.length > 40)
                    warnings.push(`${title} is written as text only. Add anything that is needed by hand.`);
            }
        }
    }
    for (const p of all(doc, 'documentationOf', 'serviceEvent', 'performer'))
        person(p);
    // The stay a discharge summary is about is in the header, not in a section.
    const about = one(doc, 'componentOf', 'encompassingEncounter');
    const type = attr(one(doc, 'code'), 'code') ?? '';
    if (about && (['18842-5', '18761-7'].includes(type) || ['IMP', 'EMER', 'ACUTE'].includes(attr(one(about, 'code'), 'code') ?? '')) && !entries.some((e) => e.kind === 'stay')) {
        const t = range(about);
        const place = textOf(one(about, 'location', 'healthCareFacility', 'location', 'name')) || orgName(one(about, 'location', 'healthCareFacility', 'serviceProviderOrganization')) || orgName(one(doc, 'custodian', 'assignedCustodian', 'representedCustodianOrganization'));
        const ed = attr(one(about, 'code'), 'code') === 'EMER';
        if (t.low)
            entries.unshift({ kind: 'stay', name: words(ed ? 'Emergency department visit' : 'Hospital stay', place ? `at ${place}` : ''), date: t.low, data: { type: ed ? 'ed_visit' : 'hospital_admission', facility: place, admit_date: t.low, discharge_date: t.high, disposition: attr(one(about, 'dischargeDispositionCode'), 'displayName'), reason: null } });
    }
    const role = one(doc, 'recordTarget', 'patientRole');
    const pt = one(role, 'patient');
    const legal = all(pt, 'name').find((n) => attr(n, 'use') === 'L') ?? one(pt, 'name');
    const given = all(legal, 'given').map(textOf).filter(Boolean);
    const addr = one(role, 'addr');
    const tel = all(role, 'telecom').map((t) => attr(t, 'value') ?? '');
    const sex = attr(one(pt, 'administrativeGenderCode'), 'code');
    const who = pt ? { first_name: given[0] ?? '', middle_name: given[1] ?? null, last_name: textOf(all(legal, 'family')[0]), date_of_birth: toDate(attr(one(pt, 'birthTime'), 'value')), sex: sex === 'F' || sex === 'M' ? sex : sex ? 'U' : null,
        ids: all(role, 'id').map((i) => attr(i, 'extension')).filter((v) => Boolean(v)).map(identifier), phone: tel.find((t) => t.startsWith('tel:'))?.slice(4) ?? null, email: tel.find((t) => t.startsWith('mailto:'))?.slice(7) ?? null,
        address: addr && !attr(addr, 'nullFlavor') ? { line1: textOf(all(addr, 'streetAddressLine')[0]) || null, line2: textOf(all(addr, 'streetAddressLine')[1]) || null, city: textOf(one(addr, 'city')) || null, state: textOf(one(addr, 'state')) || null, zip: textOf(one(addr, 'postalCode')) || null } : null } : null;
    const authors = all(doc, 'author', 'assignedAuthor');
    const docId = one(doc, 'id');
    return { title: textOf(one(doc, 'title')) || DOCUMENT_NAMES[type] || 'Clinical document', date: toDate(attr(one(doc, 'effectiveTime'), 'value')), sender: orgName(one(doc, 'custodian', 'assignedCustodian', 'representedCustodianOrganization')) ?? authors.map((a) => orgName(one(a, 'representedOrganization'))).find(Boolean) ?? null,
        author: authors.map((a) => name(one(a, 'assignedPerson'))).find(Boolean) || null, outside_id: docId ? words(attr(docId, 'root'), attr(docId, 'extension')) : null, person: who, entries, warnings: [...new Set(warnings)] };
}
/** A number the sender gave for the person, sorted by its own pattern. */
export function identifier(value) {
    const v = value.replace(/[\s-]/g, '').toUpperCase();
    const kind = /^9\d{7}[A-Z]\d?$/.test(v) ? 'medi_cal' : /^[1-9][A-Z][A-Z0-9]\d[A-Z][A-Z0-9]\d[A-Z]{2}\d{2}$/.test(v) ? 'medicare' : 'other';
    return { value: kind === 'other' ? value.trim() : v, kind };
}
export function roleOf(text) {
    const t = text.toLowerCase();
    return /primary care|pcp|family (medicine|practice)|general practi/.test(t) ? 'primary_care_provider' : /psychiatr/.test(t) ? 'psychiatrist' : /pharmac/.test(t) ? 'pharmacy' : /social work/.test(t) ? 'social_worker' : /behavioral|psycholog|therap/.test(t) ? 'behavioral_health_provider' : /specialist|surgeon|cardio|neuro|onco|ologist/.test(t) ? 'specialist' : /care manager|case manager/.test(t) ? 'care_manager' : 'other';
}
// ---------- CCR (ASTM E2369), still sent by older systems ----------
export function readCcr(text, zoned) {
    const doc = one(readXml(text), 'ContinuityOfCareRecord');
    if (!doc)
        throw badRequest('This XML file is not a Continuity of Care Record.');
    const warnings = [];
    const entries = [];
    const when = (n, ...types) => { const list = all(n, 'DateTime'); const hit = list.find((d) => types.some((t) => textOf(one(d, 'Type')).toLowerCase().includes(t))) ?? list[0]; return textOf(one(hit, 'ExactDateTime')) || textOf(one(hit, 'DateTimeRange', 'BeginRange', 'ExactDateTime')) || null; };
    const code = (n, sets) => { const list = all(n, 'Code').map((c) => ({ value: textOf(one(c, 'Value')), system: textOf(one(c, 'CodingSystem')) })); for (const [re, system] of sets) {
        const hit = list.find((c) => re.test(c.system));
        if (hit)
            return { code: hit.value, system };
    } return { code: null, system: null }; };
    const status = (n) => textOf(one(n, 'Status', 'Text')).toLowerCase();
    const body = one(doc, 'Body');
    const icd = [[/icd-?10/i, 'icd10'], [/snomed/i, 'snomed'], [/icd-?9/i, 'icd9']];
    const add = (e) => { if (e.name)
        entries.push(e);
    else
        warnings.push('An entry has no name and was left out. Check the original document.'); };
    for (const p of all(body, 'Problems', 'Problem')) {
        const d = one(p, 'Description');
        const name = textOf(one(d, 'Text'));
        const c = code(d, icd);
        const day = toDate(when(p, 'onset'));
        add({ kind: 'problem', name, ...c, date: day, data: { description: name, code: c.system === 'icd10' ? c.code : null, status: /inactive|resolved/.test(status(p)) ? 'resolved' : 'active', onset_date: day } });
    }
    for (const a of all(body, 'Alerts', 'Alert')) {
        const what = one(a, 'Agent', 'Products', 'Product', 'Description') ?? one(a, 'Agent', 'EnvironmentalAgents', 'EnvironmentalAgent', 'Description') ?? one(a, 'Description');
        const name = textOf(one(what, 'Text'));
        const kind = textOf(one(a, 'Type', 'Text')).toLowerCase();
        if (kind && !/allerg|adverse/.test(kind))
            continue;
        const none = /no known/i.test(name);
        add({ kind: 'allergy', name: none ? 'No known allergies' : name, ...code(what, [[/rxnorm/i, 'rxnorm']]), date: null, data: { allergen: none ? 'No known allergies' : name, no_known_allergies: none || null, type: one(a, 'Agent', 'Products') ? 'medication' : 'other', reaction: textOf(one(a, 'Reaction', 'Description', 'Text')) || null, severity: severityOf(textOf(one(a, 'Reaction', 'Severity', 'Text'))), status: /inactive/.test(status(a)) ? 'inactive' : 'active' } });
    }
    for (const m of all(body, 'Medications', 'Medication')) {
        const pr = one(m, 'Product');
        const name = textOf(one(pr, 'ProductName', 'Text')) || textOf(one(pr, 'BrandName', 'Text'));
        const c = code(one(pr, 'ProductName'), [[/rxnorm/i, 'rxnorm'], [/ndc/i, 'ndc']]);
        const dir = one(m, 'Directions', 'Direction');
        const day = toDate(when(m, 'start', 'prescription'));
        const strength = words(textOf(one(pr, 'Strength', 'Value')), textOf(one(pr, 'Strength', 'Units', 'Unit')));
        add({ kind: 'medication', name, ...c, date: day, data: { name, rxnorm_code: c.system === 'rxnorm' ? c.code : null, dose: words(textOf(one(dir, 'Dose', 'Value')), textOf(one(dir, 'Dose', 'Units', 'Unit'))) || strength || null, frequency: textOf(one(dir, 'Frequency', 'Value')) || textOf(one(dir, 'Description', 'Text')) || null, route: routeOf(textOf(one(dir, 'Route', 'Text'))), start_date: day, status: /inactive|discontinued|stopped|completed/.test(status(m)) ? 'stopped' : 'active' } });
    }
    for (const v of all(body, 'Immunizations', 'Immunization')) {
        const n = one(v, 'Product', 'ProductName');
        const name = textOf(one(n, 'Text'));
        const c = code(n, [[/cvx/i, 'cvx']]);
        const day = toDate(when(v));
        add({ kind: 'immunization', name, ...c, date: day, data: { vaccine: name, cvx_code: c.code, given_on: day, status: 'given' } });
    }
    const tests = (r) => all(r, 'Test').map((t) => { const d = one(t, 'Description'); return { name: textOf(one(d, 'Text')), ...code(d, [[/loinc/i, 'loinc']]), value: textOf(one(t, 'TestResult', 'Value')), unit: textOf(one(t, 'TestResult', 'Units', 'Unit')) || null, at: when(t) ?? when(r), range: textOf(one(t, 'NormalResult', 'Normal', 'Description', 'Text')) || null, flag: textOf(one(t, 'Flag', 'Text')) }; });
    for (const r of all(body, 'Results', 'Result'))
        for (const t of tests(r)) {
            if (!t.value) {
                warnings.push(`${t.name || 'A result'} has no value and was left out.`);
                continue;
            }
            const f = t.flag.toLowerCase();
            add({ kind: 'result', name: t.name, code: t.code, system: t.system, date: toDate(t.at), data: { test_name: t.name, loinc_code: t.code, value: t.value, unit: t.unit, reference_range: t.range, flag: /high/.test(f) ? 'high' : /low/.test(f) ? 'low' : /critical/.test(f) ? 'critical' : /abnormal/.test(f) ? 'abnormal' : /normal/.test(f) ? 'normal' : 'unknown', collected_on: toDate(t.at), result_status: 'final' } });
        }
    for (const r of all(body, 'VitalSigns', 'Result')) {
        const data = {};
        let at = null;
        for (const t of tests(r)) {
            const v = vitalOf(t.code, t.value, t.unit ?? (/height/i.test(t.name) ? 'in' : null));
            if (v) {
                data[v.field] = v.value;
                at ??= t.at;
            }
        }
        if (Object.keys(data).length && toDate(at)) {
            const m = toMoment(at);
            add({ kind: 'vital', name: 'Vital signs', date: toDate(at), data: { ...data, taken_at: m ? (m.zoned ? new Date(m.iso).toISOString() : zoned(m.iso)) : zoned(`${toDate(at)}T12:00:00`), time_known: Boolean(m) } });
        }
    }
    const actors = all(doc, 'Actors', 'Actor');
    const actor = (id) => actors.find((a) => textOf(one(a, 'ActorObjectID')) === id);
    const pt = actor(textOf(one(doc, 'Patient', 'ActorID')));
    const nm = one(pt, 'Person', 'Name', 'CurrentName') ?? one(pt, 'Person', 'Name', 'BirthName');
    const sex = textOf(one(pt, 'Person', 'Gender', 'Text')).toLowerCase();
    const from = actor(textOf(one(doc, 'From', 'ActorLink', 'ActorID')));
    return { title: 'Continuity of care record', date: toDate(textOf(one(doc, 'DateTime', 'ExactDateTime'))), sender: textOf(one(from, 'Organization', 'Name')) || null, author: null, outside_id: textOf(one(doc, 'CCRDocumentObjectID')) || null,
        person: pt ? { first_name: textOf(one(nm, 'Given')), middle_name: textOf(one(nm, 'Middle')) || null, last_name: textOf(one(nm, 'Family')), date_of_birth: toDate(textOf(one(pt, 'Person', 'DateOfBirth', 'ExactDateTime'))), sex: sex.startsWith('f') ? 'F' : sex.startsWith('m') ? 'M' : null, ids: all(pt, 'IDs').map((i) => identifier(textOf(one(i, 'ID')))), phone: textOf(one(pt, 'Telephone', 'Value')) || null } : null, entries, warnings: [...new Set(warnings)] };
}
