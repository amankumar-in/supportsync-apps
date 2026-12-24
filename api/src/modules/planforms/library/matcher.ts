// Proposes what a box on a plan's form asks for, from the words printed beside it. Compared with DHCS's own referral labels and with wording that people already
// confirmed on other plans' forms. A proposal is never used until a named person confirms it (library/work.ts). Labels only: no member's value is ever compared or kept.
import data from './elements.json' with { type: 'json' };

export interface Element { id: string; table: string; kind: string; label: string; required: boolean; /** The record field it is filled from. Without one, staff answer it. */ field?: string }
export const ELEMENTS = data.elements as Element[];
export const elementById = new Map(ELEMENTS.map((e) => [e.id, e]));
/** The 30 elements about the member, the referral and the referrer that every plan's form carries. */
export const CORE = ELEMENTS.filter((e) => e.table === 'T1' || e.table === 'T2');
/** [plan, element, printed label] */
export type Remembered = [string, string, string];
export const BUILT_IN_MEMORY = data.memory as Remembered[];

export type Band = 'high' | 'medium' | 'none' | 'never';
export interface Proposal { element: string | null; field: string | null; score: number; band: Band; others: Array<{ element: string; score: number }>; reason: string }

const STOP = new Set('a an and are as at be by for from has have if in is it of on or the to with was were his her their this that any member members s'.split(' '));
/** Words of a signature, an attestation or an instruction: a person classifies the box. */
export const NEVER = /\b(signature|signed|sign here|attest|certify|i understand|by signing|submission information|next steps|instructions?)\b/i;
const HIGH = 0.8; const MARGIN = 0.08; const MEDIUM = 0.55;
const norm = (s: string) => s.replace(/[*:]+/g, ' ').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const tokens = (s: string) => norm(s).split(' ').filter((t) => t && !STOP.has(t));
const round = (n: number, d = 4) => Math.round(n * 10 ** d) / 10 ** d;

/** How alike two strings are, 0 to 1: twice the characters in common blocks (longest first) over both lengths. */
function sequence(a: string, b: string): number {
  if (!a.length && !b.length) return 1; const at = new Map<string, number[]>(); for (let j = 0; j < b.length; j++) at.set(b[j]!, [...(at.get(b[j]!) ?? []), j]);
  // Letters that make up more than one percent of a long text say nothing about it.
  if (b.length >= 200) for (const [c, list] of at) if (list.length > Math.floor(b.length / 100) + 1) at.delete(c);
  const longest = (a0: number, a1: number, b0: number, b1: number): [number, number, number] => {
    let [bi, bj, size] = [a0, b0, 0]; let before = new Map<number, number>();
    for (let i = a0; i < a1; i++) { const now = new Map<number, number>(); for (const j of at.get(a[i]!) ?? []) { if (j < b0) continue; if (j >= b1) break; const k = (before.get(j - 1) ?? 0) + 1; now.set(j, k); if (k > size) [bi, bj, size] = [i - k + 1, j - k + 1, k]; } before = now; }
    while (bi > a0 && bj > b0 && a[bi - 1] === b[bj - 1]) { bi--; bj--; size++; } while (bi + size < a1 && bj + size < b1 && a[bi + size] === b[bj + size]) size++;
    return [bi, bj, size];
  };
  let same = 0; const queue: Array<[number, number, number, number]> = [[0, a.length, 0, b.length]];
  while (queue.length) { const [a0, a1, b0, b1] = queue.pop()!; const [i, j, k] = longest(a0, a1, b0, b1); if (!k) continue; same += k; if (a0 < i && b0 < j) queue.push([a0, i, b0, j]); if (i + k < a1 && j + k < b1) queue.push([i + k, a1, j + k, b1]); }
  return (2 * same) / (a.length + b.length);
}
/** 0 to 1. Labels beside a box are often cut short, so a label that begins like the candidate counts strongly. */
export function similarity(label: string, candidate: string): number {
  const a = norm(label); const b = norm(candidate); if (!a || !b) return 0; if (a === b) return 1; const ta = new Set(tokens(label)); const tb = new Set(tokens(candidate)); const both = [...ta].filter((t) => tb.has(t)).length; const all = new Set([...ta, ...tb]).size;
  const prefix = a.length >= 18 && b.startsWith(a.slice(0, Math.max(18, a.length - 3))) ? 0.95 : 0; return round(Math.max(prefix, 0.45 * (ta.size ? both / ta.size : 0) + 0.25 * (all ? both / all : 0) + 0.3 * sequence(a, b)));
}

