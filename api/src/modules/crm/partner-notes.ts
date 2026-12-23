// A partner's record is no place for a member's details: people who work with partners may not see members at all.
// What is written there is read before it is saved. A text that seems to hold member details is refused, or waits for the privacy officer.
import { query } from '../../db/client.js';

const CIN = /\b9\d{7}[A-Z]\d?\b/i; const MBI = /\b[1-9][AC-HJKMNP-RT-Y][AC-HJKMNP-RT-Y0-9]\d-?[AC-HJKMNP-RT-Y][AC-HJKMNP-RT-Y0-9]\d-?[AC-HJKMNP-RT-Y]{2}\d{2}\b/i;
const SSN = /\b\d{3}-\d{2}-\d{4}\b/; const DOB = /\b(?:dob|d\.o\.b\.?|date of birth|born(?: on)?|birth ?date)\b\W{0,4}\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}/i;

/** The kinds of member details a text seems to hold, by their name only. The values are never repeated. */
export async function memberDetailsIn(agencyId: string, ...texts: Array<string | null | undefined>): Promise<string[]> {
  const text = texts.filter(Boolean).join('\n').trim(); if (!text) return [];
  const found = [[CIN, 'a Medi-Cal ID'], [MBI, 'a Medicare number'], [SSN, 'a Social Security number'], [DOB, 'a date of birth']].filter(([pattern]) => (pattern as RegExp).test(text)).map(([, name]) => name as string);
  // Someone who is a member here, named with first and last name. A short last name alone says nothing.
  const words = [...new Set(text.toLowerCase().match(/[\p{L}][\p{L}'’-]+/gu) ?? [])].slice(0, 2000);
  if (words.length > 1) {
    const [named] = await query(`select 1 from o_member where agency_id = $1 and deleted_at is null and (lower(last_name) = any($2) or last_name ~ '[^[:alpha:]]')
      and ($3 like '%' || lower(first_name) || ' ' || lower(last_name) || '%' or $3 like '%' || lower(last_name) || ', ' || lower(first_name) || '%') limit 1`, [agencyId, words, text.toLowerCase().replace(/\s+/g, ' ')]);
    if (named) found.push('the name of a member');
  }
  return found;
}
