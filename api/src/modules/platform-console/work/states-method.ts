// How SupportSync enters a new state: the stages, the seven factors of the score, the steps with their four gates, and what always stops it. The checklist of a state and the playbook
// "New state" are both made from here, so there is one method. Precedents: the stage gates of product development (Cooper) and the control tests of Vanta (a gate opens only when each is answered).
export type Stage = 'watching' | 'researching' | 'decision' | 'building' | 'practice' | 'pilot' | 'open' | 'not_now';
export const STAGES: Record<Stage, string> = { watching: 'Watching', researching: 'Researching', decision: 'Decision', building: 'Building', practice: 'Practice', pilot: 'Pilot', open: 'Open', not_now: 'Not now' };

export type FactorKey = 'footing' | 'money' | 'door' | 'software' | 'fit' | 'rules' | 'customer';
/** Up to two points each. What is not known counts as 0 and is named beside the score, so that "we do not know" never looks like "no". */
export const FACTORS: Array<{ key: FactorKey; label: string; points: [string, string, string] }> = [
  { key: 'footing', label: 'Legal footing', points: ['Ending or not approved', 'Waiver or in lieu of services, in force', 'In the state plan'] },
  { key: 'money', label: 'Money', points: ['Cut', 'Funded, with an open question', 'Rate published and funded'] },
  { key: 'door', label: 'Open door', points: ['Closed', 'Through a lead or an existing provider', 'Agencies can enroll now'] },
  { key: 'software', label: 'Free choice of software', points: ['No', 'Partly', 'Yes, in writing'] },
  { key: 'fit', label: 'Fit with California', points: ['Mostly rebuild', 'Mixed', 'Mostly settings'] },
  { key: 'rules', label: 'Published rules', points: ['Not found', 'Some', 'Manual and file rules public'] },
  { key: 'customer', label: 'Real first customer', points: ['None', 'Interested', 'Signed letter'] },
];
export const MOST = FACTORS.length * 2;

