// A rejection in words a biller can act on: which field of the claim is wrong, on which record it is put right, and under it what the payer's file says.
// A 999 names a segment by its position in the file we sent, so the place is read from that file. When the segment at that position is not the one the payer names, the two
// do not belong together: then nothing is quoted and no field is guessed.
import type { Ack277Claim, Ack999Error, ClaimStatusEntry } from './edi-acks.js';
import { describe999Error, entityWords, statusRejects } from './edi-acks.js';
import { parseX12, type Segment } from './x12.js';

/** `object` and `field` say where it is put right; the record itself is found when the claim is read. `line` counts from 1. */
export interface RejectionPlace { object: 'billing_provider' | 'coverage' | 'member' | 'payer' | 'claim' | 'original_claim' | 'service_line'; field: string; line?: number }
export interface RejectionReason { text: string; place: RejectionPlace | null; /** What the file says, for whoever talks to the payer's EDI desk. */ detail: string }

interface Part { label: string; object?: RejectionPlace['object']; field?: string }
const PEOPLE: Record<string, { who: string; object?: RejectionPlace['object']; parts: Record<string, Part> }> = {
  '85': { who: 'Billing provider', object: 'billing_provider', parts: { '3': { label: 'Billing provider name', field: 'legal_name' }, '9': { label: 'Billing provider NPI', field: 'npi' } } },
  IL: { who: 'Member', object: 'member', parts: { '3': { label: 'Member last name', field: 'last_name' }, '4': { label: 'Member first name', field: 'first_name' }, '9': { label: 'Member ID on the coverage', object: 'coverage', field: 'member_number_text' } } },
  PR: { who: 'Payer', object: 'payer', parts: { '3': { label: 'Payer name', field: 'name' }, '9': { label: 'Payer ID', field: 'payer_id' } } },
  '82': { who: 'Rendering provider', object: 'service_line', parts: { '3': { label: 'Rendering provider name', field: 'rendering_user_id' }, '4': { label: 'Rendering provider first name', field: 'rendering_user_id' }, '9': { label: 'Rendering provider NPI', field: 'rendering_user_id' } } },
  DN: { who: 'Referring provider', parts: { '3': { label: 'Referring provider name' }, '9': { label: 'Referring provider NPI' } } },
  DQ: { who: 'Supervising provider', parts: { '3': { label: 'Supervising provider name' }, '9': { label: 'Supervising provider NPI' } } },
  '77': { who: 'Service location', parts: { '3': { label: 'Service location name' }, '9': { label: 'Service location NPI' } } },
  '41': { who: 'Submitter', parts: { '3': { label: 'Submitter name' }, '9': { label: 'Submitter ID' } } },
  '40': { who: 'Receiver', parts: { '3': { label: 'Receiver name' }, '9': { label: 'Receiver ID' } } },
};
const REFS: Record<string, Part> = {
  G1: { label: 'Authorization number', object: 'claim', field: 'authorization_number' }, F8: { label: 'Payer’s claim number of the original claim', object: 'original_claim', field: 'payer_claim_number' },
  EI: { label: 'Billing provider tax ID', object: 'billing_provider', field: 'tax_id' }, SY: { label: 'Billing provider tax ID', object: 'billing_provider', field: 'tax_id' }, '9F': { label: 'Referral number' }, '6R': { label: 'Line control number' },
};
const plainMissing = new Set(['1', '2', 'I9']); const badCode = new Set(['7', 'I6']);
/** What is wrong with a value, after its name. */
const wrong = (code: string): string => (plainMissing.has(code) ? 'is missing' : badCode.has(code) ? 'is not a code the payer accepts' : ({ '4': 'is too short', '5': 'is too long', '6': 'has a character that is not allowed', '8': 'is not a valid date', '9': 'is not a valid time', '12': 'is given too many times', I10: 'must be left out', I12: 'is not in the form the payer expects', I13: 'must be left out' } as Record<string, string>)[code] ?? 'is not accepted');

