// Reading and writing X12 EDI text. A file is segments ("NM1*85*2*NAME~"), each made of elements
// separated by "*"; some elements are composites with parts separated by ":". The envelope is
// ISA/IEA (interchange) > GS/GE (group) > ST/SE (transaction set).
export const defaultDelimiters = { element: '*', component: ':', segment: '~', repetition: '^' };
export class X12Error extends Error {
}
/** Finds the separators from the fixed-width ISA header (element separator is the 4th character, and so on). */
export function detectDelimiters(text) {
    const t = text.replace(/^\uFEFF/, '').trimStart();
    if (!t.startsWith('ISA') || t.length < 106)
        return defaultDelimiters;
    const element = t[3];
    const parts = t.split(element);
    // ISA has 16 elements; the 16th is one character (component separator) followed by the segment terminator.
    if (parts.length < 17)
        return defaultDelimiters;
    const isa16 = parts[16];
    const component = isa16[0] ?? ':';
    let segment = isa16[1] ?? '~';
    if (segment === '\r' || segment === '\n')
        segment = '\n';
    const isa11 = parts[11] ?? '^';
    const repetition = isa11.length === 1 && !/[A-Za-z0-9 ]/.test(isa11) ? isa11 : '^';
    return { element, component, segment, repetition };
}
export function parseX12(text) {
    const clean = text.replace(/^\uFEFF/, '').trim();
    if (!clean)
        throw new X12Error('The file is empty.');
    const delimiters = detectDelimiters(clean);
    const raw = clean.split(delimiters.segment).map((s) => s.replace(/[\r\n]+/g, '').trim()).filter(Boolean);
    const segments = [];
    const sets = [];
    const gs = [];
    let isa = null;
    let current = null;
    let version = '';
    for (const [i, line] of raw.entries()) {
        const el = line.split(delimiters.element);
        const seg = { id: el[0].toUpperCase(), el, index: i + 1, position: 0 };
        segments.push(seg);
        if (seg.id === 'ISA')
            isa = seg;
        else if (seg.id === 'GS') {
            gs.push(seg);
            version = el[8] ?? '';
        }
        else if (seg.id === 'ST') {
            current = { id: el[1] ?? '', control: el[2] ?? '', version: el[3] || version, segments: [] };
            sets.push(current);
        }
        if (current) {
            seg.position = current.segments.length + 1;
            current.segments.push(seg);
        }
        if (seg.id === 'SE')
            current = null;
    }
    if (!sets.length)
        throw new X12Error('This does not look like an X12 file: no transaction (ST segment) was found.');
    return { delimiters, isa, gs, sets, segments };
}
export const comp = (value, d) => (value ?? '').split(d.component);
export const num = (value) => { const n = Number(value); return value !== undefined && value !== '' && Number.isFinite(n) ? n : 0; };
/** CCYYMMDD (or YYMMDD) to YYYY-MM-DD. */
export const dateOf = (value) => {
    if (!value)
        return null;
    const v = value.length === 6 ? `20${value}` : value.slice(0, 8);
    return /^\d{8}$/.test(v) ? `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}` : null;
};
// ---------- Writing ----------
/** Makes a value safe for an element: upper case, basic characters only, never a separator. */
export function clean(value, max = 80) {
    if (value === null || value === undefined)
        return '';
    return String(value)
        .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
        .toUpperCase()
        .replace(/[~*:^|<>\\\r\n\t]/g, ' ')
        .replace(/[^\x20-\x7E]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max)
        .trim();
}
export const digits = (value) => String(value ?? '').replace(/\D/g, '');
export const ymd = (date) => date.slice(0, 10).replace(/-/g, '');
/** Amounts and quantities: no thousands separators, no trailing zeros, at most two decimals. */
export const amount = (value) => {
    const text = (Math.round((value + Number.EPSILON) * 100) / 100).toFixed(2).replace(/\.?0+$/, '');
    return text === '-0' || text === '' ? '0' : text;
};
/** Joins elements into a segment, dropping empty elements at the end. */
export function seg(id, ...elements) {
    const parts = elements.map((e) => (e === null || e === undefined ? '' : String(e)));
    while (parts.length && parts[parts.length - 1] === '')
        parts.pop();
    return [id, ...parts].join('*');
}
/** Joins parts into a composite, dropping empty parts at the end. */
export function composite(...parts) {
    const list = parts.map((p) => p ?? '');
    while (list.length && list[list.length - 1] === '')
        list.pop();
    return list.join(':');
}
export const pad = (value, length) => value.slice(0, length).padEnd(length, ' ');
export const controlNumber = (value, length = 9) => String(value % 10 ** length).padStart(length, '0');
