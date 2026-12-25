// What a file's columns seem to hold: the field each one matches, how its dates are written, and which list value a
// word stands for. Pure functions. Nothing here is decided for the person: a doubtful date or word comes back as a question.
// Precedents: Airtable CSV import (field types and values), Flatfile (column matching), Salesforce Data Import Wizard.
import type { FieldDef, PicklistOption } from '../../platform/types.js';

export type DateOrder = 'mdy' | 'dmy' | 'ymd';
export const DATE_ORDERS: Record<DateOrder, string> = { mdy: 'MM/DD/YYYY', dmy: 'DD/MM/YYYY', ymd: 'YYYY-MM-DD' };
export const norm = (s: string) => s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]/g, '');

// ---------- Columns ----------

/** Other names people use for the same column, by field key. Only words, never one agency's data. */
const ALSO: Record<string, string[]> = {
  first_name: ['first', 'fname', 'given name', 'member first name', 'client first name', 'patient first name'], last_name: ['last', 'lname', 'surname', 'family name', 'member last name', 'client last name', 'patient last name'],
  middle_name: ['middle', 'middle initial', 'mi'], date_of_birth: ['dob', 'birth date', 'birthdate', 'birthday', 'birth day'], person_dob: ['dob', 'birth date', 'date of birth'], phone: ['phone number', 'telephone', 'home phone', 'primary phone', 'main phone'],
  phone_alt: ['other phone', 'secondary phone', 'alternate phone', 'phone 2'], mobile: ['cell', 'cell phone', 'mobile phone', 'mobile number'], email: ['email address', 'e-mail', 'mail'], cin: ['medi-cal id', 'medi cal id', 'medicaid id', 'client index number', 'medi-cal number', 'cin number'],
  mbi: ['medicare id', 'medicare number', 'medicare beneficiary identifier'], ssn: ['social security number', 'social security', 'ss#'], street: ['address', 'street address', 'address 1', 'address line 1', 'home address'], unit: ['address 2', 'address line 2', 'apt', 'apartment', 'suite'],
  zip: ['zip', 'zip code', 'postal code', 'zipcode'], state: ['st', 'state code'], spoken_language: ['language', 'preferred language', 'primary language', 'spoken language'], sex_at_birth: ['sex', 'gender', 'birth sex'], owner_id: ['owner', 'assigned to', 'record owner'],
  care_manager_id: ['care manager', 'lead care manager', 'case manager', 'assigned staff'], payer_id: ['payer', 'health plan', 'plan', 'insurance', 'insurance company'], member_id: ['member', 'client', 'patient', 'member id', 'client id', 'patient id', 'member name', 'client name', 'patient name', 'member number'],
  organization_id: ['organization', 'company', 'account', 'agency', 'employer'], effective_date: ['start', 'effective', 'from'], end_date: ['end', 'termination date', 'to', 'expires'], start_date: ['start', 'from'], subject: ['task', 'task name', 'title'], due_date: ['due', 'due on'],
  staff_id: ['staff', 'provider', 'clinician', 'practitioner', 'therapist'], start_at: ['start', 'appointment date', 'appointment time', 'date', 'date and time'], service_date: ['date of service', 'dos'], service_code: ['cpt', 'hcpcs', 'procedure code', 'code'],
};

export interface FieldGuess { field: string | null; sure: boolean }
/** The field a column heading names. Exact names first, then other common words; two columns never get the same field. */
export function guessFields(headers: string[], fields: Array<Pick<FieldDef, 'key' | 'label'>>, remembered: Record<string, string> = {}): FieldGuess[] {
  const taken = new Set<string>(); const out: FieldGuess[] = headers.map(() => ({ field: null, sure: false }));
  const pass = (find: (h: string) => string | undefined, sure: boolean) => headers.forEach((header, i) => {
    if (out[i]!.field || !header.trim()) return; const key = find(norm(header));
    if (key && !taken.has(key)) { out[i] = { field: key, sure }; taken.add(key); }
  });
  const has = new Set(fields.map((f) => f.key));
  pass((h) => { const key = remembered[h]; return key && has.has(key) ? key : undefined; }, true);
  pass((h) => fields.find((f) => norm(f.label) === h || norm(f.key) === h)?.key, true);
  pass((h) => fields.find((f) => (ALSO[f.key] ?? []).some((w) => norm(w) === h))?.key, true);
  // A record type with one phone field takes a mobile number there.
  pass((h) => (/^(cell|mobile)(phone|number)?$/.test(h) && !has.has('mobile') && has.has('phone') ? 'phone' : undefined), true);
  pass((h) => (h.length < 4 ? undefined : fields.find((f) => norm(f.label).length >= 4 && (h.endsWith(norm(f.label)) || h.startsWith(norm(f.label))))?.key), false);
  return out;
}