/** The field of the claim that one element of a segment holds. `before` are the segments of the transaction up to and including this one. */
function partOf(seg: Segment, element: string, before: Segment[]): (Part & { line?: number }) | null {
  const [at = '', piece = ''] = element.split('-'); const el = seg.el;
  const line = before.filter((s) => s.id === 'LX').length || undefined; const person = [...before].reverse().find((s) => s.id === 'NM1'); const who = PEOPLE[person?.el[1] ?? ''];
  const on = (label: string, object: RejectionPlace['object'], field: string): Part & { line?: number } => ({ label, object, field, ...(object === 'service_line' && line ? { line } : {}) });
  switch (seg.id) {
    case 'NM1': { const p = who?.parts[at]; if (!who) return null; if (!p) return { label: who.who }; const object = p.object ?? who.object; return { label: p.label, ...(object && p.field ? { object, field: p.field } : {}), ...(object === 'service_line' && line ? { line } : {}) }; }
    case 'N3': case 'N4': {
      const field = seg.id === 'N3' ? 'street' : ({ '1': 'city', '2': 'state', '3': 'zip' } as Record<string, string>)[at]; if (!who || !field) return null;
      const label = `${who.who} ${({ street: 'street address', city: 'city', state: 'state', zip: 'ZIP code' } as Record<string, string>)[field]}`;
      return person?.el[1] === 'IL' ? on(label, 'member', field) : person?.el[1] === '85' ? on(label, 'billing_provider', field) : { label };
    }
    case 'DMG': return at === '3' ? on('Member sex', 'member', 'sex_at_birth') : on('Member date of birth', 'member', 'date_of_birth');
    case 'PRV': return el[1] === 'BI' ? on('Billing provider taxonomy code', 'billing_provider', 'taxonomy') : { label: 'Rendering provider taxonomy code' };
    case 'REF': return REFS[el[1] ?? ''] ? { ...REFS[el[1]!]! } : null;
    case 'CLM': return at === '5' && (!piece || piece === '1') ? on('Place of service', 'claim', 'place_of_service') : at === '5' && piece === '3' ? { label: 'Kind of claim (first, corrected or void)' } : at === '2' ? { label: 'Total charge' } : at === '1' ? { label: 'Claim number' } : null;
    case 'HI': return on('Diagnosis', 'claim', 'diagnosis_codes');
    case 'SV1': return at === '1' ? (Number(piece) > 2 ? on('Modifier', 'service_line', 'modifier_1') : on('Service code', 'service_line', 'service_code')) : ({ '2': on('Charge amount', 'service_line', 'charge'), '4': on('Units', 'service_line', 'units'), '5': on('Place of service', 'service_line', 'place_of_service'), '7': on('Diagnosis of the service', 'service_line', 'diagnosis_1') } as Record<string, Part & { line?: number }>)[at] ?? null;
    case 'SV2': return ({ '1': on('Revenue code', 'service_line', 'revenue_code'), '2': on('Service code', 'service_line', 'service_code'), '3': on('Charge amount', 'service_line', 'charge'), '5': on('Units', 'service_line', 'units') } as Record<string, Part & { line?: number }>)[at] ?? null;
    case 'DTP': return el[1] === '472' ? on('Date of service', 'service_line', 'service_date') : null;
    default: return null;
  }
}

const asReason = (part: Part & { line?: number }, says: string, detail: string): RejectionReason => ({
  text: `${part.line ? `Service line ${part.line}: ` : ''}${part.label} ${says}.`,
  place: part.object && part.field ? { object: part.object, field: part.field, ...(part.line ? { line: part.line } : {}) } : null, detail,
});

/** The reasons of a rejected file (999), read together with the file that was sent. */
export function reasonsOf999(errors: Ack999Error[], fileText: string | null, setControl: string): RejectionReason[] {
  let segments: Segment[] = [];
  try { segments = fileText ? parseX12(fileText).sets.find((s) => Number(s.control) === Number(setControl))?.segments ?? [] : []; } catch { segments = []; }
  return errors.flatMap((e) => {
    const technical = describe999Error(e); const at = segments.findIndex((s) => s.position === e.position); const found = at >= 0 && segments[at]!.id === e.segmentId ? segments[at]! : null;
    // A segment that is missing has nothing to quote: the position says where it should have stood.
    if (!found) return [{ text: e.code === '3' || e.code === 'I6' ? 'The payer says a required part of the claim is missing.' : 'The payer could not read a part of the claim.', place: null, detail: `${technical}${segments.length && at >= 0 && e.code !== '3' && e.code !== 'I6' ? ` The file we sent has another segment (${segments[at]!.id}) at that place, so ask the payer which one is meant.` : ''}` }];
    const detail = `${technical} The segment reads “${found.el.join('*').slice(0, 80)}”.`; const before = segments.slice(0, at + 1);
    const named = e.elements.map((x) => { const part = partOf(found, x.position, before); return part ? asReason(part, wrong(x.code), detail) : null; }).filter((x) => x !== null);
    if (named.length) return named;
    const whole = partOf(found, '', before); return [whole ? asReason({ ...whole }, 'is not accepted', detail) : { text: 'The payer could not read a part of the claim.', place: null, detail }];
  });
}

