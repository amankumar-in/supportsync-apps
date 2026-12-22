// Budget tab. Follows the budget related list of a Salesforce Nonprofit Cloud award: lines with budgeted, spent and remaining.
import { DeleteOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons';
import { Alert, App, Button, Space, Tag, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { useDeleteRecord, useRecords } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { useFundingRefresh, type BudgetLine, type GrantSummary } from './data';
import { errorText, Loaded, Money, NothingHere, pct, RecordModal } from './shared';
import { DataTable } from '../../../platform/DataTable';

const FIELDS = ['code', 'name', 'budgeted', 'source_clause', 'position', 'notes'];

export function BudgetTab({ grantId, summary, closed }: { grantId: string; summary: GrantSummary; closed: boolean }) {
  const { message, modal } = App.useApp();
  const refresh = useFundingRefresh();
  const remove = useDeleteRecord('grant_budget_line');
  const [editing, setEditing] = useState<RecordRow | null>(null);
  const [adding, setAdding] = useState(false);
  const filters = useMemo(() => [{ field: 'grant_id', op: 'eq' as const, value: grantId }], [grantId]);
  const records = useRecords('grant_budget_line', { filters, sort: [{ field: 'position', dir: 'asc' }], pageSize: 200 });
  const canEdit = summary.can.manage && !closed;
  const figures = summary.budget;
  const byId = new Map<string, RecordRow>((records.data?.records ?? []).map((r) => [r.id, r]));
  const askDelete = (line: BudgetLine) => modal.confirm({
    title: `Delete budget line ${line.code ? `${line.code} ` : ''}${line.name}?`, okText: 'Delete', okButtonProps: { danger: true },
    onOk: async () => { try { await remove.mutateAsync(line.id); message.success('Budget line deleted'); refresh(); } catch (e) { message.error(errorText(e)); } },
  });
  return (
    <div className="wf-fund-tab">
      <div className="wf-fund-tab-head">
        <Typography.Title level={5}>Budget lines</Typography.Title>
        {canEdit && <Button type="primary" icon={<PlusOutlined />} onClick={() => setAdding(true)}>Add budget line</Button>}
      </div>
      {figures.alert && summary.settings.budgetAlertPercent !== null && <Alert type="warning" showIcon className="ss-gap-bottom" title={`The grant has used ${pct(figures.percent)} of its budget, at or over the ${summary.settings.budgetAlertPercent}% alert.`} />}
      <Loaded query={records} rows={4}>
        {() => (
          <DataTable<BudgetLine> opens={{ run: (l) => setEditing(byId.get(l.id) ?? null), when: (l) => canEdit && byId.has(l.id) }}
            size="small" rowKey="id" dataSource={figures.lines} pagination={false} scroll={{ x: 'max-content' }}
            locale={{ emptyText: <NothingHere text="No budget lines">{canEdit && <Button type="primary" onClick={() => setAdding(true)}>Add budget line</Button>}</NothingHere> }}
            columns={[
              { title: 'Code', dataIndex: 'code', sorter: (a, b) => String(a.code ?? '').localeCompare(String(b.code ?? '')), render: (v: string | null) => v ?? '—' },
              { title: 'Name', dataIndex: 'name', sorter: (a, b) => a.name.localeCompare(b.name) },
              { title: 'Source clause', dataIndex: 'source_clause', render: (v: string | null) => v ?? '—' },
              { title: 'Budgeted', dataIndex: 'budgeted', align: 'right', sorter: (a, b) => a.budgeted - b.budgeted, render: (v: number) => <Money value={v} /> },
              { title: 'Spent', dataIndex: 'actual', align: 'right', sorter: (a, b) => a.actual - b.actual, render: (v: number) => <Money value={v} /> },
              { title: 'Remaining', dataIndex: 'remaining', align: 'right', sorter: (a, b) => a.remaining - b.remaining, render: (v: number) => <Money value={v} strong /> },
              {
                title: 'Used', dataIndex: 'percent', sorter: (a, b) => (a.percent ?? -1) - (b.percent ?? -1),
                render: (v: number | null, l) => (l.over ? <Tag color="red" variant="filled">Over budget · {pct(v)}</Tag> : l.alert ? <Tag color="orange" variant="filled">{pct(v)}</Tag> : <span>{pct(v)}</span>),
              },
              ...(canEdit ? [{
                title: 'Actions', key: 'actions', align: 'right' as const,
                render: (_: unknown, l: BudgetLine) => (
                  <Space size={0}>
                    <Button type="text" size="small" icon={<EditOutlined />} aria-label={`Edit ${l.name}`} disabled={!byId.has(l.id)} onClick={() => setEditing(byId.get(l.id) ?? null)} />
                    <Button type="text" size="small" danger icon={<DeleteOutlined />} aria-label={`Delete ${l.name}`} onClick={() => askDelete(l)} />
                  </Space>
                ),
              }] : []),
            ]}
            summary={() => (figures.lines.length ? (
              <DataTable.Summary fixed>
                {figures.unassigned !== 0 && <DataTable.Summary.Row><DataTable.Summary.Cell index={0} colSpan={4}>Spending without a budget line</DataTable.Summary.Cell><DataTable.Summary.Cell index={4} align="right"><Money value={figures.unassigned} /></DataTable.Summary.Cell><DataTable.Summary.Cell index={5} colSpan={canEdit ? 3 : 2} /></DataTable.Summary.Row>}
                <DataTable.Summary.Row className="wf-fund-total">
                  <DataTable.Summary.Cell index={0} colSpan={3}><strong>Total</strong></DataTable.Summary.Cell>
                  <DataTable.Summary.Cell index={3} align="right"><Money value={figures.budgeted} strong /></DataTable.Summary.Cell>
                  <DataTable.Summary.Cell index={4} align="right"><Money value={figures.actual} strong /></DataTable.Summary.Cell>
                  <DataTable.Summary.Cell index={5} align="right"><Money value={figures.remaining} strong /></DataTable.Summary.Cell>
                  <DataTable.Summary.Cell index={6} colSpan={canEdit ? 2 : 1}>{pct(figures.percent)}</DataTable.Summary.Cell>
                </DataTable.Summary.Row>
              </DataTable.Summary>
            ) : null)}
          />
        )}
      </Loaded>
      <RecordModal object="grant_budget_line" fields={FIELDS} open={adding || Boolean(editing)} record={editing} parent={{ field: 'grant_id', id: grantId }} title={editing ? 'Edit budget line' : 'Add budget line'} onClose={() => { setAdding(false); setEditing(null); }} onSaved={refresh} />
    </div>
  );
}
