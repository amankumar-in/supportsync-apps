// Where things stand: what needs doing, the calendar of expected files, and the last runs.
import { Alert, Button, Empty, Segmented, Skeleton, Statistic, Table, Tag, Typography } from 'antd';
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

function Tiles({ counts, go }: { counts: Record<string, number>; go: Go }) {
  const tiles: Array<{ key: string; title: string; hint: string; tone?: string; to: Record<string, string | null> }> = [
    { key: 'overdue', title: 'Overdue', hint: 'expected files past their date', tone: counts.overdue ? 'bad' : undefined, to: { tab: 'overview' } },
    { key: 'to_apply', title: 'Received, not applied', hint: 'files from a plan waiting to be applied', tone: counts.to_apply ? 'warn' : undefined, to: { tab: 'log', status: 'checked' } },
    { key: 'review', title: 'Need a person to match', hint: 'rows that might be an existing member', tone: counts.review ? 'warn' : undefined, to: { tab: 'review' } },
    { key: 'drafts', title: 'Being prepared', hint: 'files for a plan not yet sent for approval', to: { tab: 'send' } },
    { key: 'awaiting_approval', title: 'Waiting for approval', hint: 'files a second person must approve', tone: counts.awaiting_approval ? 'warn' : undefined, to: { tab: 'send' } },
    { key: 'to_send', title: 'Approved, not sent', hint: 'files ready to make or send', tone: counts.to_send ? 'warn' : undefined, to: { tab: 'send' } },
    { key: 'awaiting_plan', title: 'Sent, not confirmed', hint: 'files the plan has not confirmed receiving', to: { tab: 'log', status: 'sent' } },
  ];
  return (
    <div className="exch-tiles">
      {tiles.map((t) => (
        <button type="button" key={t.key} className="exch-tile exch-tile-button" onClick={() => go({ file: null, status: null, ...t.to })} aria-label={`${t.title}: ${counts[t.key] ?? 0}. ${t.hint}.`}>
          <Statistic title={t.title} value={counts[t.key] ?? 0} className={t.tone ? `exch-tile-${t.tone}` : undefined} />
          <span className="exch-tile-hint">{t.hint}</span>
        </button>
      ))}
    </div>
  );
}

function Calendar({ items, today, go }: { items: CalendarItem[]; today: string; go: Go }) {
  const [show, setShow] = useState<'open' | 'all' | 'overdue'>('open');
  const shown = items.filter((i) => (show === 'all' ? true : show === 'overdue' ? i.state === 'overdue' : i.state !== 'done' && (i.state === 'overdue' || i.due >= today)));
  const act = (item: CalendarItem) => {
    if (item.file) return go({ tab: item.direction === 'inbound' ? 'receive' : 'send', file: item.file.id });
    if (item.direction === 'inbound') return go({ tab: 'receive', file: null, kind: item.kind, payer: item.payerId });
    return go({ tab: 'send', file: null, kind: item.kind, payer: item.payerId, from: item.periodStart, to: item.periodEnd });
  };
  return (
    <section aria-label="Calendar of expected files">
      <div className="exch-card-head">
        <Typography.Title level={5}>Expected files</Typography.Title>
        <Segmented value={show} onChange={(v) => setShow(v as typeof show)} options={[{ value: 'open', label: 'To do' }, { value: 'overdue', label: 'Overdue' }, { value: 'all', label: 'All (90 days)' }]} />
      </div>
      {!items.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No timing is set on any plan’s setup yet. Add when each file is expected in Plan setups." />}
      {items.length > 0 && !shown.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={show === 'overdue' ? 'Nothing is overdue.' : 'Nothing is waiting.'} />}
      <ul className="exch-cal">
        {shown.map((item) => (
          <li key={item.key} className={`exch-cal-item exch-cal-${item.state}`}>
            <div className="exch-cal-date">{formatDate(item.due)}<span>{item.direction === 'inbound' ? 'expected' : item.windowStart ? `from ${formatDate(item.windowStart)}` : 'due'}</span></div>
            <div className="exch-cal-main">
              <div className="exch-cal-title">{item.kindName}<Tag variant="filled" color={STATE[item.state].color}>{STATE[item.state].label}</Tag>{!item.timingConfirmed && <Tag variant="outlined" color="orange">Timing not confirmed</Tag>}</div>
              <div className="exch-cal-sub">{DIRECTION[item.direction]} · {item.payerName} · {item.label}{item.direction === 'outbound' && item.periodStart ? ` · covers ${period(item.periodStart, item.periodEnd)}` : ''}</div>
              {item.message && <div className="exch-cal-sub"><Typography.Text type="danger">{item.message}</Typography.Text></div>}
            </div>
            <div className="exch-cal-action">
              {item.file ? <Button size="small" onClick={() => act(item)}>Open {item.file.number}</Button> : item.state !== 'done' && <Button size="small" type={item.state === 'overdue' || item.state === 'due_today' ? 'primary' : 'default'} onClick={() => act(item)}>{item.direction === 'inbound' ? 'Receive it' : 'Prepare it'}</Button>}
            </div>
          </li>
        ))}
      </ul>
      <Typography.Paragraph className="exch-muted ss-gap-top">Business days are Monday to Friday. Public holidays are not taken out, because which holidays each plan observes is not known.</Typography.Paragraph>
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
      <Tiles counts={o.counts} go={go} />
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
