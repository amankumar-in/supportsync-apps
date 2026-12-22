// Finds the values on an insurance card in the text read from its photo. Nothing here is saved: each value is a
// suggestion a person accepts field by field (MEMB-020, ELIG-006). Precedent: Tebra's insurance card capture and
// athenahealth's card scan, which show the values beside the image.
// Card layouts: the Medi-Cal Benefits Identification Card's ID is the nine-character CIN, a check digit and a four-digit
// issue date (Gold Coast provider manual, page 30); the Medicare number format is CMS's published MBI pattern.
export interface OcrWord { text: string; confidence: number; x0: number; x1: number }
export interface OcrLine { words: OcrWord[] }
export type Side = 'front' | 'back';
export type CardKind = 'medi_cal' | 'medicare' | 'plan';
export type CardField = 'payer_id' | 'plan_name' | 'member_number_text' | 'group_number' | 'subscriber_name' | 'effective_date' | 'rx_bin' | 'rx_pcn' | 'rx_group';
export interface Suggestion { field: CardField; value: string; /** What a person reads, when the value is a record id. */ label?: string; confidence: 'high' | 'check'; side: Side; /** The words on the card it came from. */ from: string }
export interface PayerFact { id: string; name: string; short_name?: string | null; type?: string | null }
export interface CardReading { kind: CardKind | null; name: string | null; date_of_birth: string | null; suggestions: Suggestion[]; text: { front: string[]; back: string[] } }

/** Below this the engine itself was unsure of a character. */
export const SURE = 85;

const textOf = (words: OcrWord[]) => words.map((w) => w.text).join(' ').trim();
const lowest = (words: OcrWord[]) => (words.length ? Math.min(...words.map((w) => w.confidence)) : 0);

// ---------- Numbers with a published shape ----------

const LETTER = 'AC-HJKMNP-RT-Y';
const MBI = new RegExp(`^[1-9][${LETTER}][0-9${LETTER}][0-9][${LETTER}][0-9${LETTER}][0-9][${LETTER}]{2}[0-9]{2}$`);
export const isMbi = (value: string) => MBI.test(value);
const DIGIT_LOOKALIKE: Record<string, string> = { O: '0', Q: '0', D: '0', I: '1', L: '1', Z: '2', S: '5', G: '6', B: '8' };
const asDigit = (c: string) => DIGIT_LOOKALIKE[c] ?? c;
const MBI_DIGITS = [0, 3, 6, 9, 10];

/** A Medicare number as read, or with the one slip a reader makes (a look-alike character, or one character read twice). */
export function readMbi(raw: string): { value: string; exact: boolean } | null {
  const text = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (isMbi(text)) return { value: text, exact: true };
  const tries = text.length === 11 ? [text] : text.length === 12 ? [...text].flatMap((c, i) => (i < 11 && asDigit(c) === asDigit(text[i + 1]!) ? [text.slice(0, i) + text.slice(i + 1)] : [])) : [];
  const whole = new Set(tries.filter(isMbi));
  const found = whole.size ? whole : new Set(tries.map((t) => [...t].map((c, i) => (MBI_DIGITS.includes(i) ? asDigit(c) : c)).join('')).filter(isMbi));
  return found.size === 1 ? { value: [...found][0]!, exact: false } : null;
}

/** The CIN on a Medi-Cal card: eight digits and a letter, alone or as the start of the 14-character card number. */
export function readCin(raw: string): { value: string; exact: boolean } | null {
  const text = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (text.length !== 9 && text.length !== 14) return null;
  const nine = text.slice(0, 9);
  if (/^\d{8}[A-Z]$/.test(nine) && /^\d*$/.test(text.slice(9))) return { value: nine, exact: true };
  const fixed = [...nine].map((c, i) => (i < 8 ? asDigit(c) : c)).join('');
  return /^\d{8}[A-Z]$/.test(fixed) && /^\d*$/.test([...text.slice(9)].map(asDigit).join('')) ? { value: fixed, exact: false } : null;
}

