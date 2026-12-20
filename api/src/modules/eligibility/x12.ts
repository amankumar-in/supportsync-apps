// Reading and writing X12 text. An interchange declares its own separators in the ISA header
// (it is fixed width), so nothing here assumes "*", ":" or "~".

export interface Delimiters {
  element: string;
  component: string;
  segment: string;
  /** Repetition separator (ISA11 in version 5010). */
  repetition: string;
}

export const defaultDelimiters: Delimiters = { element: '*', component: ':', segment: '~', repetition: '^' };

export interface Segment {
  id: string;
  /** elements[0] is the segment name, elements[1] is the first data element, as the standard numbers them. */
  elements: string[];
  /** Position in the interchange, starting at 1. */
  index: number;
}

export class X12Error extends Error {}

/** Work out the separators from the ISA header, or guess sensibly when the text starts at ST. */
export function detectDelimiters(input: string): Delimiters {
  const text = input.replace(/^\uFEFF/, '').trimStart();
  if (text.startsWith('ISA') && text.length >= 106) {
    const element = text[3]!;
    let position = -1;
    for (let count = 0; count < 16; count += 1) {
      position = text.indexOf(element, position + 1);
      if (position < 0) throw new X12Error('The message header (ISA) is incomplete.');
    }
    const component = text[position + 1]!;
    let segment = text[position + 2] ?? '';
    // Some senders end each segment with a line break only.
    if (segment === '\r' || segment === '\n' || segment === '') segment = '\n';
    const isa = text.slice(0, position).split(element);
    const candidate = isa[11] ?? '';
    const repetition = candidate.length === 1 && !/[A-Za-z0-9 ]/.test(candidate) ? candidate : '^';
    return { element, component, segment, repetition };
  }
  const match = /^(?:ST|GS|TA1)(.)/.exec(text);
  if (!match) throw new X12Error('This does not look like an X12 message.');
  const element = match[1]!;
  const segment = text.includes('~') ? '~' : '\n';
  return { element, component: element === ':' ? '>' : ':', segment, repetition: '^' };
}

export interface X12Document { delimiters: Delimiters; segments: Segment[] }

export function parseX12(input: string): X12Document {
  if (typeof input !== 'string' || !input.trim()) throw new X12Error('The message is empty.');
  const text = input.replace(/^\uFEFF/, '').trimStart();
  const delimiters = detectDelimiters(text);
  const segments: Segment[] = [];
  for (const raw of text.split(delimiters.segment)) {
    const line = raw.replace(/[\r\n]+/g, '').trim();
    if (!line) continue;
    const elements = line.split(delimiters.element);
    // ISA values are padded to a fixed width; keep them as sent but trim everything else.
    const id = elements[0]!.trim();
    segments.push({ id, elements: id === 'ISA' ? elements : elements.map((e) => e.trim()), index: segments.length + 1 });
  }
  if (!segments.length) throw new X12Error('The message has no segments.');
  return { delimiters, segments };
}

export const el = (segment: Segment | undefined, position: number): string => segment?.elements[position]?.trim() ?? '';
export const parts = (segment: Segment | undefined, position: number, separator: string): string[] => {
  const value = el(segment, position);
  return value ? value.split(separator).map((v) => v.trim()) : [];
};

/** CCYYMMDD (or YYMMDD) to YYYY-MM-DD. Returns null when the value is not a real date. */
export function toIsoDate(value: string): string | null {
  const v = value.trim();
  const full = /^\d{8}$/.test(v) ? v : /^\d{6}$/.test(v) ? `20${v}` : null;
  if (!full) return null;
  const iso = `${full.slice(0, 4)}-${full.slice(4, 6)}-${full.slice(6, 8)}`;
  const date = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso ? null : iso;
}

/** D8 single date or RD8 range to { from, to }. */
export function parseDateRange(format: string, value: string): { from: string | null; to: string | null } {
  if (format === 'RD8') {
    const [from = '', to = ''] = value.split('-');
    return { from: toIsoDate(from), to: toIsoDate(to) };
  }
  const single = toIsoDate(value);
  return { from: single, to: single };
}

export const compactDate = (iso: string) => iso.slice(0, 10).replace(/-/g, '');

