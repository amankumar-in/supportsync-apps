// The state of a rule change in words, the same in the list and on its page. Precedent: Linear's issue states.
import { type Tone } from '../../ui/Page';
import { Status } from '../bits';

export type ChangeState = 'found' | 'checking' | 'confirmed' | 'handed_out' | 'done' | 'not_for_us';
export interface Brief { id: string; title: string; publisher: string; state: ChangeState; effectiveOn: string | null; effectiveNote: string | null; certainty: 'document' | 'excerpt'; confirmed: boolean; waits: boolean; owner: string | null; scope: string[]; agencies: number; open: boolean }
const WORDS: Record<ChangeState, [string, Tone]> = { found: ['Not confirmed', 'warn'], checking: ['Source read, not confirmed', 'warn'], confirmed: ['Confirmed', 'info'], handed_out: ['Agencies told', 'info'], done: ['Done', 'good'], not_for_us: ['Not for us', 'none'] };
export function StateTag({ c }: { c: Pick<Brief, 'state' | 'waits'> }) { const [words, tone] = WORDS[c.state]; return c.waits ? <Status tone="info">Waiting for approval</Status> : <Status tone={tone}>{words}</Status>; }