export type StopKey = 'authority' | 'vendor' | 'source' | 'legal'; export type GateKey = 'a' | 'b' | 'c' | 'd';
export type StepKey = 'scan' | 'door' | 'rules' | 'money' | 'files' | 'law' | 'clinical' | 'talk' | 'build' | 'practice' | 'pilot';
export const STOPS: Record<StopKey, string> = {
  authority: 'The program’s authority ends within 12 months and no renewal is approved', vendor: 'The state or a health plan requires another company’s system in place of ours',
  source: 'A rate, deadline or form has no official source', legal: 'Legal review is not finished and real member data would be entered',
};
export interface MethodStep { step: StepKey; title: string; how: string; confirms: string }
export interface Gate { gate: GateKey; title: string; question: string; /** The stage in which it is asked. */ at: Stage; /** Where the state goes when it is passed. Null: it stays, and the research goes on. */ to: Stage | null; /** Going back to one of these takes the decision back: it has to be made again. */ undone: Stage[]; /** What must be answered first. A later gate asks for all that the earlier ones asked for. */ stops: StopKey[] }
/** In the order of the work. A step after a gate waits until that gate is passed. */
export const METHOD: Array<MethodStep | Gate> = [
  { step: 'scan', title: 'Find the programs', how: 'Programs, legal authority, start and end dates. From the state Medicaid agency, CMS and KFF.', confirms: 'A second Operator' },
  { gate: 'a', title: 'Footing', question: 'Is it approved, funded and running for at least two more years?', at: 'researching', to: null, undone: ['watching'], stops: ['authority'] },
  { step: 'door', title: 'Find out who may take part', how: 'Who may deliver, how to enroll, whether enrollment is open, and whether an agency picks its own software. From the provider manual, the enrollment page and the plan contract.', confirms: 'The state or a health plan, in writing' },
  { gate: 'b', title: 'Door', question: 'Can our kind of customer deliver this and choose us?', at: 'researching', to: null, undone: ['watching'], stops: ['authority', 'vendor'] },
  { step: 'rules', title: 'Collect the rules', how: 'Deadlines, contacts, staffing, what the assessment holds, care plan and signatures. From the provider manual, state rules and the model contract.', confirms: 'A second Operator' },
  { step: 'money', title: 'Collect the billing rules', how: 'Where rates are published, codes, modifiers, the way a claim goes, and denial rules. From the fee schedule, the billing guide and the plan manual.', confirms: 'A health plan or a biller in that state' },
  { step: 'files', title: 'Collect files and forms', how: 'File layouts, portals, required forms and report dates. From the state’s companion guides and the health plans.', confirms: 'The data team of the health plan' },
  { step: 'law', title: 'Have the law reviewed', how: 'Consent, minors, privacy, recording, how long records are kept, notice of a breach, and contracts.', confirms: 'A lawyer for that state' },
  { step: 'clinical', title: 'Have the assessment reviewed', how: 'Whether our assessment covers what the state requires.', confirms: 'A clinician' },
  { step: 'talk', title: 'Talk with three agencies and one health plan', how: 'What they use, what hurts, and what they would pay. The owner approves the calls first.', confirms: 'The owner' },
  { gate: 'c', title: 'Build or not', question: 'Do we build it, knowing every gap against California and the effort?', at: 'decision', to: 'building', undone: ['watching', 'researching', 'decision'], stops: ['authority', 'vendor', 'source'] },
  { step: 'build', title: 'Build it', how: 'State profile, files, forms and courses. From confirmed facts only.', confirms: 'A second Operator' },
  { step: 'practice', title: 'Work through it with a practice agency', how: 'Made-up members only, from the referral to a paid test claim.', confirms: 'The CTO and a clinician' },
  { gate: 'd', title: 'Go live', question: 'Are agreements signed, the file test passed, and the legal and clinical reviews done?', at: 'practice', to: 'pilot', undone: ['watching', 'researching', 'decision', 'building', 'practice'], stops: ['authority', 'vendor', 'source', 'legal'] },
  { step: 'pilot', title: 'Run the pilot', how: 'One agency and one health plan, then a review before the second.', confirms: 'The owner' },
];
export const GATES = METHOD.filter((m): m is Gate => 'gate' in m); export const STEPS = METHOD.filter((m): m is MethodStep => 'step' in m);
export const gateName = (g: Gate): string => `Gate ${g.gate.toUpperCase()}: ${g.title.toLowerCase()}`;
/** The gates and steps that stand before this one. */
export const before = (key: string): { gates: Gate[]; steps: MethodStep[] } => { const at = METHOD.findIndex((m) => ('gate' in m ? m.gate : m.step) === key); const first = METHOD.slice(0, at); return { gates: first.filter((m): m is Gate => 'gate' in m), steps: first.filter((m): m is MethodStep => 'step' in m) }; };

/** Where a state may go without a second person. `needs`: a step that must be done, or gates that must be passed. `back`: a reason is asked for. */
export const MOVES: Partial<Record<Stage, Array<{ to: Stage; label: string; back?: true; gates?: GateKey[]; step?: StepKey }>>> = {
  watching: [{ to: 'researching', label: 'Start research' }],
  researching: [{ to: 'decision', label: 'Move to decision', gates: ['a', 'b'] }, { to: 'watching', label: 'Back to watching', back: true }],
  decision: [{ to: 'researching', label: 'Back to research', back: true }],
  building: [{ to: 'practice', label: 'Start practice', step: 'build' }, { to: 'researching', label: 'Back to research', back: true }],
  practice: [{ to: 'building', label: 'Back to building', back: true }],
  pilot: [{ to: 'open', label: 'Open the state', step: 'pilot' }, { to: 'practice', label: 'Back to practice', back: true }],
  open: [{ to: 'pilot', label: 'Back to pilot', back: true }],
};