// ---------- Dates ----------

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const NUMERIC = /^(\d{1,4})[/.\-](\d{1,2})[/.\-](\d{1,4})(?=$|[ T,])/;
const pad = (n: number) => String(n).padStart(2, '0');

export interface DateFinding { order: DateOrder | null; /** Both readings fit every value, so a person says which one is right. */ ambiguous: boolean; /** The column holds dates written both ways. */ mixed: boolean; example: string | null }
export function dateOrderOf(values: string[]): DateFinding {
  let first = false; let second = false; let year = false; let numeric = 0; let example: string | null = null;
  for (const v of values) {
    const m = NUMERIC.exec(v.trim()); if (!m) continue;
    if (m[1]!.length === 4) { year = true; continue; }
    numeric++; const a = Number(m[1]); const b = Number(m[2]);
    // Only a date that could be one says which way the column is written: a mistyped one (13/45/1980) is left to its row.
    if (a > 12 && a <= 31 && b >= 1 && b <= 12) first = true; if (b > 12 && b <= 31 && a >= 1 && a <= 12) second = true;
    if (a <= 12 && b <= 12 && a !== b) example ??= v.trim();
  }
  if (!numeric) return { order: year ? 'ymd' : null, ambiguous: false, mixed: false, example: null };
  if (first && second) return { order: null, ambiguous: false, mixed: true, example };
  if (first) return { order: 'dmy', ambiguous: false, mixed: false, example };
  if (second) return { order: 'mdy', ambiguous: false, mixed: false, example };
  return { order: null, ambiguous: example !== null, mixed: false, example };
}

