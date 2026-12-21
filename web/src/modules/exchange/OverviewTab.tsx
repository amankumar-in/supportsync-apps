// Where things stand: work queues with their counts, expected files as one status table (screen-precedents.md,
// Health plan files: a clearinghouse-style file log with overdue as a row status), and the last files.
import { Alert, Button, Empty, Segmented, Skeleton, Table, Tag, Tooltip, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDate, formatDateTime } from '../../lib/format';
import { useOverview } from './data';
import { DIRECTION, errorText, period, plural, ProfileTag, StatusTag } from './shared';
import type { CalendarItem, FileRow } from './types';

type Go = (params: Record<string, string | null>) => void;
const STATE: Record<CalendarItem['state'], { label: string; color: string }> = {
  done: { label: 'Done', color: 'green' }, overdue: { label: 'Overdue', color: 'red' }, in_progress: { label: 'In progress', color: 'gold' }, due_today: { label: 'Due today', color: 'gold' }, upcoming: { label: 'Coming up', color: 'blue' },
};

/** Work queues with their counts beside the name (Gmail and Front side lists), not a row of counter tiles. */
function Queues({ counts, go }: { counts: Record<string, number>; go: Go }) {
  const queues: Array<{ key: string; title: string; hint: string; to: Record<string, string | null> }> = [
    { key: 'to_apply', title: 'Received, not applied', hint: 'Inbound files checked and waiting to be applied', to: { tab: 'log', status: 'checked' } },
    { key: 'review', title: 'Match review', hint: 'Rows that may match an existing member', to: { tab: 'review' } },
    { key: 'drafts', title: 'Drafts', hint: 'Outbound files not yet submitted for approval', to: { tab: 'send' } },
    { key: 'awaiting_approval', title: 'Waiting for approval', hint: 'Files a second person must approve', to: { tab: 'send' } },
    { key: 'to_send', title: 'Approved, not sent', hint: 'Files ready to make or send', to: { tab: 'send' } },
    { key: 'awaiting_plan', title: 'Sent, not confirmed', hint: 'Files the plan has not confirmed receiving', to: { tab: 'log', status: 'sent' } },
  ];
  return (
    <nav className="exch-queues" aria-label="Work queues">
      {queues.map((q) => {
        const n = counts[q.key] ?? 0;
        return (
          <Tooltip key={q.key} title={q.hint}>
            <button type="button" className={`exch-queue${n ? '' : ' is-empty'}`} onClick={() => go({ file: null, status: null, ...q.to })}>
              <span>{q.title}</span><span className="exch-queue-n" aria-label={`${n} ${n === 1 ? 'file' : 'files'}`}>{n}</span>
            </button>
          </Tooltip>
        );
      })}
    </nav>
  );
}

/** Expected files as one status table, like a clearinghouse file log: overdue is a row status, not a card. */
function Calendar({ items, today, go }: { items: CalendarItem[]; today: string; go: Go }) {
  const [show, setShow] = useState<'open' | 'all' | 'overdue'>('open');
  const isOpen = (i: CalendarItem) => i.state !== 'done' && (i.state === 'overdue' || i.due >= today);
  const overdue = items.filter((i) => i.state === 'overdue').length;
  // When no plan has confirmed its timing, say it once instead of on every row.
  const noneConfirmed = items.length > 0 && items.every((i) => !i.timingConfirmed);
  const shown = items.filter((i) => (show === 'all' ? true : show === 'overdue' ? i.state === 'overdue' : isOpen(i)));
  const act = (item: CalendarItem) => {
    if (item.file) return go({ tab: item.direction === 'inbound' ? 'receive' : 'send', file: item.file.id });
    if (item.direction === 'inbound') return go({ tab: 'receive', file: null, kind: item.kind, payer: item.payerId });
    return go({ tab: 'send', file: null, kind: item.kind, payer: item.payerId, from: item.periodStart, to: item.periodEnd });
  };
  return (
    <section aria-label="Expected files">
      <div className="exch-card-head">
        <Typography.Title level={5}>Expected files</Typography.Title>
        <Segmented value={show} onChange={(v) => setShow(v as typeof show)} options={[{ value: 'open', label: `To do ${items.filter(isOpen).length}` }, { value: 'overdue', label: `Overdue ${overdue}` }, { value: 'all', label: 'All (90 days)' }]} aria-label="Show" />
      </div>
      <Table<CalendarItem>
        rowKey="key" size="small" pagination={false} dataSource={shown} scroll={{ x: 820 }}
        rowClassName={(item) => (item.state === 'overdue' ? 'exch-row-late' : '')}
        locale={{ emptyText: !items.length ? 'No timing is set on any plan’s setup yet. Add when each file is expected in Plan setups.' : show === 'overdue' ? 'Nothing is overdue.' : 'Nothing is waiting.' }}
        columns={[
          { title: 'Due', dataIndex: 'due', width: 130, render: (v: string, i) => <><div>{formatDate(v)}</div><Typography.Text type="secondary" className="exch-small">{i.direction === 'inbound' ? 'expected' : i.windowStart ? `from ${formatDate(i.windowStart)}` : 'due'}</Typography.Text></> },
          { title: 'File', dataIndex: 'kindName', render: (v: string, i) => <><div>{v}</div><Typography.Text type="secondary" className="exch-small">{DIRECTION[i.direction]} · {i.label}{i.direction === 'outbound' && i.periodStart ? ` · covers ${period(i.periodStart, i.periodEnd)}` : ''}</Typography.Text></> },
          { title: 'Plan', dataIndex: 'payerName' },
          { title: 'Status', dataIndex: 'state', width: 240, render: (v: CalendarItem['state'], i) => <span className="exch-status"><Tag variant="filled" color={STATE[v].color}>{STATE[v].label}</Tag>{!i.timingConfirmed && !noneConfirmed && <Tooltip title="The plan has not confirmed when this file is due."><Tag variant="outlined" color="orange">Timing not confirmed</Tag></Tooltip>}{i.message && <Typography.Text type="secondary" className="exch-small">{i.message}</Typography.Text>}</span> },
          { title: <span className="ss-sr-only">Action</span>, key: 'act', width: 150, align: 'right', render: (_: unknown, i) => (i.file ? <Button size="small" onClick={() => act(i)}>Open {i.file.number}</Button> : i.state !== 'done' && <Button size="small" type={i.state === 'overdue' || i.state === 'due_today' ? 'primary' : 'default'} onClick={() => act(i)}>{i.direction === 'inbound' ? 'Receive it' : 'Prepare it'}</Button>) },
        ]}
      />
      {noneConfirmed && <Typography.Paragraph className="exch-muted ss-gap-top">No plan has confirmed when its files are due yet, so these dates follow the DHCS guidance and the agency’s setup.</Typography.Paragraph>}
      <Typography.Paragraph className="exch-muted">Business days are Monday to Friday. Public holidays are not taken out, because which holidays each plan observes is not known.</Typography.Paragraph>
    </section>
  );
}

