// What the wording of a message template may hold: merge fields without health details, a length that fits a text for everybody, and offers of something of value, which a person must check first.
// Pure apart from the list of record types, so that templates, automation rules and workflows are all judged by the same few functions.
import { getObject } from '../../platform/registry.js';
import { count } from '../../lib/words.js';
import { composeOutside, mergeFieldsIn, renderTemplate, smsSegments, type MergeData, type Purpose } from './rules.js';

/** The fields that every template may use, by group. */
const PLAIN: Record<string, string[]> = {
  person: ['first_name', 'last_name', 'preferred_name', 'name'], contact: ['first_name', 'last_name', 'preferred_name', 'name'], agency: ['name', 'phone'], me: ['name', 'first_name', 'title'],
  link: ['secure', 'appointment', 'video'], date: ['today'], appointment: ['date', 'time', 'staff', 'location'],
};
/** What a message may name of a member or lead. Needs, coverage, housing, risk and the like are left out by not being here. */
const OF_PERSON = ['first_name', 'last_name', 'preferred_name', 'name', 'city', 'county', 'zip', 'site_id', 'care_manager_id', 'backup_care_manager_id', 'owner_id', 'spoken_language', 'written_language', 'language', 'company', 'job_title', 'source', 'campaign_id'];
const PLAIN_TYPES = ['date', 'datetime', 'user', 'autonumber'];

/** Merge fields that hold, or may hold, health information, by name. `subject`: the record type a rule works on, for {{record.…}}. */
export function healthFieldsIn(texts: Array<string | null | undefined>, subject?: string | null): string[] {
  const out = new Set<string>();
  for (const path of mergeFieldsIn(texts.filter(Boolean).join('\n'))) {
    const [group, key] = path.split('.') as [string, string];
    if (PLAIN[group]?.includes(key)) continue;
    const own = group === 'record' || group === 'subject'; const names = own ? (subject ? [subject] : ['member', 'lead']) : group === 'member' || group === 'lead' || getObject(group) ? [group] : [];
    for (const name of names) {
      // A name that is no field of ours has no value to give: the message is then refused as incomplete. The agency's own fields of a member are never filled in (workflow/messages.ts).
      const def = getObject(name); const field = def?.fields.find((f) => f.key === key); if (!field) continue; const person = name === 'member' || name === 'lead' || name === 'member_contact';
      // Without a known record type only a field that is certainly one of a person's own details is refused here; the rule that uses the template is checked again with its record type.
      if (own && !subject && (OF_PERSON.includes(key) || PLAIN_TYPES.includes(field.type) && !field.sensitive)) continue;
      const aboutMember = isAboutMember(name);
      const fine = person ? OF_PERSON.includes(key) : aboutMember ? !field.sensitive && PLAIN_TYPES.includes(field.type) : !field.sensitive;
      if (!fine) out.add(field.label);
    }
  }
  return [...out];
}
export const healthFieldProblem = (texts: Array<string | null | undefined>, subject?: string | null): string | null => {
  const found = healthFieldsIn(texts, subject); return found.length ? `A message cannot include ${found.map((f) => `“${f}”`).join(' or ')}: it can hold health information. Take ${found.length === 1 ? 'that field' : 'those fields'} out.` : null;
};

/** Whether a type of record is about a member: what an agency added to it may hold health information. */
export const isAboutMember = (object: string): boolean => { const def = getObject(object); return ['member', 'lead', 'member_contact'].includes(object) || def?.phi === true || Boolean(def?.fields.some((f) => f.key === 'member_id')); };

/** Merge fields that tell a day or a time of the record a rule works on. */
export const datesIn = (texts: string[], subject: string): string[] => mergeFieldsIn(texts.join('\n')).filter((path) => {
  const [group, key] = path.split('.') as [string, string]; if (group === 'appointment') return true; if (PLAIN[group]) return false;
  return ['date', 'datetime'].includes(getObject(group === 'record' || group === 'subject' ? subject : group)?.fields.find((f) => f.key === key)?.type ?? '');
});

/** Words that offer something of value. Federal rules limit gifts and rewards to Medi-Cal members and to people who may become one, so a person decides; the product never does. */
const OFFERS = /\b(?:gift ?cards?|free gifts?|gifts?|prizes?|raffles?|giveaways?|sweepstakes|rewards?|incentives?|bonus(?:es)?|cash|vouchers?|coupons?|win an?|discounts?|\$ ?\d+(?:\.\d\d)? (?:off|card|gift|credit)|tarjetas? de regalo|regalos?|premios?|rifas?|sorteos?|recompensas?|incentivos?|bonos?|efectivo|cup(?:ón|ones)|vales?|descuentos?)(?![\p{L}\p{N}])/giu;
export const offersIn = (text: string): string[] => [...new Set([...text.matchAll(OFFERS)].map((m) => m[0].toLowerCase()))];

/** The most letters a value takes, for the longest text anybody could get. */
const LONGEST: Record<string, number> = { first_name: 20, preferred_name: 20, last_name: 25, name: 45, staff: 45, title: 40, location: 60, date: 12, time: 8, today: 12, phone: 14, city: 25 };
/** The longest a text from this template can get, with the agency's name, its real links and the way to opt out. */
export function longestText(body: string, purpose: Purpose, agency: { name: string; phone: string | null; link: string | null }, lang: 'en' | 'es'): { length: number; segments: number; wide: boolean } {
  const data: Record<string, Record<string, unknown>> = {};
  for (const path of mergeFieldsIn(body)) { const [g, k] = path.split('.') as [string, string]; (data[g] ??= {})[k] = g === 'agency' ? (k === 'name' ? agency.name : agency.phone ?? 'x'.repeat(14)) : g === 'link' ? (k === 'secure' && agency.link ? agency.link : 'x'.repeat(64)) : 'x'.repeat(LONGEST[k] ?? 40); }
  const out = composeOutside('sms', purpose, renderTemplate(body, data as MergeData).text, { agencyName: agency.name, link: agency.link, lang }); const s = smsSegments(out.body); return { length: out.body.length, segments: s.segments, wide: s.encoding === 'wide' };
}
export const lengthProblem = (longest: number, limit: number | null): string | null => (limit !== null && longest > limit ? `With long names this text can reach ${count(longest, 'character')}. Your agency’s limit is ${limit}. Shorten it.` : null);
