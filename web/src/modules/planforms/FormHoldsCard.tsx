// A case's forms on hold: which, why, who has it and how long. A hold stops one form only, never notes, tasks, outreach or other forms. Shown only when the case has any.
import { useQuery } from '@tanstack/react-query';
import { formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Fold, Folds, Section } from '../../ui/Page';
import { getCaseHolds, type CaseHold } from './api';

const days = (n: number) => (n === 0 ? 'Today' : `${n} ${n === 1 ? 'day' : 'days'}`);
export function FormHoldsCard({ episodeId }: { episodeId: string }) {
  const q = useQuery({ queryKey: ['form-holds', episodeId], queryFn: () => getCaseHolds(episodeId) }); const holds = q.data?.holds ?? []; if (!holds.length) return null; const open = holds.filter((h) => !h.cleared); const cleared = holds.filter((h) => h.cleared);
  const table = (list: CaseHold[], past: boolean) => <DataTable<CaseHold> rowKey="id" size="middle" pagination={false} opens={{ to: (h) => `/plan-forms/${h.formId}` }} dataSource={list} cards={['Reason', past ? 'Cleared' : 'Hold reason']} columns={[
    { title: 'Form', render: (_, h) => <strong>{h.formTitle}</strong> }, { title: 'Reason', dataIndex: 'reason' }, ...(past ? [{ title: 'Cleared', render: (_: unknown, h: CaseHold) => <>{formatDate(h.cleared!.at)}{h.cleared!.by && `, ${h.cleared!.by}`}<div><small>{h.cleared!.how}</small></div></> }] : [{ title: 'Cleared when', dataIndex: 'clearsWhen' }, { title: 'Owner', dataIndex: 'owner' }, { title: 'Hold reason', render: (_: unknown, h: CaseHold) => days(h.days) }]),
  ]} />;
  return <Section title="Forms on hold" count={open.length}>{open.length > 0 && table(open, false)}{cleared.length > 0 && <Folds><Fold title="Cleared" summary={`${cleared.length}`}>{table(cleared, true)}</Fold></Folds>}</Section>;
}
