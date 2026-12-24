/** A noun with its article: an("incoming referral") is "an incoming referral", an("unit") is "a unit", an("ECM case") is "an ECM case". */
export const an = (noun: string): string => `${(/^[A-Z]{2,}\b/.test(noun) ? /^[AEFHILMNORSX]/ : /^(?!uni|use|usu|eu|one\b)[aeiou]/i).test(noun) ? 'an' : 'a'} ${noun}`;
