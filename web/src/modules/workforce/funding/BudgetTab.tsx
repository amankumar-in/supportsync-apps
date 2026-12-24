// The budget of a grant: each line with what services and expenses used, and what is left. A service or an expense that does not fit is refused.
import { Button } from 'antd';
import { useMemo, useState } from 'react';
import { useRecords } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { DataTable } from '../../../platform/DataTable';
import { Nothing, Section, Status } from '../../../ui/Page';
import type { BudgetLine, GrantSummary } from './data';
import { LoadError, Money, pct, RecordDialog, RowMenu, useDelete } from './shared';

const FIELDS = ['name', 'code', 'budgeted', 'source_clause', 'notes'];

export function BudgetTab({ grantId, summary, canEdit }: { grantId: string; summary: GrantSummary; canEdit: boolean }) {
  const [open, setOpen] = useState<RecordRow | 'new' | null>(null); const filters = useMemo(() => [{ field: 'grant_id', op: 'eq' as const, value: grantId }], [grantId]);
  const records = useRecords('grant_budget_line', { filters, sort: [{ field: 'position', dir: 'asc' }], pageSize: 200 }); const byId = new Map((records.data?.records ?? []).map((r) => [r.id, r])); const b = summary.budget; const remove = useDelete('grant_budget_line', 'budget line');
  const add = canEdit && <Button onClick={() => setOpen('new')}>Add budget line</Button>; if (records.error) return <LoadError error={records.error} onRetry={() => void records.refetch()} title="Could not load the budget" />;
  return (
    <Section title="Budget lines" extra={b.lines.length > 0 && add}>
      <DataTable<BudgetLine> opens={{ run: (l) => setOpen(byId.get(l.id) ?? null), when: (l) => canEdit && byId.has(l.id) }} rowKey="id" loading={records.isLoading} dataSource={b.lines} pagination={false} cards={['Left', 'Used', 'Budgeted']} scroll={{ x: 'max-content' }}
        locale={{ emptyText: <Nothing title="No budget lines" action={add}>Without lines, costs are checked against the award amount only.</Nothing> }} columns={[
          { title: 'Line', key: 'n', render: (_, l) => <><b>{l.name}</b><span className="bl-under">{[l.code, l.source_clause].filter(Boolean).join(', ')}</span></> },
          { title: 'Share used', key: 'p', render: (_, l) => (l.over ? <Status tone="bad">{`Over by ${pct((l.percent ?? 0) - 100)}`}</Status> : l.alert ? <Status tone="warn">{pct(l.percent)}</Status> : pct(l.percent ?? 0)) },
          { title: 'Budgeted', key: 'b', align: 'right', render: (_, l) => <Money value={l.budgeted} /> }, { title: 'Used', key: 'u', align: 'right', render: (_, l) => <Money value={l.actual} /> }, { title: 'Left', key: 'l', align: 'right', render: (_, l) => <Money value={l.remaining} strong /> },
          ...(canEdit ? [{ title: '', key: 'x', align: 'right' as const, render: (_: unknown, l: BudgetLine) => <RowMenu of={l.name} items={[{ key: 'd', label: 'Delete', danger: true, onClick: () => remove(l.id, l.name) }]} /> }] : []),
        ]}
        summary={() => (b.lines.length ? <DataTable.Summary>
          {b.unassigned !== 0 && <DataTable.Summary.Row><DataTable.Summary.Cell index={0} colSpan={3}>Unassigned</DataTable.Summary.Cell><DataTable.Summary.Cell index={3} align="right"><Money value={b.unassigned} /></DataTable.Summary.Cell><DataTable.Summary.Cell index={4} colSpan={canEdit ? 2 : 1} /></DataTable.Summary.Row>}
          <DataTable.Summary.Row><DataTable.Summary.Cell index={0}><b>Total</b></DataTable.Summary.Cell><DataTable.Summary.Cell index={1}>{pct(b.percent)}</DataTable.Summary.Cell><DataTable.Summary.Cell index={2} align="right"><Money value={b.budgeted} strong /></DataTable.Summary.Cell><DataTable.Summary.Cell index={3} align="right"><Money value={b.actual} strong /></DataTable.Summary.Cell><DataTable.Summary.Cell index={4} align="right"><Money value={b.remaining} strong /></DataTable.Summary.Cell>{canEdit && <DataTable.Summary.Cell index={5} />}</DataTable.Summary.Row>
        </DataTable.Summary> : null)} />
      {open && <RecordDialog object="grant_budget_line" fields={FIELDS} grantId={grantId} record={open === 'new' ? null : open} title={open === 'new' ? 'Add budget line' : 'Edit budget line'} ok={open === 'new' ? 'Add budget line' : 'Save'} done={open === 'new' ? 'Budget line added' : 'Budget line saved'} onClose={() => setOpen(null)} />}
    </Section>
  );
}
