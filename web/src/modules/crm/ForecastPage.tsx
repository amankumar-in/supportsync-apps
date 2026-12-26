// Partners › Forecast: what each person has won and expects to win in a month or quarter, against the quota. A row opens the opportunities behind it.
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Drawer, Form, Input, InputNumber, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router';
import { act } from '../../lib/act';
import { ApiError } from '../../lib/api';
import { formatDate, formatDateTime, formatDollars } from '../../lib/format';
import { isCompany, useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { recordPath } from '../../platform/FieldValue';
import { Choose, searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Facts, Head, Nothing, Notice, Page, Section, Status } from '../../ui/Page';
import '../../styles/crm.css';

interface Row { user_id: string | null; name: string | null; team_id: string | null; opportunities: number; closed: number; commit: number; best_case: number; pipeline: number; quota: number | null; forecast: number; adjusted: { amount: number; note: string | null; by: string | null; at: string } | null; may_manage: boolean }
interface Forecast { period: string; current: string; rows: Row[]; past_close_date: number; no_close_date: number; may_add: Array<{ id: string; name: string }> }
interface Detail { opportunities: Array<{ id: string; name: string; organization: string | null; stage: string; forecast: string | null; result: string; amount: number | null; close_date: string | null }>; entries: Array<{ kind: 'quota' | 'adjustment'; amount: number | null; note: string | null; by: string | null; at: string }> }

const isQuarter = (p: string) => p.includes('Q');
const nameOf = (p: string) => (isQuarter(p) ? `${p.slice(5)} ${p.slice(0, 4)}` : new Date(`${p}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }));
function step(p: string, by: 1 | -1): string {
  const size = isQuarter(p) ? 4 : 12; const at = Number(p.slice(0, 4)) * size + Number(p.slice(isQuarter(p) ? 6 : 5)) - 1 + by; const n = (at % size) + 1;
  return `${Math.floor(at / size)}-${isQuarter(p) ? `Q${n}` : String(n).padStart(2, '0')}`;
}
const other = (p: string) => (isQuarter(p) ? `${p.slice(0, 4)}-${String((Number(p[6]) - 1) * 3 + 1).padStart(2, '0')}` : `${p.slice(0, 4)}-Q${Math.floor((Number(p.slice(5)) - 1) / 3) + 1}`);
const share = (part: number, of: number | null) => (of ? `${Math.round((part / of) * 100)}% of quota` : null);

export function ForecastPage() {
  const { meta, can } = useMeta(); const [at, setAt] = useSearchParams(); const asked = at.get('period') ?? undefined; const by = at.get('by') === 'team' ? 'team' : 'owner'; const team = at.get('team');
  const go = (patch: Record<string, string | null>) => setAt((p) => { for (const [k, v] of Object.entries(patch)) if (v) p.set(k, v); else p.delete(k); return p; }, { replace: true });
  const [person, setPerson] = useState<Row | null>(null); const q = useQuery({ queryKey: ['forecast', asked ?? ''], queryFn: () => act<Forecast>('get_forecast', asked ? { period: asked } : {}), enabled: isCompany(meta) && can('opportunity.view'), placeholderData: keepPreviousData });
  if (!isCompany(meta)) return <Navigate to="/o/opportunity" replace />;
  if (!can('opportunity.view')) return <Page><Nothing title="You cannot open the forecast">Your role has no access to opportunities.</Nothing></Page>;
  if (q.isLoading) return <Page><Skeleton active /></Page>;
  if (!q.data) return <Page><Nothing title="The forecast could not load" action={<Button onClick={() => (asked ? go({ period: null }) : void q.refetch())}>Try again</Button>} /></Page>;
  const f = q.data; const quarter = isQuarter(f.period); const rows = f.rows.filter((r) => !team || r.team_id === team);
  const add = (list: Row[], name: string, id: string | null): Row => ({ user_id: id, name, team_id: id, opportunities: 0, adjusted: null, may_manage: false, ...(Object.fromEntries((['closed', 'commit', 'best_case', 'pipeline', 'forecast'] as const).map((k) => [k, list.reduce((s, r) => s + r[k], 0)])) as Pick<Row, 'closed' | 'commit' | 'best_case' | 'pipeline' | 'forecast'>), quota: list.some((r) => r.quota !== null) ? list.reduce((s, r) => s + (r.quota ?? 0), 0) : null });
  const teams = [...new Set(f.rows.map((r) => r.team_id))]; const teamName = (id: string | null) => meta.teams.find((t) => t.id === id)?.name ?? 'No team';
  const shown = by === 'team' ? teams.map((id) => add(f.rows.filter((r) => r.team_id === id), teamName(id), id)) : rows; const total = add(shown, 'Total', null);
  const money = (key: 'commit' | 'best_case' | 'pipeline', title: string) => ({ title, key, align: 'right' as const, render: (_: unknown, r: Row) => formatDollars(r[key]) });
  return (
    <Page>
      <Head title="Forecast" actions={f.may_add.length > 0 && by === 'owner' && <Select aria-label="Set quota" placeholder="Set quota for" value={null} showSearch={searchBox(f.may_add.length)} popupMatchSelectWidth={false} options={f.may_add.map((p) => ({ value: p.id, label: p.name }))} onChange={(id: string | null) => { const p = f.may_add.find((x) => x.id === id); if (p) setPerson({ ...add([], p.name, null), user_id: p.id, may_manage: true }); }} />} />
      <Notice of={[
        f.past_close_date > 0 && { tone: 'warn', title: `${f.past_close_date} open ${f.past_close_date === 1 ? 'opportunity is' : 'opportunities are'} past the close date`, action: <Link to="/o/opportunity?view=overdue">Update close dates</Link> },
        f.no_close_date > 0 && { tone: 'info', title: `${f.no_close_date} open ${f.no_close_date === 1 ? 'opportunity has' : 'opportunities have'} no close date and ${f.no_close_date === 1 ? 'is' : 'are'} not counted`, action: <Link to="/o/opportunity?view=undated">Add close dates</Link> },
      ]} />
      <div className="crm-bar">
        <span className="crm-step l-mid l-iflex l-g8"><Button icon={<Icon name="left" />} aria-label="Earlier" onClick={() => go({ period: step(f.period, -1) })} /><b>{nameOf(f.period)}</b><Button icon={<Icon name="right" />} aria-label="Later" onClick={() => go({ period: step(f.period, 1) })} /></span>
        <Choose view label="Period" value={quarter ? 'quarter' : 'month'} onChange={(v) => { if ((v === 'quarter') !== quarter) go({ period: other(f.period) }); }} options={[{ value: 'month', label: 'Month' }, { value: 'quarter', label: 'Quarter' }]} />
        {meta.teams.length > 0 && <Choose view label="Group by" value={by} onChange={(v) => go({ by: v === 'team' ? 'team' : null, team: null })} options={[{ value: 'owner', label: 'Owner' }, { value: 'team', label: 'Team' }]} />}
        {meta.teams.length > 0 && by === 'owner' && <Select aria-label="Team" value={team ?? ''} popupMatchSelectWidth={false} showSearch={searchBox(meta.teams.length + 1)} onChange={(v: string) => go({ team: v || null })} options={[{ value: '', label: 'All teams' }, ...meta.teams.map((t) => ({ value: t.id, label: t.name }))]} />}
      </div>
      {shown.length === 0 ? <Nothing title={`No opportunities close in ${nameOf(f.period)}`} /> : (
        <DataTable<Row>
          rowKey={(r) => r.user_id ?? 'none'} pagination={false} dataSource={shown} opens={by === 'team' ? { run: (r) => go({ by: null, team: r.team_id }) } : { run: (r) => { if (r.user_id) setPerson(r); } }}
          columns={[
            { title: by === 'team' ? 'Team' : 'Owner', key: 'name', render: (_, r) => <b>{r.name ?? 'No owner'}</b> },
            ...(quarter ? [{ title: 'Quota', key: 'quota', align: 'right' as const, render: (_: unknown, r: Row) => (r.quota === null ? '—' : formatDollars(r.quota)) }] : []),
            { title: 'Closed won', key: 'closed', align: 'right', render: (_, r) => <span className="crm-next">{formatDollars(r.closed)}{share(r.closed, r.quota) && <small>{share(r.closed, r.quota)}</small>}</span> },
            money('commit', 'Commit'), money('best_case', 'Best case'), money('pipeline', 'Pipeline'),
            { title: 'Forecast', key: 'forecast', align: 'right', render: (_, r) => <span className="crm-next"><b>{formatDollars(r.forecast)}</b>{r.adjusted && <small>Adjusted from {formatDollars(r.closed + r.commit)}</small>}</span> },
          ]}
          summary={() => shown.length > 1 && (
            <DataTable.Summary.Row>
              {[<b key="t">Total</b>, ...(quarter ? [total.quota === null ? '—' : formatDollars(total.quota)] : []), formatDollars(total.closed), formatDollars(total.commit), formatDollars(total.best_case), formatDollars(total.pipeline), <b key="f">{formatDollars(total.forecast)}</b>].map((cell, i) => <DataTable.Summary.Cell key={i} index={i} align={i ? 'right' : undefined}>{cell}</DataTable.Summary.Cell>)}
            </DataTable.Summary.Row>
          )}
        />
      )}
      {person && <PersonPanel key={person.user_id} row={person} period={f.period} onClose={() => setPerson(null)} />}
    </Page>
  );
}

interface Values { quota?: number | null; adjustment?: number | null; note?: string }
function PersonPanel({ row, period, onClose }: { row: Row; period: string; onClose: () => void }) {
  const { option } = useMeta(); const { message } = App.useApp(); const client = useQueryClient(); const [form] = Form.useForm<Values>(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const adjustment = Form.useWatch('adjustment', form);
  const q = useQuery({ queryKey: ['forecast-of', period, row.user_id], queryFn: () => act<Detail>('get_forecast_of', { period, user_id: row.user_id }) }); const d = q.data;
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); setProblem(null);
    try {
      // The adjustment first: it is the one that can be refused, and then nothing is saved.
      if ((v.adjustment ?? null) !== (row.adjusted?.amount ?? null) || (v.adjustment != null && (v.note ?? '') !== (row.adjusted?.note ?? ''))) await act('save_forecast_entry', { period, user_id: row.user_id, kind: 'adjustment', amount: v.adjustment ?? null, note: v.adjustment == null ? null : v.note });
      if ((v.quota ?? null) !== row.quota) await act('save_forecast_entry', { period, user_id: row.user_id, kind: 'quota', amount: v.quota ?? null });
      message.success('Forecast saved'); await client.invalidateQueries({ queryKey: ['forecast'] }); await client.invalidateQueries({ queryKey: ['forecast-of'] }); onClose();
    } catch (e) {
      if (e instanceof ApiError && e.fields.some((x) => x.path === 'note')) form.setFields([{ name: 'note', errors: [e.fields.find((x) => x.path === 'note')!.message] }]); else setProblem(e instanceof Error ? e.message : 'Could not save the forecast.');
    } finally { setBusy(false); }
  };
  return (
    <Drawer open size={640} title={`${row.name ?? 'Forecast'}, ${nameOf(period)}`} onClose={onClose} destroyOnHidden footer={<div className="ss-drawer-footer"><Button onClick={onClose}>{row.may_manage ? 'Cancel' : 'Close'}</Button>{row.may_manage && <Button type="primary" loading={busy} onClick={() => void save()}>Save forecast</Button>}</div>}>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      {row.may_manage ? (
        <Form form={form} layout="vertical" initialValues={{ quota: row.quota, adjustment: row.adjusted?.amount ?? null, note: row.adjusted?.note ?? '' }}>
          <div className="crm-two">
            <Form.Item name="quota" label="Quota"><InputNumber className="ss-full" min={0} max={999_999_999} precision={0} prefix="$" /></Form.Item>
            <Form.Item name="adjustment" label="Adjusted forecast"><InputNumber className="ss-full" min={0} max={999_999_999} precision={0} prefix="$" placeholder={String(Math.round(row.closed + row.commit))} /></Form.Item>
          </div>
          {adjustment != null && <Form.Item name="note" label="Reason" rules={[{ required: true, message: 'Reason is required.' }]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={500} /></Form.Item>}
        </Form>
      ) : <Facts items={[row.quota !== null && ['Quota', formatDollars(row.quota)], ['Forecast', formatDollars(row.forecast)], row.adjusted && ['Adjusted by', row.adjusted.by], row.adjusted?.note && ['Reason', row.adjusted.note]]} />}
      <Section title="Opportunities" count={d?.opportunities.length}>
        {q.isLoading ? <Skeleton active /> : !d ? <Nothing title="The opportunities could not load" action={<Button onClick={() => void q.refetch()}>Try again</Button>} /> : d.opportunities.length === 0 ? <Nothing title="No opportunities" /> : (
          <DataTable rowKey="id" size="small" pagination={false} dataSource={d.opportunities} opens={{ to: (o) => recordPath('opportunity', o.id) }} columns={[
            { title: 'Opportunity', key: 'name', render: (_, o) => <span className="crm-next"><b>{o.name}</b>{o.organization && <small>{o.organization}</small>}</span> },
            { title: 'Category', key: 'forecast', render: (_, o) => (o.result === 'won' ? <Status tone="good">Closed won</Status> : option('forecast_category', o.forecast)?.label ?? 'Pipeline') },
            { title: 'Close date', dataIndex: 'close_date', render: (v: string) => formatDate(v) }, { title: 'Amount', dataIndex: 'amount', align: 'right', render: (v: number | null) => (v === null ? '—' : formatDollars(v)) },
          ]} />
        )}
      </Section>
      {d && d.entries.length > 0 && (
        <Section title="History" count={d.entries.length}>
          <DataTable rowKey={(e) => `${e.kind}-${e.at}`} size="small" pagination={false} opens={null} dataSource={d.entries} columns={[
            { title: 'Change', key: 'what', render: (_, e) => <span className="crm-next"><b>{e.kind === 'quota' ? 'Quota' : 'Adjusted forecast'}</b>{e.note && <small>{e.note}</small>}</span> },
            { title: 'Amount', dataIndex: 'amount', align: 'right', render: (v: number | null) => (v === null ? 'Removed' : formatDollars(v)) }, { title: 'By', key: 'by', render: (_, e) => <span className="crm-next">{e.by}<small>{formatDateTime(e.at)}</small></span> },
          ]} />
        </Section>
      )}
    </Drawer>
  );
}
