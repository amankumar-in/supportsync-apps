// The immunization message (HL7 2.5.1 VXU^V04) for California's registry, and the registry's answer (ACK).
// Follows "CAIR HL7 v2.5.1 VXU Implementation Guide" 4.1 (IMM-1582, March 2026). Pure: no database, no network.
import { ETHNICITY_OUT, RACE_OUT } from '../health-exchange/model.js';

export interface StaffName { first: string; last: string; npi: string | null; suffix: string | null }
export interface Dose {
  id: string; vaccine: string; cvx: string | null; ndc: string | null; given_on: string | null; amount: number | null; unit: string | null; lot: string | null; expires_on: string | null; maker: string | null; route: string | null; site: string | null;
  eligibility: string | null; given_by: StaffName | null; ordered_by: StaffName | null; /** Given here, or only told to us. */ historical: boolean; refused_by_parent: boolean; action: 'A' | 'U' | 'D';
}
export interface Patient {
  number: string; first: string; middle: string | null; last: string; suffix: string | null; dob: string | null; dod: string | null; sex: string | null; race: string[]; ethnicity: string | null; street: string | null; unit: string | null; city: string | null; state: string | null; zip: string | null;
  home: string | null; mobile: string | null; email: string | null; language: string | null; /** The person's choice, asked by staff: true shares the record with other clinicians in the registry. */ share: boolean | null; share_asked_on: string | null; next_of_kin: Array<{ first: string; last: string; relationship: string; phone: string | null }>;
}
export interface Envelope { facility: string; org: string; controlId: string; sentAt: string; system: string }

export const ELIGIBILITY: Record<string, { label: string; source: string; sourceLabel: string }> = {
  V01: { label: 'Not VFC eligible', source: 'PHC70', sourceLabel: 'Private funds' }, V02: { label: 'VFC eligible, Medi-Cal', source: 'VXC51', sourceLabel: 'Public VFC' }, V03: { label: 'VFC eligible, uninsured', source: 'VXC51', sourceLabel: 'Public VFC' },
  V04: { label: 'VFC eligible, American Indian or Alaska Native', source: 'VXC51', sourceLabel: 'Public VFC' }, V05: { label: 'VFC eligible, underinsured', source: 'VXC51', sourceLabel: 'Public VFC' }, V23: { label: '317 funded', source: 'VXC52', sourceLabel: 'Public non-VFC' }, CAA01: { label: 'State General Fund vaccine', source: 'VXC52', sourceLabel: 'Public non-VFC' },
};
export const ROUTES: Record<string, [string, string]> = { im: ['C28161', 'Intramuscular'], sc: ['C38299', 'Subcutaneous'], id: ['C38238', 'Intradermal'], nasal: ['C38284', 'Nasal'], oral: ['C38288', 'Oral'], percutaneous: ['C38676', 'Percutaneous'] };
export const SITES: Record<string, string> = { LA: 'Left arm', RA: 'Right arm', LD: 'Left deltoid', RD: 'Right deltoid', LT: 'Left thigh', RT: 'Right thigh', LVL: 'Left vastus lateralis', RVL: 'Right vastus lateralis', LG: 'Left gluteus medius', RG: 'Right gluteus medius', LLFA: 'Left lower forearm', RLFA: 'Right lower forearm' };
/** Appendix B: the professional suffixes the registry accepts. */
export const SUFFIXES = 'AA AS BA BN BS BSN CANP CER CMA CNA CNM CNP CNS CPhT CPNP CRN DDS DIP DMD DO EMT EMT-P FNP FPNP HS JD LPN LVN MA MBA MD MDA MPH MS MSN MT ND NG NMD NP OD PA PHARMD PHD PHN PN RCP RMA RN RPH SEC SN STU TS'.split(' ');
export const suffixOf = (credentials: string | null | undefined): string | null => { for (const part of String(credentials ?? '').split(/[\s,;/]+/)) { const hit = SUFFIXES.find((s) => s.toUpperCase() === part.replace(/\./g, '').toUpperCase()); if (hit) return hit; } return null; };
const RELATION: Record<string, [string, string]> = { parent: ['PAR', 'Parent'], legal_guardian: ['GRD', 'Guardian'], spouse_or_partner: ['SPO', 'Spouse'], child: ['CHD', 'Child'], sibling: ['SIB', 'Sibling'] };

