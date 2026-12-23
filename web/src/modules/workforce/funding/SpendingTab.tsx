// Spending tab. Follows the expenditure related list of a Salesforce Nonprofit Cloud award and the fund-use reporting of
// Blackbaud Grantmaking: dated entries against budget lines, with a file import that checks every row before saving.
import { App, Button, Input, Modal, Select, Space, Typography, Upload } from 'antd';
import { useMemo, useState } from 'react';
import { formatDate } from '../../../lib/format';
import { useDeleteRecord, useRecords } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { fundingPost, useFundingRefresh, type GrantSummary, type ImportResult } from './data';
import { errorText, Loaded, Money, NothingHere, PickTag, readFileText, RecordModal } from './shared';
import { DataTable } from '../../../platform/DataTable';
import { Icon } from '../../../ui/Icon';
import { toneOf } from '../../../ui/tone';
import { Status, Notice } from '../../../ui/Page';

const FIELDS = ['budget_line_id', 'spent_on', 'amount', 'description', 'vendor', 'period', 'reference'];

export function SpendingTab({ grantId, summary, closed }: { grantId: string; summary: GrantSummary; closed: boolean }) {
  const { message, modal } = App.useApp();
  const refresh = useFundingRefresh();
  const remove = useDeleteRecord('grant_expense');
  const [editing, setEditing] = useState<RecordRow | null>(null);
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [line, setLine] = useState<string | undefined>();
  const [search, setSearch] = useState('');
  const filters = useMemo(() => [{ field: 'grant_id', op: 'eq' as const, value: grantId }], [grantId]);
  const records = useRecords('grant_expense', { filters, sort: [{ field: 'spent_on', dir: 'desc' }], pageSize: 500 });
  const lineFilter = useMemo(() => ({ budget_line_id: filters }), [filters]);
  const canEdit = summary.can.manage && !closed;
  const askDelete = (r: RecordRow) => modal.confirm({
    title: `Delete spending entry “${String(r.description)}”?`, okText: 'Delete', okButtonProps: { danger: true },
    onOk: async () => { try { await remove.mutateAsync(r.id); message.success('Spending entry deleted'); refresh(); } catch (e) { message.error(errorText(e)); } },
  });
  return (
    <div className="wf-fund-tab">
      <div className="wf-fund-tab-head">
        <Typography.Title level={5}>Spending</Typography.Title>
        {canEdit && (
          <Space wrap>
            <Button icon={<Icon name="upload" />} onClick={() => setImporting(true)} disabled={!summary.budget.lines.length}>Import spending</Button>
            <Button type="primary" icon={<Icon name="plus" />} onClick={() => setAdding(true)} disabled={!summary.budget.lines.length}>Add spending</Button>
          </Space>
        )}
      </div>
      <Notice of={[canEdit && !summary.budget.lines.length && { tone: 'info', title: 'Add a budget line before recording spending.' }]} />
      <div className="wf-fund-toolbar">
        <Input allowClear className="wf-fund-search" placeholder="Search spending" aria-label="Search spending" value={search} onChange={(e) => setSearch(e.target.value)} />
        <Select allowClear className="wf-fund-filter" placeholder="Budget line" aria-label="Budget line" value={line} onChange={setLine} showSearch={{ optionFilterProp: 'label' }} options={summary.budget.lines.map((l) => ({ value: l.id, label: `${l.code ? `${l.code} ` : ''}${l.name}` }))} />
      </div>
      <Loaded query={records} rows={4}>
        {(data) => {
          const q = search.trim().toLowerCase();
          const rows = data.records.filter((r) => (!line || r.budget_line_id === line) && (!q || `${String(r.description ?? '')} ${String(r.vendor ?? '')} ${String(r.reference ?? '')}`.toLowerCase().includes(q)));
          const total = rows.reduce((sum, r) => sum + Number(r.amount ?? 0), 0);
          return (
            <DataTable<RecordRow> opens={{ run: (r) => setEditing(r), when: () => canEdit }}
              size="small" rowKey="id" dataSource={rows} pagination={{ pageSize: 25, hideOnSinglePage: true }} cards={[]} scroll={{ x: 'max-content' }}
              locale={{ emptyText: <NothingHere text={data.records.length ? 'No spending' : 'No spending'} /> }}
              columns={[
                { title: 'Date', dataIndex: 'spent_on', sorter: (a, b) => String(a.spent_on ?? '').localeCompare(String(b.spent_on ?? '')), defaultSortOrder: 'descend', render: (v: string) => formatDate(v) },
                { title: 'Budget line', key: 'line', sorter: (a, b) => String(a._labels?.budget_line_id ?? '').localeCompare(String(b._labels?.budget_line_id ?? '')), render: (_, r) => r._labels?.budget_line_id ?? '—' },
                { title: 'Description', dataIndex: 'description', sorter: (a, b) => String(a.description ?? '').localeCompare(String(b.description ?? '')) },
                { title: 'Vendor', dataIndex: 'vendor', render: (v: string | null) => v ?? '—' },
                { title: 'Period', dataIndex: 'period', render: (v: string | null) => v ?? '—' },
                { title: 'Reference', dataIndex: 'reference', render: (v: string | null) => v ?? '—' },
                { title: 'Source', dataIndex: 'source', render: (v: string) => <PickTag list="grant_spend_source" value={v} /> },
                { title: 'Amount', dataIndex: 'amount', align: 'right', sorter: (a, b) => Number(a.amount ?? 0) - Number(b.amount ?? 0), render: (v: number) => <Money value={v} /> },
                ...(canEdit ? [{
                  title: 'Actions', key: 'actions', align: 'right' as const,
                  render: (_: unknown, r: RecordRow) => (
                    <Space size={0}>
                      <Button type="text" size="small" icon={<Icon name="edit" />} aria-label={`Edit ${String(r.description)}`} onClick={() => setEditing(r)} />
                      <Button type="text" size="small" danger icon={<Icon name="trash" />} aria-label={`Delete ${String(r.description)}`} onClick={() => askDelete(r)} />
                    </Space>
                  ),
                }] : []),
              ]}
              summary={() => (rows.length ? (
                <DataTable.Summary fixed>
                  <DataTable.Summary.Row className="wf-fund-total">
                    <DataTable.Summary.Cell index={0} colSpan={7}><strong>{line || search ? 'Total shown' : 'Total'}</strong></DataTable.Summary.Cell>
                    <DataTable.Summary.Cell index={7} align="right"><Money value={total} strong /></DataTable.Summary.Cell>
                    {canEdit && <DataTable.Summary.Cell index={8} />}
                  </DataTable.Summary.Row>
                </DataTable.Summary>
              ) : null)}
            />
          );
        }}
      </Loaded>
      <RecordModal object="grant_expense" fields={FIELDS} open={adding || Boolean(editing)} record={editing} parent={{ field: 'grant_id', id: grantId }} lookupFilters={lineFilter} title={editing ? 'Edit spending' : 'Add spending'} onClose={() => { setAdding(false); setEditing(null); }} onSaved={refresh} />
      <ImportModal grantId={grantId} open={importing} onClose={() => setImporting(false)} />
    </div>
  );
}