export function OverviewTab({ go }: { go: Go }) {
  const overview = useOverview();
  if (overview.isLoading) return <Skeleton active paragraph={{ rows: 8 }} />;
  if (overview.error || !overview.data) return <Alert type="error" showIcon title="Could not load the overview" description={errorText(overview.error)} action={<Button onClick={() => void overview.refetch()}>Try again</Button>} />;
  const o = overview.data;
  return (
    <div className="exch-stack">
      {o.unconfirmed.length > 0 && (
        <Alert
          type="warning" showIcon title={`${plural(o.unconfirmed.length, 'plan has', 'plans have')} not confirmed the file layout`}
          description={<>The statewide DHCS layout stands in for {o.unconfirmed.map((u, i) => <span key={u.id}>{i > 0 && ', '}<Link to={`/exchange?tab=setup&profile=${u.id}`}>{u.payer_name}</Link></span>)}. Files can be checked and practice files made, but nothing can be sent to these plans until each confirms its layout.</>}
        />
      )}
      <Queues counts={o.counts} go={go} />
      <Calendar items={o.calendar} today={o.today} go={go} />
      <section aria-label="Last files">
        <div className="exch-card-head"><Typography.Title level={5}>Last files</Typography.Title><Button type="link" onClick={() => go({ tab: 'log', file: null })}>See the full log</Button></div>
        <Table<FileRow>
          rowKey="id" size="small" pagination={false} dataSource={o.recent} scroll={{ x: 760 }}
          locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No files yet. Receive a file from a plan, or prepare one to send." /> }}
          onRow={(record) => ({ onClick: () => go({ tab: record.kind === 'CUSTOM' ? 'log' : record.direction === 'inbound' ? 'receive' : 'send', file: record.id }), className: 'ss-clickable-row' })}
          columns={[
            { title: 'File', dataIndex: 'number', width: 110, render: (v: string, r) => <Button type="link" size="small" onClick={(e) => { e.stopPropagation(); go({ tab: r.kind === 'CUSTOM' ? 'log' : r.direction === 'inbound' ? 'receive' : 'send', file: r.id }); }}>{v}</Button> },
            { title: 'Kind', dataIndex: 'kind', render: (v: string, r) => <>{v === 'CUSTOM' ? 'Other file' : v} <span className="exch-muted">{DIRECTION[r.direction]}</span></> },
            { title: 'Plan', dataIndex: 'payer_name', render: (v: string | null, r) => <>{v ?? ''} {r.profile_status === 'not_confirmed' && <ProfileTag status="not_confirmed" />}</> },
            { title: 'Status', dataIndex: 'status', render: (v: string) => <StatusTag status={v} /> },
            { title: 'Rows', dataIndex: 'row_count', align: 'right', width: 70 },
            { title: 'Problems', dataIndex: 'error_count', align: 'right', width: 90, render: (v: number | null) => (v ? <Typography.Text type="danger">{v}</Typography.Text> : 0) },
            { title: 'When', dataIndex: 'created_at', width: 170, render: (v: string) => formatDateTime(v) },
          ]}
        />
      </section>
      <Alert type="info" showIcon title="What follows the State’s layout, and what does not" description={o.statewideNote} />
    </div>
  );
}
