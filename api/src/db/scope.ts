// Whose rows the running code may reach. The database enforces it (db/isolation.ts); this file only says which agency, or which named way
// over all agencies, the current work is in. It follows the work through every await, timer and listener that the work starts.
import { AsyncLocalStorage } from 'node:async_hooks';

/** The only ways to read across agencies. A new one is a decision: name it here with its reason, and add it to test/platform/isolation.db.test.ts. */
export const WAYS = {
  'sign-in': 'Finding the person, their sessions and the agencies they work for, before an agency is chosen',
  public: 'Pages without a sign-in: a link, a form or a booking page finds its agency by its token or address',
  'connected-app': 'Apps and partner systems on /fhir, and systems with an API key on /api/v1, until the address or the key names the agency',
  'member-website': 'Finding the member website account of a signed-in person, before its agency is known',
  console: 'SupportSync Operators, after their Operator account was checked',
  sales: 'SupportSync’s own sales staff, in the company workspace: the requests and accounts of the agencies they sold, after the workspace and the record were checked',
  'own papers': 'An agency’s administrator and the papers of that agency’s own sale: which sale it is, and the note about it on our side, after the permission was checked (platform-console/sales/bridge.ts)',
  controls: 'Off switches, flags, packages, prices and failures of the server, which are kept for all agencies in one place',
  'audit-log': 'Writing an entry that belongs to no agency, or to another agency than the one at work',
  keys: 'The wrapped keys of all agencies: read when the server starts and every few minutes, made for a new agency, renewed each year (platform/keys.ts)',
  learning: 'The learning site: content that is the same for everybody, and a person’s own watching, asked for by that person’s ID, after the person was checked',
  jobs: 'Background work that looks for what is due in all agencies',
  'shared-data': 'Background work on what all agencies share, such as new editions of documents. It runs with the account of an agency’s work and names none, so the database shows it no row of any agency and lets it change nothing shared',
  'start-up': 'What the server repairs or adds once when it starts',
  script: 'A script that a person runs by hand (src/scripts)',
  test: 'The set-up of a test, never the request it sends',
} as const;
export type Way = keyof typeof WAYS;

export interface Scope { agency: string | null; way: Way | null; /** Changing tables, at start-up only. */ owner?: boolean; /** At start-up: whether a statement about the tables can be left out, because it ran before (platform/schema-made.ts). */ leaveOut?: (text: string) => Promise<boolean>; /** Of one request: it may still find out which agency it is for. */ request?: boolean;
  /** Which sensitive tags are open (db/tags.ts): `*`, or "<member or record>:<tag>,<tag>;…". Work of a request starts with none, also what it calls. */ tags?: string;
  /** A SupportSync Operator asks: the database refuses every row of a member (db/isolation.ts), or shows only the members that an agency approved for a support access. */ operator?: true | string[];
  /** Who the request is for, so that a notice can say who did it. */ user?: string;
  /** The role and the sign-in of that person, for the audit trail. */ as?: { role: string; session: string | null; /** What the clock of the device said when a change was sent. */ clock?: Date | null; /** The device of the sign-in, as the list of a person's devices names it. */ device?: string | null; /** The number of a support access, which every line of the audit trail then names. */ support?: string };
  /** Whether this request wrote a line in the audit trail (platform/audit.ts). One object for the whole request. */ trace?: { audited: boolean; /** A refusal is on file already, written by the module that refused. */ refused?: boolean; /** What the person said their signature means, when they sign in this request (modules/security/signing.ts). */ meaning?: string } }

/** The only ways in which work of a request reads tagged records that the person has not opened. What comes out must not tell the person that such a record exists,
 *  unless the reason says so. A new one is a decision: name it here with its reason. */