const iso = (y: number, m: number, d: number): string | null => {
  const year = y < 100 ? (y > 40 ? 1900 : 2000) + y : y;
  const day = new Date(Date.UTC(year, m - 1, d));
  return m >= 1 && m <= 12 && day.getUTCMonth() === m - 1 && day.getUTCDate() === d && year > 1900 && year < 2100 ? day.toISOString().slice(0, 10) : null;
};
export function readDate(text: string): string | null {
  const m = /(?<!\d)(\d{1,2})[/\-. ](\d{1,2})[/\-. ](\d{4}|\d{2})(?!\d)/.exec(text);
  return m ? iso(Number(m[3]), Number(m[1]), Number(m[2])) : null;
}

// ---------- Labels ----------

const LABELS: Array<{ key: string; test: RegExp }> = [
  { key: 'rx_bin', test: /^(rx\s*)?bin\s*(no\.?|number|#)?\s*:?$/i },
  { key: 'rx_pcn', test: /^(rx\s*)?pcn\s*(no\.?|number|#)?\s*:?$/i },
  { key: 'rx_group', test: /^rx\s*(grp|group)\s*(no\.?|number|#)?\s*:?$/i },
  { key: 'group', test: /^(group|grp)\s*(id|no\.?|number|#)?\s*:?$/i },
  { key: 'member_id', test: /^((member|subscriber|enrollee|cardholder|medi-?cal|medicare|policy|cin)\s*)?(id|identification|number|cin)\s*(no\.?|number|#)?\s*:?$/i },
  { key: 'medicare', test: /^medicare\s*(number|no\.?)(\/.*)?$/i },
  { key: 'name', test: /^((member|subscriber|enrollee|patient|cardholder)(['’]?s)?\s*)?name(\/nombre)?\s*:?$/i },
  { key: 'subscriber', test: /^(member|subscriber|enrollee|cardholder)\s*:$/i },
  { key: 'effective', test: /^((coverage|member|plan)\s*)?(effective|eff\.?|effective date|eff\.? date|start date|coverage starts?|starts)(\s*(date|on))?(\/.*)?\s*:?$/i },
  { key: 'born', test: /^(dob|date of birth|birth\s*date|birthdate)\s*:?$/i },
  { key: 'stop', test: /^(pcp|issued?|issue date|copay|plan|phone|payer id|entitled|dependents?|expir\w*|network)(\s*(name|date|id))?(\/.*)?\s*:?$/i },
];
interface Label { key: string; from: number; to: number }

/** Where the labels are on a line, longest reading first ("Member ID No." before "Member"). A colon ends a label. */
export function labelsOf(line: OcrLine): Label[] {
  const out: Label[] = [];
  for (let i = 0; i < line.words.length; i += 1) {
    for (let n = Math.min(4, line.words.length - i); n >= 1; n -= 1) {
      const text = textOf(line.words.slice(i, i + n));
      const hit = LABELS.find((l) => l.test.test(text));
      if (!hit) continue;
      out.push({ key: hit.key, from: i, to: i + n - 1 });
      i += n - 1;
      break;
    }
  }
  return out;
}

/** The words a label names: to its right up to the next label, otherwise under it in the same column. */
function valueWords(lines: OcrLine[], index: number, label: Label, labels: Label[], good: (words: OcrWord[]) => boolean): OcrWord[] | null {
  const line = lines[index]!;
  const next = labels.find((l) => l.from > label.to);
  const right = line.words.slice(label.to + 1, next?.from ?? undefined);
  if (right.length && good(right)) return right;
  const left = line.words[label.from]!;
  const height = Math.max(40, (left.x1 - left.x0));
  const until = next ? line.words[next.from]!.x0 - 8 : Infinity;
  for (const below of lines.slice(index + 1, index + 3)) {
    if (labelsOf(below).length === 1 && labelsOf(below)[0]!.from === 0 && labelsOf(below)[0]!.to === below.words.length - 1) continue;
    const words = below.words.filter((w) => w.x0 >= left.x0 - height && w.x0 < until);
    if (words.length && good(words)) return words;
  }
  return null;
}

const NAME_WORD = /^[A-Z][A-Z'’.-]*,?$/i;
const NOT_NAME = /\b(medi-?cal|medicare|health|plan|card|state|california|benefits?|identification|insurance|member|services?|group|hospital|part|name|issue|date)\b/i;
const looksLikeName = (words: OcrWord[]) => words.length >= 2 && words.length <= 5 && words.every((w) => NAME_WORD.test(w.text)) && !NOT_NAME.test(textOf(words));
/** "RIVERA, ALMA Z" and "ALMA Z RIVERA" both read as "Alma Z Rivera". */
export function properName(text: string): string {
  const clean = text.replace(/[^\p{L}'’.,\- ]/gu, '').replace(/\s+/g, ' ').trim();
  const [last, first] = clean.includes(',') ? clean.split(',').map((p) => p.trim()) : [null, null];
  return (first ? `${first} ${last}` : clean.replace(/,/g, '')).toLowerCase().replace(/(^|[\s'’-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());
}

// ---------- The payer ----------

const plain = (text: string) => text.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
/** The agency's own payer whose name is printed on the card. The longest name wins, so "Health Net" does not take "Health Net Medicare". */
export function matchPayer(text: string, payers: PayerFact[]): PayerFact | null {
  const body = ` ${plain(text)} `;
  const hits = payers.flatMap((p) => [p.name, p.short_name ?? ''].map((n) => plain(n.replace(/\([^)]*\)/g, ''))).filter((n) => n.length >= 4 && body.includes(` ${n} `)).map((n) => ({ p, size: n.length })));
  hits.sort((a, b) => b.size - a.size);
  return hits[0]?.p ?? null;
}

// ---------- The whole card ----------

export function readCard(sides: { front: OcrLine[]; back?: OcrLine[] }, payers: PayerFact[]): CardReading {
  const front = sides.front.filter((l) => l.words.length); const back = (sides.back ?? []).filter((l) => l.words.length);
  const text = { front: front.map((l) => textOf(l.words)), back: back.map((l) => textOf(l.words)) };
  const all = [...text.front, ...text.back].join('\n');
  const kind: CardKind | null = /medicare health insurance|medicare number/i.test(all) ? 'medicare'
    : /benefits? identification card/i.test(all) || /\b\d{8}[A-Z]\d{5}\b/.test(all.replace(/ /g, '')) && /state of california/i.test(all) ? 'medi_cal'
      : all.trim() ? 'plan' : null;
  const found = new Map<CardField, Suggestion>();
  const put = (field: CardField, value: string, words: OcrWord[], side: Side, options: { exact?: boolean; label?: string } = {}) => {
    if (found.has(field) || !value) return;
    found.set(field, { field, value, ...(options.label ? { label: options.label } : {}), confidence: options.exact !== false && lowest(words) >= SURE ? 'high' : 'check', side, from: textOf(words) });
  };
  let name: string | null = null; let born: string | null = null; let idLine = -1;

  for (const side of ['front', 'back'] as const) {
    const lines = side === 'front' ? front : back;
    lines.forEach((line, index) => {
      const labels = labelsOf(line);
      for (const label of labels) {
        const value = (good: (words: OcrWord[]) => boolean) => valueWords(lines, index, label, labels, good);
        const code = (min: number) => value((w) => /\d/.test(w[0]!.text) && w[0]!.text.replace(/[^A-Za-z0-9]/g, '').length >= min);
        if (label.key === 'rx_bin') { const w = value((x) => /^\d{6}$/.test(x[0]!.text)); if (w) put('rx_bin', w[0]!.text, w.slice(0, 1), side); }
        if (label.key === 'rx_pcn') { const w = value((x) => /^[A-Z0-9]{2,12}$/i.test(x[0]!.text)); if (w) put('rx_pcn', w[0]!.text.toUpperCase(), w.slice(0, 1), side); }
        if (label.key === 'rx_group') { const w = value((x) => /^[A-Z0-9-]{2,15}$/i.test(x[0]!.text)); if (w) put('rx_group', w[0]!.text.toUpperCase(), w.slice(0, 1), side); }
        if (label.key === 'group') { const w = code(3); if (w) put('group_number', w[0]!.text.toUpperCase(), w.slice(0, 1), side); }
        if (label.key === 'effective') { const w = value((x) => Boolean(readDate(textOf(x)))); if (w) put('effective_date', readDate(textOf(w))!, w, side); }
        if (label.key === 'born') { const w = value((x) => Boolean(readDate(textOf(x)))); if (w) born ??= readDate(textOf(w)); }
        if ((label.key === 'name' || label.key === 'subscriber') && !name) { const w = value(looksLikeName); if (w) { name = properName(textOf(w)); put('subscriber_name', name, w, side); } }
        if (label.key === 'member_id' || label.key === 'medicare') {
          const w = code(5);
          if (!w) continue;
          if (idLine < 0) idLine = side === 'front' ? index : -1;
          if (kind === 'medicare') { const mbi = readMbi(w[0]!.text); if (mbi) put('member_number_text', mbi.value, w.slice(0, 1), side, { exact: mbi.exact }); continue; }
          const cin = readCin(w[0]!.text);
          if (cin && (kind === 'medi_cal' || cin.exact)) put('member_number_text', cin.value, w.slice(0, 1), side, { exact: cin.exact });
          else put('member_number_text', w[0]!.text.toUpperCase().replace(/[^A-Z0-9-]/g, ''), w.slice(0, 1), side);
        }
      }
    });
    // A number with a published shape is read even when its label was not.
    for (const [index, line] of lines.entries()) for (const word of line.words) {
      if (found.has('member_number_text')) break;
      const hit = kind === 'medicare' ? readMbi(word.text) : readCin(word.text);
      if (hit?.exact) { put('member_number_text', hit.value, [word], side); if (side === 'front') idLine = index; }
    }
  }
  if (kind === 'medicare' && !found.has('effective_date')) {
    // Part B pays for the services this product bills, so its start date is the one offered.
    const line = front.find((l) => /part b/i.test(textOf(l.words)) && readDate(textOf(l.words))) ?? front.find((l) => /part a/i.test(textOf(l.words)) && readDate(textOf(l.words)));
    if (line) put('effective_date', readDate(textOf(line.words))!, line.words, 'front');
  }
  if (kind === 'medi_cal') {
    // The state card prints the name under the number and the birth date under the name, with no labels.
    found.delete('effective_date');
    for (const line of idLine >= 0 ? front.slice(idLine + 1, idLine + 4) : []) {
      if (!name && looksLikeName(line.words)) { name = properName(textOf(line.words)); put('subscriber_name', name, line.words, 'front'); }
      else if (!born) born = readDate(textOf(line.words));
    }
  }
  const ofType = (types: string[]) => { const list = payers.filter((p) => types.includes(String(p.type))); return list.length === 1 ? list[0]! : null; };
  const printed = kind === 'plan' ? matchPayer(text.front.join('\n'), payers) ?? matchPayer(text.back.join('\n'), payers) : null;
  const payer = printed ?? (kind === 'medicare' ? ofType(['medicare_b']) : kind === 'medi_cal' ? ofType(['medi_cal_ffs']) : null);
  const suggestions = [...found.values()];
  // A state Medi-Cal card or a Medicare card does not name the health plan, so that payer always needs a look.
  if (payer) suggestions.unshift({ field: 'payer_id', value: payer.id, label: payer.name, confidence: printed ? 'high' : 'check', side: 'front', from: printed ? printed.name : kind === 'medicare' ? 'Medicare card' : 'Medi-Cal card' });
  const planLine = kind === 'plan' ? text.front.find((l) => /medi-?cal|medicare|\b(hmo|ppo|epo|pos)\b/i.test(l) && l.length <= 60 && !/\d{4}/.test(l)) : undefined;
  if (planLine) { const line = front[text.front.indexOf(planLine)]!; put('plan_name', planLine.replace(/^[^A-Za-z]+/, ''), line.words, 'front'); if (found.has('plan_name')) suggestions.push(found.get('plan_name')!); }
  return { kind, name, date_of_birth: born, suggestions, text };
}
