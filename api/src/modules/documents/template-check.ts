// What stops a letter from being put in use: a merge field that does not exist ({{member.nothing}} prints a hole) and a blank that
// nobody filled in ("[phone]"). Precedent: the template check of Clio and DocuSign, which name an unknown field before a template is published.
// Consent forms keep their own blanks, asked one by one (consents/blanks.ts), and a PDF form is checked by its mapping.
import { fieldError } from '../../lib/errors.js';
import { resolveObject } from '../../platform/engine.js';
import { getObject } from '../../platform/registry.js';
import { parseTemplate, tokenize, type Node } from './template.js';

export interface TemplateFaults { /** Merge fields that do not exist, as they stand in the text. */ unknown: string[]; /** Blanks in square brackets, with their brackets. */ blanks: string[] }

const AGENCY = ['name', 'legal_name', 'phone', 'address', 'street', 'unit', 'city', 'state', 'zip', 'mailing_address', 'fax', 'website', 'npi', 'email'];
const STAFF = ['name', 'title', 'credentials', 'email', 'phone'];
/** The lists a letter can go through, and the record type of their lines. */
const LISTS: Record<string, string> = { 'member.contacts': 'member_contact', 'member.coverages': 'coverage', 'member.problems': 'diagnosis', 'member.medications': 'medication', 'member.allergies': 'allergy', 'member.goals': 'care_plan_goal', 'member.results': 'lab_result', 'episode.authorizations': 'authorization' };
const MEMBER_OWN = ['full_name', 'address', 'problem_list', 'medication_list', 'allergy_list', 'goal_list', 'result_list'];
/** What every record carries beside its fields. */
const EVERY = ['id', 'name', 'display_name', 'number', 'created_at', 'updated_at', 'length'];

async function keysOf(agencyId: string, object: string): Promise<Set<string> | null> {
  if (!getObject(object)) return null; const o = await resolveObject(agencyId, object);
  return new Set([...EVERY, ...o.fields.flatMap((f) => [f.key, f.key.replace(/_id$/, '')])]);
}

/** Whether a path names something a letter can print. Only the part that names the field is checked: what follows a linked record is left to the record. */
async function known(agencyId: string, path: string, inList: string | null): Promise<boolean> {
  if (path.startsWith('@') || path === 'this' || path.startsWith('this.') || path === 'today') return true; if (path in LISTS) return true;
  const [first, second, third] = path.split('.') as [string, string | undefined, string | undefined];
  if (inList && (await keysOf(agencyId, inList))?.has(first)) return true;
  if (first === 'agency') return !second || AGENCY.includes(second); if (first === 'staff') return !second || STAFF.includes(second);
  if (first === 'member' && second === 'coverage') return !third || Boolean((await keysOf(agencyId, 'coverage'))?.has(third));
  if (first === 'member' && second && MEMBER_OWN.includes(second)) return true;
  const keys = await keysOf(agencyId, first); return keys ? !second || keys.has(second) : false;
}

/** The unknown fields and open blanks of a letter's text. A text that cannot be read at all is refused where it is saved. */
export async function templateFaults(agencyId: string, body: string): Promise<TemplateFaults> {
  const unknown = new Set<string>();
  const check = async (path: string, inList: string | null) => { if (!(await known(agencyId, path, inList))) unknown.add(`{{${path}}}`); };
  const walk = async (list: Node[], inList: string | null): Promise<void> => {
    for (const node of list) {
      if (node.type === 'value') await check(node.path, inList);
      else if (node.type === 'if') { for (const token of tokenize(node.condition)) if (token.kind === 'path' && !['true', 'false'].includes(token.value)) await check(token.value, inList); await walk(node.then, inList); await walk(node.otherwise, inList); }
      else if (node.type === 'each') { await check(node.path, inList); await walk(node.body, LISTS[node.path] ?? inList); }
      else if (node.type === 'table') { await check(node.path, inList); for (const c of node.columns) await check(c.value.path, LISTS[node.path] ?? inList); }
    }
  };
  await walk(parseTemplate(body), null);
  // A blank is words in square brackets: not a link ("[words](address)") and not a box to tick ("[ ]", "[x]").
  const blanks = new Set([...body.replace(/\{\{[^}]*\}\}/g, '').matchAll(/\[([^\]\n]+)\](?!\()/g)].filter((m) => !/^\s*x?\s*$/i.test(m[1]!)).map((m) => m[0]));
  return { unknown: [...unknown], blanks: [...blanks] };
}

/** Which templates are checked: a letter, and a paper to sign that is no consent form. */
export const isChecked = (t: { kind?: unknown; consent_type?: unknown }): boolean => { const kind = String(t.kind ?? 'letter'); return kind === 'letter' || (kind === 'signable' && !t.consent_type); };

/** One sentence that names what is wrong, or nothing. */
export function faultSentence(f: TemplateFaults): string | null {
  const said = (list: string[]) => `${list.slice(0, 5).join(', ')}${list.length > 5 ? ` and ${list.length - 5} more` : ''}`;
  const parts = [f.unknown.length ? `${said(f.unknown)} ${f.unknown.length === 1 ? 'is no field' : 'are no fields'} that can be filled in` : '', f.blanks.length ? `${said(f.blanks)} ${f.blanks.length === 1 ? 'is' : 'are'} still open` : ''].filter(Boolean);
  return parts.length ? `${parts.join(', and ')}.` : null;
}

/** Stops a template with an unknown field or an open blank from being put in use or approved. */
export async function refuseFaults(agencyId: string, t: { kind?: unknown; consent_type?: unknown; body?: unknown }, step = 'be put in use'): Promise<void> {
  const body = String(t.body ?? ''); if (!isChecked(t) || !body.trim()) return;
  const said = faultSentence(await templateFaults(agencyId, body)); if (said) throw fieldError('body', `This template cannot ${step} yet: ${said}`);
}
