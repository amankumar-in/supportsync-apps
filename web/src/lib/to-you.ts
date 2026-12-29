// A care plan is written by staff about the member. On the member's own copy and on their website it speaks to them: “the member” and their first name become “you”.
const PLURAL: Record<string, string> = { is: 'are', has: 'have', was: 'were', does: 'do', goes: 'go' };
/** The verb after “you”: “says” becomes “say”. */
const forYou = (v: string) => PLURAL[v] ?? (/[^aeiou]ies$/.test(v) ? v.replace(/ies$/, 'y') : /(?:ch|sh|ss|x|zz|o)es$/.test(v) ? v.slice(0, -2) : /[^su']s$/.test(v) ? v.slice(0, -1) : v);
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function toYou(text: string | null | undefined, name?: string | null): string {
  if (!text) return '';
  const them = name?.trim() ? `(?:[Tt]he [Mm]ember|${escape(name.trim())})` : '[Tt]he [Mm]ember';
  return text
    .replace(new RegExp(`\\b${them}[’']s\\b`, 'g'), 'your')
    // Only a verb that follows its subject directly changes its form: not after “to”, “with” and the like, where nothing like a verb follows.
    .replace(new RegExp(`(^|[.!?;:,]\\s+|\\b(?:that|when|if|and|so|until)\\s+)${them}\\s+(is|has|was|does|goes|[a-z]+s)\\b`, 'g'), (_m, before: string, verb: string) => `${before}you ${forYou(verb)}`)
    .replace(new RegExp(`\\b${them}(?![\\p{L}-])`, 'gu'), 'you')
    .replace(/\byou and their\b/g, 'you and your').replace(/\byour own\b|\btheir own\b/g, 'your own').replace(/\byou chooses\b/g, 'you choose')
    .replace(/(^|[.!?]\s+)you(r?)\b/g, (_m, before: string, r: string) => `${before}You${r}`);
}
/** The first name out of a member’s name as a record shows it, “Kenji Sato” or “Sato, Kenji”. */
export const firstName = (label: unknown): string => String(label ?? '').replace(/^[^,]*,\s*/, '').split(' ')[0]!;