function ImportModal({ grantId, open, onClose }: { grantId: string; open: boolean; onClose: () => void }) {
  const { message } = App.useApp();
  const refresh = useFundingRefresh();
  const [csv, setCsv] = useState('');
  const [fileName, setFileName] = useState('');
  const [result, setResult] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reset = () => { setCsv(''); setFileName(''); setResult(null); setError(null); };
  const close = () => { reset(); onClose(); };
  const run = async (commit: boolean, text = csv) => {
    setBusy(true); setError(null);
    try {
      const res = await fundingPost<ImportResult>(`/grants/${grantId}/spending/import`, { csv: text, commit });
      setResult(res);
      if (commit) { message.success(`Imported ${res.accepted} spending ${res.accepted === 1 ? 'entry' : 'entries'}`); refresh(); close(); }
    } catch (e) { setResult(null); setError(errorText(e)); }
    finally { setBusy(false); }
  };
  const bad = result?.rows.filter((r) => r.problem) ?? [];
  return (
    <Modal
      open={open} title="Import spending" onCancel={close} destroyOnHidden width={760}
      footer={(
        <Space>
          <Button onClick={close}>Cancel</Button>
          <Button onClick={() => void run(false)} disabled={!csv.trim()} loading={busy && !result}>Check file</Button>
          <Button type="primary" disabled={!result || !result.accepted} loading={busy && Boolean(result)} onClick={() => void run(true)}>{result?.accepted ? `Import ${result.accepted} ${result.accepted === 1 ? 'row' : 'rows'}` : 'Import'}</Button>
        </Space>
      )}
    >
      <Typography.Paragraph type="secondary">Columns: Budget line code, Date, Amount, Description (optional), Period (optional). Date format: MM/DD/YYYY.</Typography.Paragraph>
      <Notice of={[error && { tone: 'bad', title: error }]} />
      <Space orientation="vertical" className="ss-full">
        <Upload
          accept=".csv,text/csv" maxCount={1} showUploadList={false}
          beforeUpload={(file) => { void readFileText(file).then((text) => { setCsv(text); setFileName(file.name); setResult(null); setError(null); }).catch((e) => setError(errorText(e))); return false; }}
        >
          <Button icon={<Icon name="upload" />}>Select file</Button>
        </Upload>
        {fileName && <Typography.Text type="secondary">{fileName}</Typography.Text>}
        <Input.TextArea rows={5} aria-label="File contents" placeholder="Budget line code,Date,Amount,Description,Period" value={csv} onChange={(e) => { setCsv(e.target.value); setResult(null); }} />
      </Space>
      {result && (
        <div className="wf-fund-import-result">
          <Space wrap className="ss-gap-bottom">
            <Status tone="good">{result.accepted} accepted</Status>
            <Status tone={toneOf(result.rejected ? 'red' : undefined)}>{result.rejected} rejected</Status>
            <Typography.Text>Total accepted <Money value={result.total} strong /></Typography.Text>
          </Space>
          {bad.length > 0 && (
            <DataTable opens={null}
              size="small" rowKey="row" dataSource={bad} pagination={{ pageSize: 8, hideOnSinglePage: true }} cards={[]} scroll={{ x: 'max-content' }}
              columns={[
                { title: 'Row', dataIndex: 'row', width: 70 },
                { title: 'Code', dataIndex: 'code' },
                { title: 'Date', dataIndex: 'date' },
                { title: 'Amount', dataIndex: 'amount', align: 'right', render: (v: number) => <Money value={v} /> },
                { title: 'Problem', dataIndex: 'problem', render: (v: string) => <Typography.Text type="danger">{v}</Typography.Text> },
              ]}
            />
          )}
        </div>
      )}
    </Modal>
  );
}