export const TAG_WAYS = {
  opening: 'Which tags a member has, to ask for a reason, and opening them for an approved person',
  arrival: 'A referral to a program with a tag arrives without anybody having opened anything, and an earlier one about the same person is found; who works it sees that there is one, never who or what for',
  tagging: 'Putting a tag on and taking it off, by the people who may',
  inherit: 'What is added to a tagged case, conversation or document gets its tags',
  'medication check': 'A new order is compared with everything on the chart; the answer is neutral (modules/meds/chart-check.ts)',
  billing: 'A tagged visit still becomes a charge and a claim; billing staff see what billing needs, with the code hidden (modules/billing/restricted.ts)',
  'plan and state figures': 'Files and counts that a health plan, the state or the federal government is owed cover every service, and name no kind of record',
  'follow-up': 'What the product does by itself after a save: deadlines, steps, tasks, copies',
  'case privacy': 'Whether a case is kept from a helper and out of a packet, or a reminder about it says only to call; the answer decides, and no screen names the kind',
  'records request': 'The right to a copy covers tagged records too. The request lists them without a word of theirs, and only an approved person who opened them can finish the packet',
  'ai check': 'Whether a session belongs to a tagged case, so that no AI hears or writes it; the answer is neutral (modules/visits/capture.ts)',
  messages: 'A reply, a STOP or a delivery report from outside reaches a tagged conversation too; whoever sent it learns nothing of it',
  'consent check': 'Whether a consent about the whole member is in force, also when its words closed it with a case. Also whether anything on file points to somebody who signs for the member (workflow/case-needs.ts). The answer is yes or no with its dates, never its words (clinical/consents.ts)',
  keeping: 'Legal holds, retention, deletion and merging must reach every record',
  capacity: 'A bed in a home, a child’s dates and a worker’s load count whoever they are for; the answer is a number, a date or the number of a placement',
  calendar: 'Time is taken whoever it is taken by, and a room or a colleague must not be booked twice. What a person sees of a tagged appointment that they did not open is its time, staff and room',
  'own link': 'Somebody who holds the link to their own appointment or class confirms, moves or cancels it, or joins its video visit. The pages never say what it is for',
  auditor: 'Which cases an outside auditor may open, counting only tags that are approved for them (modules/compliance/auditors.ts); the records themselves stay closed until opened with a reason',
  export: 'The agency’s own complete export, which holds tagged records apart',
  partner: 'A receiving organization opens the one referral it was sent by secure link: after its code, while the member’s consent for that organization, the agreement and the link are good, and each opening is logged. No tag or program is named (modules/partners/links.ts)',
  'own records': 'The member themselves on the member website, never a helper',
} as const;
export type TagWay = keyof typeof TAG_WAYS;

/** The work that an Operator's request may start and that has to reach rows about members. None of it shows the Operator one: it counts, or it works on the agency as a whole.
 *  A new one is a decision: name it here with its reason. Reading a member's record is no such work; that needs the agency's approval (platform-console/support-access.ts). */
export const OPERATOR_WORK = {
  figures: 'How many members, claims and messages an agency has, for its page, its package and the state of the server; numbers only',
  'set-up': 'Making an agency, a test copy or its fictional records, and clearing them away',
  ending: 'Counting, exporting and deleting for an agency that leaves; the Operator gets numbers, never a file',
  sales: 'Leads and opportunities of SupportSync’s own workspace, which holds no members',
  'support access': 'Finding which members an access covers that the agency approved',
} as const;
export type OperatorWork = keyof typeof OPERATOR_WORK;

const current = new AsyncLocalStorage<Scope>();
let fallback: Way | null = null;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** For scripts and tests, which start without a request. The server never sets it, so work without a scope is refused there. */
export const setDefaultWay = (way: 'script' | 'test'): void => { fallback = way; };

export const scopeNow = (): Scope | null => current.getStore() ?? (fallback ? { agency: null, way: fallback } : null);

/** What a request may not see stays closed in everything it starts. Work without a request (jobs, start-up) counts every record: its rules are about deadlines and keeping, and what it writes names no kind of record. */
const kept = (): Partial<Scope> => { const at = current.getStore(); return at ? { ...(at.operator ? { operator: at.operator } : {}), ...(at.tags === undefined ? {} : { tags: at.tags }), ...(at.trace ? { trace: at.trace, as: at.as, user: at.user } : {}) } : {}; };
export const tagsOf = (scope: Scope): string => scope.tags ?? '*';
/** Runs a piece of work with every tag open, by one of the named ways. Keep what runs inside as small as the reason for it. */
export function openTags<T>(_way: TagWay, run: () => T): T { const at = scopeNow(); return at ? current.run({ ...at, request: false, tags: '*' }, run) : run(); }
/** Runs a piece of work with no tag open, also where the rest of it has them open: a report, an AI text, anything that a wider circle reads. */
export function closedTags<T>(run: () => T): T { const at = scopeNow(); return at ? current.run({ ...at, request: false, tags: '' }, run) : run(); }
/** What this request opened, as `<member or record>:<tags>;…`; nothing where a named way has everything open for work of the product. */
export const openedTags = (): string => { const t = scopeNow()?.tags; return t && t !== '*' ? t : ''; };
/** The tags this request opened for this member or record. */
export const openedFor = (id: string): string[] => openedTags().split(';').find((o) => o.startsWith(`${id.toLowerCase()}:`))?.split(':')[1]!.split(',') ?? [];
/** This person opened these tags of this member, or of these single records, for the rest of this request (platform/sensitive.ts, which checked it). */
export function enterTags(of: string | string[], tags: string[]): void { const at = current.getStore(); const ids = [of].flat().filter((x) => uuid.test(x)); if (at?.request && ids.length) at.tags = ids.map((x) => `${x.toLowerCase()}:${tags.join(',')}`).join(';'); }

