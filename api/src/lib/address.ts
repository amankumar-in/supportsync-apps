// One reading of an address written on one line ("12 Elm St, Apt 4, Santa Maria, CA 93454"), for records that keep it that way (a referral, a plan's file).
export interface Address { street: string | null; unit: string | null; city: string | null; state: string | null; zip: string | null }

const STATES = new Set('AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA PR RI SC SD TN TX UT VT VA WA WV WI WY'.split(' '));
const TAIL = /^(.*?)[\s,]*\b(\d{5})(?:-?\d{4})?$/;
const STATE_END = /^(.*?)[\s]*\b([A-Za-z]{2})$/;

/** California ZIP codes run from 90001 to 96162 and belong to no other state, so there the state follows from the ZIP code. Any other state has to be written. */
export const stateOfZip = (zip: string | null | undefined): string => (/^9[0-6]\d{3}/.test(zip ?? '') && Number(zip!.slice(0, 5)) >= 90001 && Number(zip!.slice(0, 5)) <= 96162 ? 'CA' : '');
/** The parts that a started address still lacks, by name. An address nobody entered lacks nothing: some people have none. */
export const addressLacks = (a: Partial<Record<'street' | 'city' | 'state' | 'zip', unknown>>): string[] => {
  const lacks = ([['street', 'street'], ['city', 'city'], ['state', 'state'], ['zip', 'ZIP code']] as const).filter(([k]) => !a[k]).map(([, name]) => name); return lacks.length === 4 ? [] : lacks;
};

export function splitAddress(text: unknown): Address {
  let rest = String(text ?? '').replace(/\s+/g, ' ').trim().replace(/,+$/, '');
  let zip: string | null = null; let state: string | null = null;
  const z = TAIL.exec(rest);
  if (z) { zip = z[2]!; rest = z[1]!.replace(/[,\s]+$/, ''); }
  const named = /[\s,]+california$/i.exec(rest); if (named) rest = `${rest.slice(0, named.index)}, CA`;
  const s = STATE_END.exec(rest);
  if (s && STATES.has(s[2]!.toUpperCase()) && (zip || /,\s*[A-Za-z]{2}$/.test(rest))) { state = s[2]!.toUpperCase(); rest = s[1]!.replace(/[,\s]+$/, ''); }
  const parts = rest.split(',').map((x) => x.trim()).filter(Boolean);
  const startsAsStreet = (v: string) => /^(\d|p\.?\s?o\.? box)/i.test(v);
  const city = parts.length > 1 || (parts.length === 1 && !startsAsStreet(parts[0]!)) ? parts.pop()! : null;
  return { street: parts.shift() ?? null, unit: parts.join(', ') || null, city, state, zip };
}