// ---------- 277CA ----------

/** Status codes that name one field, by who they speak of (the entity code; '' for any). */
const STATUS_PLACE: Record<string, Record<string, Omit<RejectionPlace, 'line'>>> = {
  '33': { '': { object: 'coverage', field: 'member_number_text' } }, '164': { IL: { object: 'coverage', field: 'member_number_text' }, QC: { object: 'coverage', field: 'member_number_text' } },
  '125': { IL: { object: 'member', field: 'last_name' }, QC: { object: 'member', field: 'last_name' }, '85': { object: 'billing_provider', field: 'legal_name' } },
  '126': { IL: { object: 'member', field: 'street' }, QC: { object: 'member', field: 'street' }, '85': { object: 'billing_provider', field: 'street' } },
  '128': { '85': { object: 'billing_provider', field: 'tax_id' } }, '562': { '85': { object: 'billing_provider', field: 'npi' }, '82': { object: 'service_line', field: 'rendering_user_id' } }, '145': { '85': { object: 'billing_provider', field: 'taxonomy' } },
  '157': { '': { object: 'member', field: 'sex_at_birth' } }, '158': { '': { object: 'member', field: 'date_of_birth' } },
  '187': { '': { object: 'service_line', field: 'service_date' } }, '249': { '': { object: 'claim', field: 'place_of_service' } }, '252': { '': { object: 'claim', field: 'authorization_number' } },
  '254': { '': { object: 'claim', field: 'diagnosis_codes' } }, '255': { '': { object: 'claim', field: 'diagnosis_codes' } }, '453': { '': { object: 'service_line', field: 'modifier_1' } }, '454': { '': { object: 'service_line', field: 'service_code' } },
};
/** The code list says "Entity's address. Usage: This code requires use of an Entity Code."; a biller reads "The member's address is missing.". */
function statusWords(s: ClaimStatusEntry): string {
  const said = s.statusText.replace(/\s*Usage:.*$/s, '').trim(); const who = ['IL', 'QC'].includes(s.entity) ? 'member' : entityWords[s.entity]; const thing = /^Entity's (.+?)\.?$/.exec(said)?.[1];
  const words = thing ? `${who ? `The ${who}’s ${thing}` : thing.charAt(0).toUpperCase() + thing.slice(1)}${s.category === 'A6' ? ' is missing' : ' is not accepted'}` : said.replace(/\bEntity\b/, who ? `The ${who}` : 'Entity');
  const own = s.message.startsWith(s.statusText) ? s.message.slice(s.statusText.length).replace(/^ \([^)]*\)/, '').trim() : '';
  return `${words.replace(/\.?$/, '.')}${own ? ` ${own.replace(/\.?$/, '.')}` : ''}`;
}
/** The reasons a payer gave for one claim (277CA): its own words, with the field they speak of where the code names one. */
export function reasonsOf277(claim: Ack277Claim, lineOf: (control: string | null) => number | undefined): RejectionReason[] {
  const one = (s: ClaimStatusEntry, line?: number): RejectionReason => {
    const found = STATUS_PLACE[s.status]; const place = found?.[s.entity] ?? found?.[''] ?? null;
    return { text: `${line ? `Service line ${line}: ` : ''}${statusWords(s)}`, place: place ? { ...place, ...(place.object === 'service_line' && line ? { line } : {}) } : null, detail: `${s.categoryText.replace(/\.?$/, '.')} Status ${s.category}:${s.status}${s.entity ? `:${s.entity}` : ''}, ${s.statusText.replace(/\s*Usage:.*$/s, '')}` };
  };
  const all = [...claim.statuses.filter(statusRejects).map((s) => one(s)), ...claim.lines.flatMap((l) => l.statuses.filter(statusRejects).map((s) => one(s, lineOf(l.lineControl))))];
  return all.filter((x, i) => all.findIndex((y) => y.text === x.text) === i);
}
export const reasonText = (reasons: RejectionReason[]): string => reasons.map((r) => r.text).filter((t, i, all) => all.indexOf(t) === i).join(' ');