/** Letters, hyphens, apostrophes and spaces only: the registry rejects anything else in a name. */
export const cleanName = (v: string | null | undefined) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’‘`]/g, "'").replace(/[^A-Za-z' -]/g, '').replace(/\s+/g, ' ').trim();
const esc = (v: unknown) => String(v ?? '').replace(/[\r\n]+/g, ' ').replace(/[\\|^~&]/g, (c) => ({ '\\': '\\E\\', '|': '\\F\\', '^': '\\S\\', '~': '\\R\\', '&': '\\T\\' })[c]!);
const day = (v: string | null) => (v ? v.slice(0, 10).replace(/-/g, '') : '');
const comp = (...parts: Array<string | null | undefined>) => parts.map((p) => p ?? '').join('^').replace(/\^+$/, '');
const phone = (v: string | null) => { const d = String(v ?? '').replace(/\D/g, '').slice(-10); return d.length === 10 ? d : null; };
const tel = (v: string | null, kind: 'PH' | 'CP') => { const p = phone(v); return p ? `^PRN^${kind}^^^${p.slice(0, 3)}^${p.slice(3)}` : null; };
const xcn = (s: StaffName | null) => { if (!s) return ''; const npi = s.npi && /^\d{10}$/.test(s.npi) ? s.npi : null; const f = Array<string>(21).fill(''); f[1] = esc(cleanName(s.last)); f[2] = esc(cleanName(s.first)); f[20] = s.suffix ?? ''; if (npi) { f[0] = npi; f[8] = 'CMS_NPPES'; f[9] = 'L'; f[12] = 'NPI'; } return f.join('^').replace(/\^+$/, ''); };
const seg = (name: string, fields: Record<number, string | undefined>) => { const n = Math.max(...Object.keys(fields).map(Number)); return [name, ...Array.from({ length: n }, (_, i) => fields[i + 1] ?? '')].join('|').replace(/\|+$/, ''); };

export interface Problem { level: 'needed' | 'warning'; about: 'member' | 'dose' | 'staff' | 'settings'; message: string }
/** What stops a dose from being reported, and what the registry will answer with a warning. */
export function problemsOf(p: Patient, d: Dose, where: { facility: string | null; org: string | null }): Problem[] {
  const out: Problem[] = []; const need = (ok: unknown, about: Problem['about'], message: string) => { if (!ok) out.push({ level: 'needed', about, message }); }; const warn = (ok: unknown, about: Problem['about'], message: string) => { if (!ok) out.push({ level: 'warning', about, message }); };
  need(where.facility, 'settings', 'Sending facility ID is missing.'); need(where.org, 'settings', 'The registry code of the site is missing.');
  need(cleanName(p.first).length > 1 && cleanName(p.last).length > 1, 'member', 'First and last name need at least two letters.'); need(p.dob, 'member', 'Date of birth is missing.'); need(p.share !== null, 'member', 'Sharing choice is missing. Tell the member about the registry and record their choice.');
  need(d.cvx || d.ndc, 'dose', 'CVX or NDC code is missing.'); need(d.given_on, 'dose', 'Date administered is missing.');
  if (d.action !== 'D' && !d.historical && !d.refused_by_parent) {
    need(d.lot, 'dose', 'Lot number is missing.'); need(d.maker, 'dose', 'Manufacturer code (MVX) is missing.'); need(d.given_by, 'staff', 'Administered by is missing.'); need(d.eligibility, 'dose', 'Vaccine eligibility is missing.');
    warn(!d.given_by || d.given_by.suffix, 'staff', 'The administering staff member has no credential the registry accepts.'); warn(d.ordered_by?.npi && d.ordered_by.suffix, 'staff', 'Ordering provider with an NPI and credential is missing.'); warn(d.amount, 'dose', 'Dose amount is missing.'); warn(d.expires_on, 'dose', 'Expiration date is missing.'); warn(d.route && d.site, 'dose', 'Route or body site is missing.');
  }
  warn(p.race.some((r) => RACE_OUT[r] || r === 'declined_to_answer'), 'member', 'Race is missing. California requires it.'); warn(p.ethnicity && (ETHNICITY_OUT[p.ethnicity] || p.ethnicity === 'declined_to_answer'), 'member', 'Ethnicity is missing. California requires it.'); warn(p.street && p.city && p.zip, 'member', 'Address is missing.'); warn(phone(p.mobile) || phone(p.home) || p.email, 'member', 'Phone and email are missing.');
  return out;
}

export function buildVxu(p: Patient, doses: Dose[], e: Envelope): string {
  const declined = 'PHC1175^Prefer Not to Say^CDCREC'; const race = p.race.map((r) => (r === 'declined_to_answer' ? declined : RACE_OUT[r] ? comp(RACE_OUT[r].code, esc(RACE_OUT[r].label), 'CDCREC') : null)).filter(Boolean).join('~');
  const eth = p.ethnicity === 'declined_to_answer' ? declined : p.ethnicity && ETHNICITY_OUT[p.ethnicity] ? comp(ETHNICITY_OUT[p.ethnicity]!.code, esc(ETHNICITY_OUT[p.ethnicity]!.label), 'CDCREC') : '';
  const reach = [tel(p.home, 'PH'), tel(p.mobile, 'CP'), p.email ? `^NET^Internet^${esc(p.email)}` : null].filter(Boolean).join('~');
  const lines = [
    `MSH|^~\\&|${esc(e.system)}|${esc(e.facility)}||CAIR2|${e.sentAt}||VXU^V04^VXU_V04|${esc(e.controlId)}|P|2.5.1|||ER|AL|||||Z22^CDCPHINVS|${esc(e.org)}`,
    seg('PID', { 1: '1', 3: comp(esc(p.number), '', '', esc(e.system), 'MR'), 5: comp(esc(cleanName(p.last)), esc(cleanName(p.first)), esc(cleanName(p.middle)), esc(cleanName(p.suffix)), '', '', 'L'), 7: day(p.dob), 8: p.sex && ['F', 'M', 'X'].includes(p.sex) ? p.sex : 'U', 10: race,
      11: p.street && p.city ? comp(esc(p.street.slice(0, 50)), esc(p.unit), esc(p.city.slice(0, 50)), esc((p.state ?? 'CA').toUpperCase()), esc(p.zip), '', 'H') : '', 13: reach, 15: p.language === 'english' ? 'ENG^English^HL70296' : p.language === 'spanish' ? 'SPA^Spanish^HL70296' : '', 22: eth, ...(p.dod ? { 29: day(p.dod), 30: 'Y' } : {}) }),
    // An empty choice is never sent: problemsOf stops it, because the registry reads empty as "share".
    seg('PD1', { 12: p.share === null ? '' : p.share ? 'N' : 'Y', 13: day(p.share_asked_on), 16: p.dod ? 'P' : 'A', 17: day(p.dod ?? p.share_asked_on) }),
    ...p.next_of_kin.filter((k) => cleanName(k.first) && cleanName(k.last)).slice(0, 3).map((k, i) => seg('NK1', { 1: String(i + 1), 2: comp(esc(cleanName(k.last)), esc(cleanName(k.first))), 3: comp(...(RELATION[k.relationship] ?? ['OTH', 'Other']), 'HL70063'), 5: tel(k.phone, 'PH') ?? '' })),
  ];
  for (const d of doses) {
    const given = !d.historical && !d.refused_by_parent; const cvx = d.cvx ? [d.cvx, esc(d.vaccine), 'CVX'] : []; const ndc = d.ndc ? [esc(d.ndc), esc(d.vaccine), 'NDC'] : []; const fund = d.eligibility ? ELIGIBILITY[d.eligibility] : null;
    lines.push(seg('ORC', { 1: 'RE', 3: comp(esc(d.id), esc(e.system)), ...(given ? { 12: xcn(d.ordered_by) } : {}), 17: esc(e.org) }));
    lines.push(seg('RXA', {
      1: '0', 2: '1', 3: day(d.given_on), 5: comp(...ndc, ...cvx), 6: given && d.amount ? String(d.amount) : '999', ...(given && d.amount ? { 7: comp(esc(d.unit ?? 'mL'), esc(d.unit ?? 'mL'), 'UCUM') } : {}), 9: d.historical ? '01^Historical information^NIP001' : '00^New immunization record^NIP001',
      ...(given ? { 10: xcn(d.given_by), 11: `^^^${esc(e.org)}`, 15: esc(d.lot), 16: day(d.expires_on), 17: comp(esc(d.maker), '', 'MVX') } : {}), ...(d.refused_by_parent ? { 18: '00^Parental decision^NIP002' } : {}), 20: d.refused_by_parent ? 'RE' : 'CP', 21: d.action,
    }));
    if (!given) continue;
    if (d.route || d.site) lines.push(seg('RXR', { 1: d.route && ROUTES[d.route] ? comp(...ROUTES[d.route]!, 'NCIT') : '', 2: d.site && SITES[d.site] ? comp(d.site, esc(SITES[d.site]), 'HL70163') : '' }));
    if (fund) { lines.push(seg('OBX', { 1: '1', 2: 'CE', 3: '64994-7^Vaccine funding program eligibility category^LN', 4: '1', 5: comp(d.eligibility!, esc(fund.label), 'HL70064'), 11: 'F', 14: day(d.given_on) })); lines.push(seg('OBX', { 1: '2', 2: 'CE', 3: '30963-3^Vaccine funding source^LN', 4: '1', 5: comp(fund.source, esc(fund.sourceLabel), 'CDCPHINVS'), 11: 'F' })); }
  }
  return `${lines.join('\r')}\r`;
}

export interface Ack { code: 'AA' | 'AE' | 'AR' | null; controlId: string | null; errors: Array<{ severity: 'E' | 'W' | 'I'; segment: string | null; /** Which one, when the segment repeats. */ index: number | null; message: string }> }
/** Reads the registry's answer. E: that part was refused. W: saved with something missing. I: for information. */
export function readAck(text: string): Ack {
  const lines = text.replace(/\u000b|\u001c/g, '').split(/\r\n|\r|\n/).map((l) => l.trim()).filter(Boolean); const msa = lines.find((l) => l.startsWith('MSA|'))?.split('|'); const code = msa?.[1]?.trim();
  return { code: code === 'AA' || code === 'AE' || code === 'AR' ? code : null, controlId: msa?.[2]?.trim() || null, errors: lines.filter((l) => l.startsWith('ERR|')).map((l) => { const f = l.split('|'); const at = (f[2] ?? '').split('^'); const s = (f[4] ?? '').trim(); return { severity: s === 'W' || s === 'I' ? s : 'E', segment: at[0] || null, index: Number(at[1]) || null, message: (f[8] || f[7] || (f[5] ?? '').split('^')[1] || 'The registry gave no reason.').trim() }; }) };
}
export type Outcome = 'accepted' | 'warning' | 'rejected';
/** What the answer means for the n-th dose of the message (from 1). A refused PID or MSH refuses every dose. */
export function outcomeOf(ack: Ack, n: number): { outcome: Outcome; messages: string[] } {
  const mine = ack.errors.filter((e) => !['RXA', 'ORC', 'RXR', 'OBX'].includes(e.segment ?? '') || !e.index || e.index === n); const messages = mine.map((e) => e.message);
  if (!ack.code) return { outcome: 'rejected', messages: ['The registry’s answer could not be read.'] };
  if (ack.code === 'AR' || mine.some((e) => e.severity === 'E')) return { outcome: 'rejected', messages }; return { outcome: mine.some((e) => e.severity === 'W') ? 'warning' : 'accepted', messages };
}
