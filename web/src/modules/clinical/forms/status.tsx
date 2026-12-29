// Where a filled-in form stands, as one word on one tint: the same word on its page and in every list of forms.
import { Status, type Tone } from '../../../ui/Page';

const STATE: Record<string, [Tone, string]> = { draft: ['info', 'In progress'], completed: ['info', 'Completed'], signed: ['good', 'Signed'], amended: ['good', 'Amended'] };

export function ResponseStatus({ r }: { r: { status: string; review_status?: unknown; fill_source?: unknown; verified?: unknown; practice_mode?: unknown; put_away_at?: unknown } }) {
  const [tone, label]: [Tone, string] = r.put_away_at ? ['none', 'Put away'] : r.review_status === 'pending' ? ['info', 'Waiting for review'] : r.review_status === 'returned' ? ['warn', 'Sent back']
    : r.fill_source === 'member' && !r.verified && r.status !== 'draft' ? ['warn', 'Not checked yet'] : STATE[r.status] ?? ['none', r.status];
  return <><Status tone={tone}>{label}</Status>{Boolean(r.practice_mode) && <span className="l-quiet"> Practice</span>}</>;
}