const GROUPS = new Set(ELEMENTS.filter((e) => e.kind === 'group').map((e) => e.id));
/** Who a box is about, as its heading and its own name in the file say. "First name" under "Referring provider" is not the member's. */
export type Whose = 'member' | 'referrer' | 'other' | null;
const PEOPLE: Array<[Exclude<Whose, null>, RegExp]> = [['other', /\b(parent|guardian|caregiver|representative|emergency|conservator|landlord|witness|interpreter|spouse|pcp|primary care|physician)\b/i], ['referrer', /\b(refer\w*|provider|requesting|submitted by|organi[sz]ation|agency|facility|staff)\b/i], ['member', /\b(member|patient|client|beneficiary|child|youth|enrollee)\b/i]];
/** The box's own words first, then its name in the file, then the heading. */
export function whose(label: string, name: string, section: string | undefined): Whose { for (const text of [label, name.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' '), section ?? '']) { const hit = PEOPLE.find(([, rx]) => rx.test(text)); if (hit) return hit[0]; } return null; }
/** The elements that can be about this person. What is about the referral, the plan or the way of contact is about everybody. */
const fitsPerson = (id: string, who: Whose) => who === null || !/^T[12]\./.test(id) || /^(T1\.(01|02|03|16|17)|T2\.(08|09|10))$/.test(id) || (who === 'member' ? id.startsWith('T1.') && !/^T1\.(18|19|20)$/.test(id) : who === 'referrer' ? id.startsWith('T2.') : /^T1\.(11|18|19|20)$/.test(id));

/** Proposals for the boxes of an ECM referral form, in reading order. Wording confirmed on the same plan's forms is left out, so that a form never proves itself. */
export function proposeReferral(labels: string[], memory: Remembered[], planId: string | null, people: Whose[] = []): Proposal[] {
  const candidates = [...ELEMENTS.filter((e) => e.label).map((e) => ({ id: e.id, table: e.table, text: e.label, from: 'DHCS' })), ...memory.filter(([plan]) => plan !== planId).map(([, id, text]) => ({ id, table: id.split('.')[0]!, text, from: 'another plan’s form' }))];
  let lastTable: string | null = null; let lastFamily: string | null = null;
  return labels.map((label, n) => {
    const who = people[n] ?? null;
    if (NEVER.test(label)) return { element: null, field: null, score: 0, band: 'never', others: [], reason: 'Signature, attestation or instruction' };
    const best = new Map<string, { score: number; table: string; from: string }>(); for (const c of candidates) { if (people.length && !fitsPerson(c.id, who)) continue; const score = similarity(label, c.text); if (score > (best.get(c.id)?.score ?? 0)) best.set(c.id, { score, table: c.table, from: c.from }); }
    const ranked = [...best].map(([id, x]) => ({ id, ...x })).sort((x, y) => y.score - x.score || (x.id < y.id ? -1 : 1));
    if (!ranked.length || ranked[0]!.score < MEDIUM) return { element: null, field: null, score: ranked[0]?.score ?? 0, band: 'none', others: ranked.slice(0, 3).map((r) => ({ element: r.id, score: round(r.score, 2) })), reason: 'No label close enough' };
    let top = ranked[0]!;
    // "Phone" is printed for the member and for the referrer: of two equal ones, the part of the form just read decides.
    const near = ranked.slice(0, 6).filter((r) => top.score - r.score < 0.02); if (near.length > 1 && lastTable) { const same = near.filter((r) => r.table === lastTable); const kin = same.length ? same : near.filter((r) => lastFamily && r.table[0] === lastFamily); if (kin.length) top = kin[0]!; }
    const margin = top.score - (ranked.find((r) => r.id !== top.id)?.score ?? 0); 
    // A label that names nobody ("First name", "Phone") is a guess unless something else on the form says whose it is.
    const nobody = people.length > 0 && who === null && /^T[12]\./.test(top.id) && !/\b(referral|plan|managed care)\b/i.test(label); const band: Band = top.score >= HIGH && margin >= MARGIN && !GROUPS.has(top.id) && !nobody ? 'high' : 'medium';
    if (band === 'high') { lastTable = top.table; if ('34'.includes(top.table[0]!)) lastFamily = top.table[0]!; }
    return { element: top.id, field: elementById.get(top.id)?.field ?? null, score: top.score, band, others: ranked.filter((r) => r.id !== top.id).slice(0, 3).map((r) => ({ element: r.id, score: round(r.score, 2) })), reason: `Similar to the ${top.from} label` };
  });
}