export const toNumber = (value: string): number | null => {
  if (!value.trim()) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

/**
 * Make a value safe to place in a segment: upper case, X12 basic and extended characters only,
 * and never a separator (which would break the message apart).
 */
export function clean(value: unknown, delimiters: Delimiters = defaultDelimiters, maxLength = 80): string {
  let text = String(value ?? '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9 !"&'()+,\-./;?=%@[\]_{}#$]/g, ' ');
  for (const d of [delimiters.element, delimiters.component, delimiters.segment, delimiters.repetition]) text = text.split(d).join(' ');
  return text.replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

/** Writes segments, dropping empty trailing elements as the standard requires. */
export class X12Writer {
  readonly segments: string[] = [];
  constructor(readonly delimiters: Delimiters = defaultDelimiters) {}

  add(id: string, ...elements: Array<string | number | null | undefined>): this {
    const values = elements.map((e) => (e === null || e === undefined ? '' : String(e)));
    while (values.length && values[values.length - 1] === '') values.pop();
    this.segments.push([id, ...values].join(this.delimiters.element));
    return this;
  }

  /** The ISA header keeps every element, padded to its fixed width. */
  addRaw(segment: string): this { this.segments.push(segment); return this; }

  get count(): number { return this.segments.length; }

  toString(lineBreaks = false): string {
    const end = this.delimiters.segment + (lineBreaks && this.delimiters.segment !== '\n' ? '\n' : '');
    return this.segments.map((s) => s + end).join('');
  }
}

export interface EnvelopeInput {
  senderQualifier?: string; senderId: string; receiverQualifier?: string; receiverId: string;
  /** Application codes for the functional group; default to the interchange IDs. */
  groupSender?: string; groupReceiver?: string;
  controlNumber: number; groupControlNumber?: number;
  usage: 'T' | 'P';
  at: Date;
  functionalId: string; version: string;
  ackRequested?: boolean;
}

const pad = (value: string, length: number) => value.slice(0, length).padEnd(length, ' ');
export const controlNumber9 = (n: number) => String(Math.abs(Math.trunc(n)) % 1_000_000_000).padStart(9, '0');

export function writeEnvelopeStart(writer: X12Writer, input: EnvelopeInput): void {
  const d = writer.delimiters;
  const stamp = input.at.toISOString();
  const date8 = stamp.slice(0, 10).replace(/-/g, '');
  const time4 = stamp.slice(11, 16).replace(':', '');
  writer.addRaw([
    'ISA', '00', pad('', 10), '00', pad('', 10),
    pad(input.senderQualifier ?? 'ZZ', 2), pad(clean(input.senderId, d, 15), 15),
    pad(input.receiverQualifier ?? 'ZZ', 2), pad(clean(input.receiverId, d, 15), 15),
    date8.slice(2), time4, d.repetition, '00501', controlNumber9(input.controlNumber), input.ackRequested ? '1' : '0', input.usage, d.component,
  ].join(d.element));
  writer.add('GS', input.functionalId, clean(input.groupSender ?? input.senderId, d, 15), clean(input.groupReceiver ?? input.receiverId, d, 15), date8, time4, String(input.groupControlNumber ?? input.controlNumber), 'X', input.version);
}

export function writeEnvelopeEnd(writer: X12Writer, input: Pick<EnvelopeInput, 'controlNumber' | 'groupControlNumber'>, transactionCount = 1): void {
  writer.add('GE', String(transactionCount), String(input.groupControlNumber ?? input.controlNumber));
  writer.add('IEA', '1', controlNumber9(input.controlNumber));
}

export interface EnvelopeInfo {
  senderQualifier: string; senderId: string; receiverQualifier: string; receiverId: string;
  date: string | null; time: string; controlNumber: string; usage: string; versionNumber: string;
  functionalId: string; groupControlNumber: string; version: string;
}

export function readEnvelope(segments: Segment[]): EnvelopeInfo {
  const isa = segments.find((s) => s.id === 'ISA');
  const gs = segments.find((s) => s.id === 'GS');
  return {
    senderQualifier: el(isa, 5), senderId: el(isa, 6), receiverQualifier: el(isa, 7), receiverId: el(isa, 8),
    date: toIsoDate(el(isa, 9)), time: el(isa, 10), controlNumber: el(isa, 13), usage: el(isa, 15), versionNumber: el(isa, 12),
    functionalId: el(gs, 1), groupControlNumber: el(gs, 6), version: el(gs, 8),
  };
}

/** Checks the counts and control numbers that tie an interchange together. Returns plain-language problems. */
export function checkStructure(segments: Segment[]): string[] {
  const issues: string[] = [];
  const isa = segments.find((s) => s.id === 'ISA');
  const iea = segments.find((s) => s.id === 'IEA');
  const gsList = segments.filter((s) => s.id === 'GS');
  const geList = segments.filter((s) => s.id === 'GE');
  if (isa && !iea) issues.push('The message has no closing segment (IEA).');
  if (isa && iea && el(isa, 13) !== el(iea, 2)) issues.push('The control number at the start and end of the message do not match.');
  if (iea && Number(el(iea, 1)) !== gsList.length) issues.push('The number of groups does not match the count in the trailer.');
  gsList.forEach((gs, i) => {
    const ge = geList[i];
    if (!ge) { issues.push('A group has no closing segment (GE).'); return; }
    if (el(gs, 6) !== el(ge, 2)) issues.push('The group control numbers do not match.');
    const sets = segments.filter((s) => s.id === 'ST' && s.index > gs.index && s.index < ge.index).length;
    if (Number(el(ge, 1)) !== sets) issues.push('The number of transactions does not match the count in the group trailer.');
  });
  let open: Segment | null = null;
  for (const segment of segments) {
    if (segment.id === 'ST') open = segment;
    if (segment.id === 'SE') {
      if (!open) { issues.push('A transaction trailer (SE) has no header.'); continue; }
      const counted = segment.index - open.index + 1;
      if (Number(el(segment, 1)) !== counted) issues.push(`The transaction says it has ${el(segment, 1)} segments but ${counted} were received.`);
      if (el(segment, 2) !== el(open, 2)) issues.push('The transaction control numbers do not match.');
      open = null;
    }
  }
  if (open) issues.push('A transaction has no trailer (SE).');
  return issues;
}