/** The rest of this request runs with every tag open, by one of the named ways: for a page without a sign-in, whose link was checked and which holds nothing else. */
export function enterTagsBy(_way: TagWay): void { const at = current.getStore(); if (at?.request) at.tags = '*'; }

/** What somebody adds inside a record they opened is open to them for the rest of the same request. */
export function openAlso(id: string): void { const at = current.getStore(); const first = openedTags().split(';')[0]?.split(':')[1]; if (at?.request && first && uuid.test(id)) at.tags = `${openedTags()};${id.toLowerCase()}:${first}`; }

/** The rest of this request is an Operator's: from now on the database refuses rows about members, whatever agency or way the work names. */
export function enterOperator(): void { const at = current.getStore(); if (at) at.operator = true; }
/** The rest of this request reads for a support access that names its members: the database shows rows of nobody else. */
export function enterSupport(members: string[]): void { const at = current.getStore(); if (at) at.operator = members; }
/** Nobody at all is not the same as no limit. */
export const operatorOf = (scope: Scope): string => (scope.operator === true ? 'on' : scope.operator ? scope.operator.join(',') || '00000000-0000-0000-0000-000000000000' : '');
/** A piece of an Operator's request that has to reach rows about members, by its name in the list. Keep what runs inside as small as the reason for it. */
export function operatorWork<T>(_work: OperatorWork, run: () => T): T { const at = scopeNow(); return at?.operator ? current.run({ ...at, request: false, operator: undefined }, run) : run(); }

/** Work for one agency: the database shows and accepts only its rows. */
export function inAgency<T>(agencyId: string, run: () => T): T {
  if (!uuid.test(agencyId)) throw new Error('An agency is named by its ID');
  return current.run({ agency: agencyId, way: null, ...kept() }, run);
}
/** Work over all agencies, by one of the named ways. Keep what runs inside as small as the reason for it. */
export const across = <T>(way: Way, run: () => T): T => current.run({ agency: null, way, ...kept() }, run);
/** Creating and changing tables, with the account that owns them. Used by db/migrate.ts and platform/ddl.ts only; a test refuses other places. */
export const asOwner = <T>(run: () => T, leaveOut?: Scope['leaveOut']): T => current.run({ agency: null, way: null, owner: true, leaveOut }, run);

/** A request starts closed: until someone is recognized it reaches no agency at all. `way` is for addresses that have no sign-in. */
export const requestScope = (way: Way | null): Scope => ({ agency: null, way, request: true, tags: '', trace: { audited: false } });
export const runScope = <T>(scope: Scope, run: () => T): T => current.run(scope, run);
/** The rest of this request belongs to this agency. Called where the person or the link was checked, never with an ID that was only sent along.
 *  Outside a request it changes nothing: a job names the agency with inAgency. */
export function enterAgency(agencyId: string, userId?: string, as?: Scope['as']): void {
  const at = current.getStore();
  if (!at?.request) return;
  if (!uuid.test(agencyId)) throw new Error('An agency is named by its ID');
  if (at.agency && at.agency !== agencyId) throw new Error('This work already belongs to another agency');
  at.agency = agencyId; at.way = null;
  if (userId) at.user = userId;
  if (as) at.as = as;
}
/** The rest of this request works over all agencies, after the check that allows it. */
export function enterWay(way: Way): void { const at = current.getStore(); if (at?.request) { at.agency = null; at.way = way; } }
