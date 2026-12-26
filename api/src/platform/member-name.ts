// How a member is named, in one place. Beside a task, an appointment or a conversation: the name they go by, then the family name ("Marcus Bell"). In a list whose rows are people sorted by name: family name first ("Bell, Marcus").
// The legal first name stays on claims, plan files, signed papers and in the head of the member's own record, which read the fields themselves. Precedent: the name used and the legal name in Epic.
interface Named { first_name?: string | null; preferred_name?: string | null; last_name?: string | null }
const said = (v: string | null | undefined) => v?.trim() || null;
export const calledName = (m: Named): string => [said(m.preferred_name) ?? said(m.first_name), said(m.last_name)].filter(Boolean).join(' ');
export const listedName = (m: Named): string => [said(m.last_name), said(m.preferred_name) ?? said(m.first_name)].filter(Boolean).join(', ');

/** The same in SQL, for the alias of `o_member`. */
export const goesBySql = (m: string): string => `coalesce(nullif(btrim(${m}.preferred_name), ''), nullif(btrim(${m}.first_name), ''))`;
export const calledNameSql = (m: string): string => `nullif(concat_ws(' ', ${goesBySql(m)}, nullif(btrim(${m}.last_name), '')), '')`;
export const listedNameSql = (m: string): string => `nullif(concat_ws(', ', nullif(btrim(${m}.last_name), ''), ${goesBySql(m)}), '')`;
/** Both forms, ready for a screen: `member_name` and `member_listed`. */
export const memberNamesSql = (m: string): string => `${calledNameSql(m)} as member_name, ${listedNameSql(m)} as member_listed`;

/** Record types whose rows stand beside a member on the daily screens: their link to the member reads "Marcus Bell", and `_listed` holds "Bell, Marcus".. */
export const NAMES_MEMBER = new Set(['task', 'calendar_event', 'conversation', 'referral', 'waitlist_entry', 'appointment_request', 'recall', 'form_response', 'transition_event', 'pregnancy', 'county_authorization']);
