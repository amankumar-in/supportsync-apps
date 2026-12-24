// Reads HL7 version 2 messages, the way hospitals and laboratories send news as it happens: admissions and discharges
// (ADT), results (ORU) and appointments (SIU). Each message becomes a summary with one or more entries, like a document.
import { badRequest } from '../../lib/errors.js';
import type { Zoned } from './ccda-read.js';
import { identifier } from './ccda-read.js';
import { flagOf, toDate, toMoment, words, type CodeSystem, type Entry, type Person, type Summary } from './model.js';

export interface Hl7Message { control_id: string; type: string; trigger: string; version: string; from: string; to: string; summary: Summary }
type Segment = { name: string; fields: string[] };
interface Marks { field: string; comp: string; rep: string; esc: string; sub: string }

export const looksLikeHl7 = (text: string) => /^[\u000b\s\uFEFF]*(?:FHS|BHS|MSH)[^A-Za-z0-9\s]/.test(text);
const SYSTEM: Record<string, CodeSystem> = { LN: 'loinc', I10: 'icd10', I10C: 'icd10', ICD10: 'icd10', 'ICD-10-CM': 'icd10', I9: 'icd9', I9C: 'icd9', SCT: 'snomed', RXNORM: 'rxnorm', CVX: 'cvx', C4: 'cpt', CPT: 'cpt' };

export function readHl7(text: string, zoned: Zoned): Hl7Message[] {
  const lines = text.replace(/[\u000b\u001c\uFEFF]/g, '').split(/\r\n|\r|\n/).map((l) => l.trimEnd()).filter(Boolean);
  const groups: string[][] = [];
  for (const line of lines) { if (/^(FHS|BHS|BTS|FTS)/.test(line)) continue; if (line.startsWith('MSH')) groups.push([line]); else if (groups.length) groups[groups.length - 1]!.push(line); else throw badRequest('This is not an HL7 message: it does not start with MSH.'); }
  if (!groups.length) throw badRequest('This file holds no HL7 message.');
  return groups.map((g) => readOne(g, zoned));
}

