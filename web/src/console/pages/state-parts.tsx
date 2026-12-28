// What the pages about new states share: the stages and how sure a fact is, in words. Precedent: the stage tags of Salesforce's opportunities.
import { type Tone } from '../../ui/Page';
import { Status } from '../bits';

export type Stage = 'watching' | 'researching' | 'decision' | 'building' | 'practice' | 'pilot' | 'open' | 'not_now';
export type Certainty = 'read' | 'excerpt' | 'unconfirmed'; export type GapKind = 'carries' | 'setting' | 'rebuild'; export type Whom = 'state' | 'plan' | 'agency' | 'lawyer';
export interface Score { points: number; of: number; unknown: number; first: boolean }
export interface Fact { id: string; program: string; label: string; value: string | null; certainty: Certainty; sourceTitle: string | null; sourceLink: string | null; sourceDated: string | null; checkedOn: string | null; by: string }
export interface Gap { id: string; own: 'changed' | 'added' | null; kind: GapKind; title: string; note: string | null }
export interface Question { id: string; whom: Whom; question: string; answer: string | null; answeredBy: string | null; answeredAt: string | null }
export interface Factor { key: string; label: string; scale: [string, string, string]; points: number | null; reason: string | null; first: boolean; by: string | null; at: string | null }
export interface Done { note: string | null; by: string; askedBy: string | null; at: string }
export interface MethodLine { kind: 'step' | 'gate'; key: string; title: string; text: string; confirms: string | null; done: Done | null; locked: boolean }
export interface Stop { key: string; text: string; from: string; answer: 'clear' | 'stop' | null; note: string | null; by: string | null; at: string | null }

const STAGE: Record<Stage, [string, Tone]> = { watching: ['Watching', 'none'], researching: ['Researching', 'info'], decision: ['Decision', 'warn'], building: ['Building', 'info'], practice: ['Practice', 'info'], pilot: ['Pilot', 'info'], open: ['Open', 'good'], not_now: ['Not now', 'none'] };
export const StageTag = ({ stage }: { stage: Stage }) => <Status tone={STAGE[stage][1]}>{STAGE[stage][0]}</Status>;
const SURE: Record<Certainty, [string, Tone]> = { read: ['Read', 'good'], excerpt: ['Excerpt', 'warn'], unconfirmed: ['Not confirmed', 'none'] };
export const Sure = ({ of }: { of: Certainty }) => <Status tone={SURE[of][1]}>{SURE[of][0]}</Status>;
export const SURE_LIST = [{ value: 'read' as const, label: 'Read', note: 'Seen in the source itself' }, { value: 'excerpt' as const, label: 'Excerpt', note: 'Seen only in a search result or a summary' }, { value: 'unconfirmed' as const, label: 'Not confirmed', note: 'No source settles it' }];
export const GAPS: Array<{ value: GapKind; label: string }> = [{ value: 'carries', label: 'Carries over' }, { value: 'setting', label: 'Becomes a setting' }, { value: 'rebuild', label: 'Must be rebuilt' }];
export const WHOM: Array<{ value: Whom; label: string }> = [{ value: 'state', label: 'State' }, { value: 'plan', label: 'Health plan' }, { value: 'agency', label: 'Agency' }, { value: 'lawyer', label: 'Lawyer' }];
export const need = (label: string) => [{ required: true, whitespace: true, message: `${label} is required.` }];
