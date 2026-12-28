// The shape of the table that says which box of a plan's assessment form takes which answer of our own assessment. One table for each form: own-to-form-c.ts (adults), own-to-form-h.ts (under 21).

/** A box: its name, and for a tick box the choice on it (`Group599|Choice1`). */
export type Box = string;
export type Fills = { q: string; /** The boxes for each answer. An answer that is not here has no box on the form. */ boxes?: Record<string, Box[]>; /** The line for the words of an answer. */ text?: string; /** The boxes “this was asked”: ticked only with a real answer. */ asked?: Box[]; /** Choices without a box whose words go on the line. */ words?: string[]; /** A second question of ours that the same box asks. */ also?: string; /** Why a person confirms it (`CONFIRM`). */ why?: string };
/** “No Concerns Noted”: only when every question of the part that applies was answered, with one of these answers, and nothing in `found` (an area or a finding) speaks against it. */
export interface Nothing { box: Box; asked: Array<[question: string, fine: string[]]>; found?: string[]; /** Must be empty. */ blank?: string[]; /** Or this alone is enough. */ or?: Array<[question: string, answer: string]>; /** Part of it means something else on the form: a person confirms. */ confirm?: { about: string; why: string } }
/** Printed questions that mean something else than ours: staff answer them, with our answer beside them. `unless`: our answer that does mean the same, and is copied. */
export interface Open { q: string; boxes: Box[]; why: string; only?: string[]; unless?: string[] }
/** The populations of focus: only a person ticks these. The answers that speak for one stand beside it (findings of the assessment). */
export interface Population { box: Box; found: string[]; picked: string[] }
/** “Coordination of Care Needs and Referrals”: the next steps that were agreed. `areas` take all of an area; `found` only the steps that belong to these findings; `rest`, what is left of an area that several boxes share. */
export interface Draft { box: string; about: string; areas?: string[]; found?: string[]; rest?: string }
/** A question that the form prints twice, for the member and for the representative. We keep one answer: it goes on the line of who answered. */
export interface Split { q: string; /** Ticked for either. */ asked?: Box[]; member: Omit<Fills, 'q'>; rep: Omit<Fills, 'q'> }

export interface Table {
  sha256: string;
  /** Copied as it was answered. A question with rows is written `question.row`. */ COPY: Fills[];
  /** Asked for more reasons than the form has: copied only when one of these was the reason. */ ONLY_IF: Record<string, Array<[question: string, answer: string]>>;
  /** Answers that need no box: nothing is missing when one of them was given. */ NO_BOX: string[];
  NOTHING: Nothing[]; /** What an offer is about, where our own question is not the best name for it. */ ABOUT: Record<string, string>;
  /** Answers that a person confirms before they count. */ CONFIRM: Fills[];
  /** Homeless, yes or no: from where the member lives. Where it is not clear, a person decides. */ HOMELESS: { yes: Box; no: Box };
  /** Services the form does not print go on its line “Other”. */ OTHER_SERVICES: { box: Box; text: string };
  OTHER_EQUIPMENT: { q: string; box?: Box; text: string }; EMERGENCY: { q: string; who: string; relationship: string }; GOALS: { q: string; rows: string[] }; ASSESSOR: string;
  OPEN: Open[]; POPULATIONS: Population[]; DRAFTS: Draft[];
  SPLIT?: { /** Who answered. */ who: string; member: string; why: string; list: Split[] };
  /** One question of ours, printed once for each age. */ BY_AGE?: Array<{ q: string; about: string; why: string; rows: Array<{ /** Younger than this. */ below?: number; yes: Box; no: Box }> }>;
  /** Printed once for a list that we ask line by line. */ ANY?: Array<{ q: string; about: string; why: string; yes: Box[]; no: Box[] }>;
  /** `has` was picked in a list and `without` was not. */ UNPICKED?: Array<{ q: string; has: string; without: string; box: Box; about: string; why: string }>;
  /** Boxes that hold what a young person may have said alone, whoever filled them in. */ ALONE?: string[];
}

export const yn = (q: string, name: string, yes: string, no: string, asked?: Box): Fills => ({ q, boxes: { yes: [`${name}|${yes}`], no: [`${name}|${no}`] }, ...(asked ? { asked: [asked] } : {}) });
export const pick = (q: string, boxes: Record<string, Box | null>, text?: string, asked?: Box): Fills => ({ q, boxes: Object.fromEntries(Object.entries(boxes).map(([k, b]) => [k, b ? [b] : []])), ...(text ? { text } : {}), ...(asked ? { asked: [asked] } : {}) });
export const said = (q: string, text: string, asked?: Box): Fills => ({ q, text, ...(asked ? { asked: [asked] } : {}) });
export const useOrNeed = (q: string, use: Box, need: Box): Fills => ({ q, boxes: { use: [use], need: [need], both: [use, need], neither: [] } });