/** YYYY-MM-DD, or null when the text is not a date in this order. A two-digit year is the latest one that is not after `latestYear`. */
export function toIsoDay(value: string, order: DateOrder | null, latestYear: number): string | null {
  const text = value.trim(); let y = 0; let m = 0; let d = 0;
  const n = NUMERIC.exec(text);
  if (n) {
    if (n[1]!.length === 4) [y, m, d] = [Number(n[1]), Number(n[2]), Number(n[3])];
    else if (n[1]!.length > 2) return null;
    else { const [a, b] = [Number(n[1]), Number(n[2])]; [m, d] = order === 'dmy' ? [b, a] : [a, b]; y = Number(n[3]); if (n[3]!.length <= 2) { y += Math.floor(latestYear / 100) * 100; if (y > latestYear) y -= 100; } else if (n[3]!.length !== 4) return null; }
  } else if (/^\d{8}(?=$|[ T])/.test(text)) [y, m, d] = [Number(text.slice(0, 4)), Number(text.slice(4, 6)), Number(text.slice(6, 8))];
  else {
    const w = /^(?:[a-z]+,\s*)?([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/i.exec(text) ?? null; const r = /^(\d{1,2})(?:st|nd|rd|th)?[\s-]+([a-z]{3,9})\.?,?[\s-]+(\d{4})/i.exec(text);
    const month = MONTHS.indexOf((w?.[1] ?? r?.[2] ?? '').slice(0, 3).toLowerCase()); if (month < 0) return null;
    [y, m, d] = [Number(w?.[3] ?? r?.[3]), month + 1, Number(w?.[2] ?? r?.[1])];
  }
  if (m < 1 || m > 12 || d < 1 || d > new Date(Date.UTC(y, m, 0)).getUTCDate() || y < 1880 || y > 2200) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** Hours and minutes from "2:30 PM", "14:30" or "1430"; null when it is not a time. */
export function toClock(value: string): { h: number; mi: number } | null {
  const m = /^(\d{1,2})(?::(\d{2}))?(?::\d{2}(?:\.\d+)?)?\s*([ap])\.?m?\.?$/i.exec(value.trim()) ?? /^(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(value.trim()) ?? /^(\d{2})(\d{2})$/.exec(value.trim());
  if (!m) return null; let h = Number(m[1]); const mi = Number(m[2] ?? 0); const half = m[3]?.toLowerCase();
  if (half) { if (h < 1 || h > 12) return null; h = (h % 12) + (half === 'p' ? 12 : 0); }
  return h > 23 || mi > 59 ? null : { h, mi };
}
/** Splits "03/04/2026 2:30 PM" into its day and its time. */
export function splitMoment(value: string): { day: string; time: string | null } {
  const m = /^(.*?\d{4}|\d{1,4}[/.\-]\d{1,2}[/.\-]\d{1,4})[ T,]+(\d{1,2}(?::\d{2}){0,2}(?:\.\d+)?\s*(?:[ap]\.?m\.?)?)(?:Z)?$/i.exec(value.trim());
  return m ? { day: m[1]!.trim(), time: m[2]!.trim() } : { day: value.trim(), time: null };
}

// ---------- List values ----------

export interface ValueGuess { source: string; count: number; /** The list value it stands for, or null when nobody has said yet. */ target: string | null; /** A likely match that a person confirms. */ suggested: string | null }
export function guessValue(source: string, options: PicklistOption[]): { target: string | null; suggested: string | null } {
  const live = options.filter((o) => o.active !== false); const s = norm(source);
  const exact = live.find((o) => norm(o.value) === s || norm(o.label) === s); if (exact) return { target: exact.value, suggested: null };
  if (s.length < 2) return { target: null, suggested: null };
  const near = live.filter((o) => norm(o.label).startsWith(s) || norm(o.value).startsWith(s) || (norm(o.label).length >= 4 && s.startsWith(norm(o.label))));
  return { target: null, suggested: near.length === 1 ? near[0]!.value : null };
}

// ---------- A column at a glance ----------

export interface Profile { filled: number; distinct: number; type: 'empty' | 'date' | 'number' | 'email' | 'phone' | 'yes_no' | 'text'; samples: string[]; dates: DateFinding | null }
/** A column of sign-in details. It is never imported or shown, whatever it is matched to. */
export const isCredential = (heading: string) => /passw|\bpin\b|security (question|answer)|login|user ?name|portal (id|account)/i.test(heading);
export function profile(values: string[]): Profile {
  const filled = values.map((v) => v.trim()).filter(Boolean); const seen = new Set(filled); const all = (test: (v: string) => boolean) => filled.length > 0 && filled.filter(test).length >= filled.length * 0.9;
  const isDate = (v: string) => NUMERIC.test(v) || /^[a-z]{3,9}\.? \d{1,2},? \d{4}/i.test(v);
  const type: Profile['type'] = !filled.length ? 'empty' : all(isDate) ? 'date' : all((v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) ? 'email' : all((v) => /^\+?1?[\s.(-]*\d{3}[\s.)-]*\d{3}[\s.-]*\d{4}$/.test(v)) ? 'phone' : all((v) => /^(y|n|yes|no|true|false)$/i.test(v)) ? 'yes_no' : all((v) => /^-?\$?[\d,]+(\.\d+)?$/.test(v)) ? 'number' : 'text';
  return { filled: filled.length, distinct: seen.size, type, samples: [...seen].slice(0, 3), dates: type === 'date' ? dateOrderOf(filled) : null };
}

// ---------- Is it the same record? ----------

const PEOPLE = [['first_name', 'last_name', 'date_of_birth'], ['person_first_name', 'person_last_name', 'person_dob']] as const;
/** Whether a match is strong enough to offer "update" first. Families share emails and phones, and two people can share a name and
 *  a birth date. An ID number is enough unless the name or birth date clearly disagrees; an email only together with the name. */
export function sureMatch(reasons: string[], row: Record<string, unknown>, record: Record<string, unknown>): boolean {
  const named = reasons.some((r) => /name/i.test(r)); const id = reasons.some((r) => /^same /i.test(r) && !/name|email|phone/i.test(r)); const email = reasons.some((r) => /^same email/i.test(r));
  if (!id) return email && named;
  const text = (v: unknown) => norm(String(v ?? '')); const [first, , dob] = PEOPLE.find(([k]) => k in record) ?? [null, null, null];
  if (!first) { const [a, b] = [text(row.name), text(record.name)]; return named || !a || !b || a.startsWith(b) || b.startsWith(a); }
  if (row[dob] && record[dob] && String(row[dob]).slice(0, 10) !== String(record[dob]).slice(0, 10)) return false;
  // A last name can change with a marriage. Another first name is another person, unless it is a short form of the same one.
  const [a, b] = [text(row[first]), text(record[first])]; return !a || !b || a.slice(0, 3) === b.slice(0, 3) && (a.startsWith(b) || b.startsWith(a) || named);
}