function readOne(lines: string[], zoned: Zoned): Hl7Message {
  const head = lines[0]!; const marks: Marks = { field: head[3] ?? '|', comp: head[4] ?? '^', rep: head[5] ?? '~', esc: head[6] ?? '\\', sub: head[7] ?? '&' };
  const segs: Segment[] = lines.map((l) => { const parts = l.split(marks.field); return { name: parts[0]!, fields: l.startsWith('MSH') ? ['MSH', marks.field, ...parts.slice(1)] : parts }; });
  const plain = (v: string) => { if (!v.includes(marks.esc)) return v; const e = marks.esc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); return v.replace(new RegExp(`${e}([^${e}]*)${e}`, 'g'), (_, c: string) => ({ F: marks.field, S: marks.comp, T: marks.sub, R: marks.rep, E: marks.esc, '.br': '\n' } as Record<string, string>)[c] ?? (/^X[0-9A-F]+$/i.test(c) ? Buffer.from(c.slice(1), 'hex').toString('latin1') : '')); };
  /** One value: field, component and repetition counted from 1, as in the standard. HL7 writes "" for "delete this value". */
  const get = (s: Segment | undefined, f: number, c = 1, r = 1): string => { const v = plain(((s?.fields[f] ?? '').split(marks.rep)[r - 1] ?? '').split(marks.comp)[c - 1]?.split(marks.sub)[0] ?? '').trim(); return v === '""' ? '' : v; };
  const reps = (s: Segment | undefined, f: number) => (s?.fields[f] ? s.fields[f].split(marks.rep).length : 0);
  const find = (name: string) => segs.find((s) => s.name === name); const msh = segs[0]!;
  const person = (s: Segment | undefined, f: number) => words(get(s, f, 3), get(s, f, 2), get(s, f, 5)) || null;
  const when = (v: string) => { const m = toMoment(v); return m ? (m.zoned ? new Date(m.iso).toISOString() : zoned(m.iso)) : null; };
  const type = get(msh, 9, 1); const trigger = get(msh, 9, 2); const sender = get(msh, 4) || get(msh, 3) || null; const sent = toDate(get(msh, 7)); const warnings: string[] = []; const entries: Entry[] = [];
  let title = `${type} message`;
  // A header that names no kind of message is a broken delivery: it is refused, so that the sender sends it again.
  if (!type) throw badRequest('This HL7 message has no message type, so it was not saved.');

  const pid = find('PID'); const who: Person | null = pid ? { last_name: get(pid, 5, 1), first_name: get(pid, 5, 2), middle_name: get(pid, 5, 3) || null, date_of_birth: toDate(get(pid, 7)), sex: ({ F: 'F', M: 'M' } as Record<string, 'F' | 'M'>)[get(pid, 8)] ?? (get(pid, 8) ? 'U' : null),
    ids: Array.from({ length: reps(pid, 3) }, (_, i) => get(pid, 3, 1, i + 1)).filter(Boolean).map(identifier), phone: get(pid, 13, 12) || get(pid, 13) || null, address: get(pid, 11) ? { line1: get(pid, 11, 1), line2: get(pid, 11, 2) || null, city: get(pid, 11, 3) || null, state: get(pid, 11, 4) || null, zip: get(pid, 11, 5) || null } : null } : null;

  if (type === 'ADT') {
    const pv1 = find('PV1'); const pv2 = find('PV2'); const dg = segs.filter((s) => s.name === 'DG1'); const main = dg.find((s) => get(s, 15) === '1') ?? dg[0]; const kind = get(pv1, 2);
    const psych = /psy|behav/i.test(`${get(pv1, 10)} ${get(pv1, 3)}`); const facility = get(pv1, 39) || get(pv1, 3, 4) || sender;
    const admitted = toDate(get(pv1, 44)) ?? toDate(get(find('EVN'), 6)) ?? toDate(get(find('EVN'), 2)) ?? sent; const left = toDate(get(pv1, 45)) ?? (trigger === 'A03' ? toDate(get(find('EVN'), 6)) ?? sent : null);
    const reason = get(pv2, 3, 2) || get(pv2, 3, 1) || get(main, 3, 2) || get(main, 4) || null; const code = SYSTEM[get(main, 3, 3) || get(main, 2)] === 'icd10' ? get(main, 3, 1) || null : null;
    const event = kind === 'E' ? 'ed_visit' : kind === 'I' || kind === 'B' || ['A01', 'A06'].includes(trigger) ? (psych ? 'psychiatric_admission' : 'hospital_admission') : null;
    const cancelled = ['A11', 'A13'].includes(trigger); title = ({ A01: 'Admission notice', A03: 'Discharge notice', A04: 'Registration notice', A06: 'Admission notice', A08: 'Updated stay', A11: 'Canceled admission', A13: 'Canceled discharge' } as Record<string, string>)[trigger] ?? 'Hospital notice';
    if (event) entries.push({ kind: 'stay', id: get(pv1, 19) || null, name: words(event === 'ed_visit' ? 'Emergency department visit' : 'Hospital stay', facility ? `at ${facility}` : ''), date: admitted, data: { type: event, facility, admit_date: admitted, discharge_date: trigger === 'A13' ? null : left, disposition: get(pv1, 36) || null, reason, diagnosis_code: code, cancelled: cancelled || null, attending: person(pv1, 7) } });
    else warnings.push('This is an outpatient registration notice, not an admission. Nothing was imported.');
    if (trigger === 'A11') warnings.push('The sender canceled this admission. If it is already in the chart, mark it there.'); if (trigger === 'A13') warnings.push('The sender canceled this discharge. The member is still admitted.');
    for (const s of dg) { const name = get(s, 3, 2) || get(s, 4); if (name) { const system = SYSTEM[get(s, 3, 3) || get(s, 2)] ?? 'other'; entries.push({ kind: 'problem', name, code: get(s, 3, 1) || null, system, date: toDate(get(s, 5)), data: { description: name, code: system === 'icd10' ? get(s, 3, 1) : null, status: 'active', onset_date: null } }); } }
    for (const s of segs.filter((x) => x.name === 'AL1')) { const name = get(s, 3, 2) || get(s, 3, 1); if (name) entries.push({ kind: 'allergy', name, date: toDate(get(s, 6)), data: { allergen: name, type: ({ DA: 'medication', FA: 'food', EA: 'environmental' } as Record<string, string>)[get(s, 2)] ?? 'other', reaction: get(s, 5) || null, severity: ({ SV: 'severe', MO: 'moderate', MI: 'mild' } as Record<string, string>)[get(s, 4)] ?? 'unknown', status: 'active' } }); }
  } else if (type === 'ORU') {
    title = 'Lab results'; let obr: Segment | undefined; let orc: Segment | undefined;
    for (const s of segs) {
      if (s.name === 'ORC') orc = s; if (s.name === 'OBR') obr = s; if (s.name !== 'OBX') continue;
      const name = get(s, 3, 2) || get(s, 3, 5) || get(s, 3, 1); const kind = get(s, 2); const state = get(s, 11); const list = Array.from({ length: Math.max(1, reps(s, 5)) }, (_, i) => (['CE', 'CWE', 'CNE'].includes(kind) ? get(s, 5, 2, i + 1) || get(s, 5, 1, i + 1) : kind === 'SN' ? words(get(s, 5, 1, i + 1) + get(s, 5, 2, i + 1), get(s, 5, 3, i + 1), get(s, 5, 4, i + 1)) : kind === 'ED' ? '' : get(s, 5, 1, i + 1))).filter(Boolean);
      if (kind === 'ED') { warnings.push(`${name || 'A result'} came as an attached file inside the message. Read the original.`); continue; } if (['X', 'D', 'W'].includes(state)) { warnings.push(`${name}: the laboratory ${state === 'W' ? 'withdrew' : 'did not give'} this result.`); continue; }
      const value = list.join('\n'); if (!name || !value) { warnings.push(`${name || 'A result'} has no value and was left out.`); continue; }
      const day = toDate(get(s, 14)) ?? toDate(get(obr, 7)); const system = SYSTEM[get(s, 3, 3)] ?? 'other'; const alt = SYSTEM[get(s, 3, 6)] === 'loinc' ? get(s, 3, 4) : null;
      entries.push({ kind: 'result', id: get(obr, 3) ? `${get(obr, 3)}.${get(s, 3, 1)}` : null, name, code: system === 'loinc' ? get(s, 3, 1) : alt ?? get(s, 3, 1), system: alt ? 'loinc' : system, date: day, data: { test_name: name, loinc_code: system === 'loinc' ? get(s, 3, 1) : alt, value, unit: get(s, 6, 1) || null, reference_range: get(s, 7) || null, flag: flagOf(get(s, 8)), collected_on: day, resulted_on: toDate(get(obr, 22)) ?? sent, lab_name: get(s, 23) || sender, ordering_provider: person(obr, 16) ?? person(orc, 12), panel: get(obr, 4, 2) || null, result_status: state === 'P' ? 'preliminary' : state === 'C' ? 'corrected' : 'final', order_number: get(orc, 2) || get(obr, 2) || null } });
    }
  } else if (type === 'SIU') {
    title = trigger === 'S15' || trigger === 'S17' ? 'Canceled appointment' : trigger === 'S13' ? 'Moved appointment' : 'Appointment'; const sch = find('SCH'); const ais = find('AIS'); const start = when(get(ais, 4) || get(sch, 11, 4)); const place = find('AIL');
    if (start) entries.push({ kind: 'appointment', id: get(sch, 2) || get(sch, 1) || null, name: get(ais, 3, 2) || get(sch, 8, 2) || get(sch, 7, 2) || 'Appointment', date: toDate(get(ais, 4) || get(sch, 11, 4)), data: { starts_at: start, minutes: Number(get(sch, 9)) || null, provider: person(find('AIP'), 3), location: get(place, 3, 4) || get(place, 3, 1) || sender, cancelled: ['S15', 'S17'].includes(trigger) || null } });
    else warnings.push('The message gives no appointment time.');
  } else warnings.push(`The ${type || 'This kind of'} message is saved, but no data is imported from it.`);
  return { control_id: get(msh, 10), type, trigger, version: get(msh, 12) || '2.5.1', from: get(msh, 3), to: get(msh, 5), summary: { title, date: sent, sender, author: null, outside_id: words(get(msh, 4) || get(msh, 3), get(msh, 10)) || null, person: who, entries, warnings: [...new Set(warnings)] } };
}

/** The answer a sending system waits for: accepted, or refused with the reason in words. */
export function acknowledge(message: Pick<Hl7Message, 'control_id' | 'trigger' | 'version' | 'from'> | null, at: Date, problem: string | null): string {
  const stamp = `${at.toISOString().replace(/[-:T]/g, '').slice(0, 14)}+0000`; const safe = (v: string) => v.replace(/[|^~\\&\r\n]/g, ' ');
  return [`MSH|^~\\&|SupportSync||${safe(message?.from ?? '')}||${stamp}||ACK${message?.trigger ? `^${safe(message.trigger)}^ACK` : ''}|${at.getTime()}|P|${safe(message?.version ?? '2.5.1')}`, `MSA|${problem ? 'AE' : 'AA'}|${safe(message?.control_id ?? '')}`, ...(problem ? [`ERR|||207^Application internal error^HL70357|E||||${safe(problem)}`] : [])].join('\r') + '\r';
}
