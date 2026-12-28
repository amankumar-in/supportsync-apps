// A case's forms on hold: which, why, what clears it, who has it and since when. A hold stops one form only, never notes, tasks, outreach or other forms. Shown only when the case has any.
import { useQuery } from '@tanstack/react-query';
import { formatDate } from '../../lib/format';
import { Rows, type RowItem } from '../../ui/Cards';
import { Fold, Panel } from '../../ui/Page';
import { getCaseHolds, type CaseHold } from './api';

const since = (days: number) => (days === 0 ? 'Since today' : days === 1 ? 'Since yesterday' : `For ${days} days`); const sentence = (t: string) => t.replace(/[.\s]*$/, '.');
export function FormHoldsCard({ episodeId }: { episodeId: string }) {
  const q = useQuery({ queryKey: ['form-holds', episodeId], queryFn: () => getCaseHolds(episodeId) }); const holds = q.data?.holds ?? []; if (!holds.length) return null; const open = holds.filter((h) => !h.cleared).sort((a, b) => b.days - a.days); const cleared = holds.filter((h) => h.cleared);
  const row = (h: CaseHold): RowItem => ({ key: h.id, to: `/plan-forms/${h.formId}`, title: h.formTitle, ...(h.cleared
    ? { icon: 'check', tone: 'good', note: [h.reason, h.cleared.how].filter(Boolean).map((x) => sentence(x!)).join(' '), end: `${formatDate(h.cleared.at)}${h.cleared.by ? `, ${h.cleared.by}` : ''}` }
    : { icon: 'pause', tone: 'warn', note: `${sentence(h.reason)}${h.clearsWhen ? ` It goes on when: ${sentence(`${h.clearsWhen.charAt(0).toLowerCase()}${h.clearsWhen.slice(1)}`)}` : ''}${h.owner ? ` ${h.owner} has it.` : ''}`, end: since(h.days), late: h.days > 7 }) });
  return <Panel title="Forms on hold" count={open.length || undefined}>{open.length > 0 ? <Rows label="Forms on hold" items={open.map(row)} /> : <p className="mm-line">Nothing is on hold now.</p>}{cleared.length > 0 && <Fold title="Cleared" summary={cleared.map((h) => h.formTitle).join(', ')}><Rows label="Cleared" items={cleared.map(row)} /></Fold>}</Panel>;
}