// Forms outside the ECM referral standard have no list of elements to match. Only a short list of plain member and referral facts is proposed.
const PLAIN: Array<[string, RegExp]> = [
  ['referrer.npi', /\bnpi\b/], ['member.full_name', /^(member|patient|client|beneficiary)?\s*(full )?name\b/], ['member.first', /^(member|patient|client)?\s*first name\b/], ['member.last', /^(member|patient|client)?\s*last name\b/], ['member.dob', /\b(dob|date of birth|birth ?date)\b/],
  ['member.cin', /\b(cin|medi-?cal (id|number|#)|member id|client index|subscriber id)\b/], ['referrer.phone', /\breferr\w*.*(phone|telephone)/], ['member.phone', /(phone|telephone|cell)(?!.*(provider|referr|agency|contact))/], ['member.address.line', /\b(street|address)\b(?!.*(provider|referr|agency|email|facility))/], ['member.address.city', /^city\b/], ['member.address.zip', /\bzip\b/],
  ['member.language', /\blanguage\b/], ['referral.date', /\b(date of referral|referral date)\b/], ['referrer.name', /\b(referr\w* (name|by|person|staff)|name of (person|individual) (making|completing))/], ['referrer.org', /\b(referr\w* (agency|organi[sz]ation|provider|facility)|agency name|organi[sz]ation)\b/], ['referrer.email', /\bemail\b/],
];
const OTHER_PERSON = /\b(representative|guardian|caregiver|parent|emergency contact|landlord|owner|witness|interpreter|conservator|contact person|physician|doctor|pcp|case manager|staff)\b/i;
const GENERIC = /^(name|phone( number)?|telephone|email|address|city|state|zip|state zip|fax|date)$/;
/** The words nearest to the box: what stands to its left can hold the label of the box before it ("CIN: Date of Birth:"). */
export const nearest = (label: string) => { const s = label.trim(); if (!s.endsWith(':')) return s; const parts = s.split(':').map((x) => x.trim()).filter(Boolean); return parts.at(-1) ?? s; };
export function proposePlain(label: string, who: Whose = null): Proposal {
  const own = nearest(label); const none = (reason: string, band: Band = 'none'): Proposal => ({ element: null, field: null, score: 0, band, others: [], reason }); if (!own) return none('No label printed'); if (NEVER.test(own)) return none('Signature, attestation or instruction', 'never');
  const low = own.toLowerCase(); if (OTHER_PERSON.test(low) && !/\bnpi\b/.test(low)) return none('Names another person'); const hit = PLAIN.find(([, rx]) => rx.test(low)); if (!hit) return none('No label close enough');
  if (who === 'other' || (who === 'referrer' && hit[0].startsWith('member.'))) { const same = who === 'referrer' ? { 'member.full_name': 'referrer.name', 'member.phone': 'referrer.phone' }[hit[0]] : undefined; return same ? { element: null, field: same, score: 0.5, band: 'medium', others: [], reason: 'The heading indicates it belongs to the referrer' } : none('Names another person'); }
  const bare = who === null && GENERIC.test(low.replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim()); return { element: null, field: hit[0], score: bare ? 0.3 : 0.6, band: 'medium', others: [], reason: bare ? 'The label does not say whose it is. Read the heading.' : 'Common wording' };
}
/** How many of the 30 core elements a form asks for. */
export function conformance(elements: Iterable<string>): { found: number; total: number; missing: Element[] } { const have = new Set(elements); return { found: CORE.filter((e) => have.has(e.id)).length, total: CORE.length, missing: CORE.filter((e) => !have.has(e.id)) }; }
