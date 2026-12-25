/**
 * The Medicare Beneficiary Identifier: 11 characters; positions 1, 4, 7, 10 and 11 are digits (the first is never 0);
 * positions 2, 5, 8 and 9 are letters; positions 3 and 6 are a letter or a digit; the letters S, L, O, I, B and Z are
 * never used. Source: CMS, "Understanding the Medicare Beneficiary Identifier (MBI) Format".
 */
const L = '[AC-HJKMNP-RT-Y]';
export const MBI = new RegExp(`^[1-9]${L}(${L}|\\d)\\d${L}(${L}|\\d)\\d${L}${L}\\d\\d$`);
export const cleanMbi = (value: unknown) => String(value ?? '').toUpperCase().replace(/[\s-]/g, '');
