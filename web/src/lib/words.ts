/** A noun with its article: an("incoming referral") is "an incoming referral", an("unit") is "a unit", an("ECM case") is "an ECM case". */
export const an = (noun: string): string => `${(/^[A-Z]{2,}\b/.test(noun) ? /^[AEFHILMNORSX]/ : /^(?!uni|use|usu|eu|one\b)[aeiou]/i).test(noun) ? 'an' : 'a'} ${noun}`;

/** A sentence that names a person, for a place that already names them (their own row, their own page): "Ask the plan whether it told Ana Ruiz" reads "… told them". */
export function withoutName(text: string, name: string | null | undefined): string {
  const words = String(name ?? '').split(/[\s,]+/).filter((w) => w.length > 1); if (words.length < 2) return text;
  const safe = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); const said = [words.join(' '), [...words].reverse().join(' ')].map((n) => n.split(' ').map(safe).join('\\s+')).join('|');
  const out = text.replace(new RegExp(`\\b(has|is|was|does)\\s+(?:${said})(?![\\p{L}\\p{N}])`, 'giu'), (_, verb: string) => `${{ has: 'have', is: 'are', was: 'were', does: 'do' }[verb.toLowerCase()]} they`)
    .replace(new RegExp(`(?<![\\p{L}\\p{N}])(?:${said})[’']s(?![\\p{L}\\p{N}])`, 'giu'), 'their').replace(new RegExp(`(?<![\\p{L}\\p{N}])(?:${said})(?![\\p{L}\\p{N}])`, 'giu'), 'them');
  return out.charAt(0).toUpperCase() + out.slice(1);
}
