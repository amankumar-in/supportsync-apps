// A child who needs a home: which homes can take them and why, and the log of who was asked. Precedent: Binti's matching screen.
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Space, Switch, Tag } from 'antd';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { api } from '../../lib/api';
import { LoadError } from '../clinical/shared';
import { agencyToday, formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { FieldValue } from '../../platform/FieldValue';
import { Notice } from '../../ui/Page';
import { StepDialog, type Dialog } from '../compliance/StepDialog';
import type { Ask } from '../compliance/types';
import { CaseFrame, Side, StatusTag } from './CaseFrame';
import { PATHS, type Match, type Offer } from './types';

function Matches({ id, canAsk, manages, asked }: { id: string; canAsk: boolean; manages: boolean; asked: Offer[] }) {
  const { option } = useMeta(); const { message } = App.useApp(); const [all, setAll] = useState(false); const [dialog, setDialog] = useState<Dialog | null>(null);
  const q = useQuery({ queryKey: ['foster', 'matches', id], queryFn: () => api<{ matches: Match[] }>(`/api/foster/requests/${id}/matches`) });
  const rows = q.data?.matches ?? []; const possible = rows.filter((m) => !m.stops.length); const waiting = new Set(asked.filter((o) => ['asked', 'accepted'].includes(o.status)).map((o) => o.home_id));
  /** Why no home is offered: the reasons that hold the most homes back, or that there is no home at all. */
  const why = [...rows.flatMap((m) => m.stops).reduce((n, x) => n.set(x, (n.get(x) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1]).slice(0, 3);
  const none = <div className="fc-none"><strong>{rows.length ? 'No home can take the child now' : 'No homes on file'}</strong>{why.map(([x, n]) => <div key={x}>{x}: {n} {n === 1 ? 'home' : 'homes'}</div>)}<Link to={rows.length ? '/foster-care?tab=homes' : '/foster-care?tab=homes&new=1'}>{rows.length ? 'Open homes' : 'Add a home'}</Link></div>;
  const ask = (m: Match) => setDialog({ label: `Contact ${m.name}`, warning: m.conflicts.length ? `Does not match: ${m.conflicts.join('; ')}.` : null, asks: [{ key: 'reason', label: m.conflicts.length ? 'Reason for asking this home' : 'Note', type: 'textarea', required: m.conflicts.length > 0 }], run: async (v) => { await api(`/api/foster/requests/${id}/ask`, { json: { home_id: m.home_id, reason: v.reason ?? null } }); void message.success(`${m.name} added to calls`); } });
  // A home that does not match stands apart, and asking it says so on the button.
  const listed = all ? rows : possible; const matching = listed.filter((m) => !m.stops.length && !m.conflicts.length); const other = listed.filter((m) => m.stops.length || m.conflicts.length);
  const table = (data: Match[]) => <DataTable<Match> rowKey="home_id" loading={q.isLoading} dataSource={data} opens={{ to: (m) => `${PATHS.foster_home}/${m.home_id}` }} pagination={{ pageSize: 25, hideOnSinglePage: true }} cards={['How it fits']} locale={{ emptyText: none }} columns={[
    { title: 'Home', dataIndex: 'name', render: (v: string, m) => <><strong>{v}</strong><div className="l-quiet l-small">{[m.county ? option('county_ca', m.county)?.label ?? m.county : null, `${m.open_beds} open ${m.open_beds === 1 ? 'bed' : 'beds'}`].filter(Boolean).join(' · ')}</div></> },
    { title: 'How it fits', render: (_, m) => <div className="fc-tags">{m.stops.map((x) => <Tag key={x} color="red">{x}</Tag>)}{m.conflicts.map((x) => <Tag key={x} color="gold">{x}</Tag>)}{m.fits.map((x) => <Tag key={x} color="green">{x}</Tag>)}{!m.stops.length && !m.conflicts.length && !m.fits.length && <span className="l-quiet">Nothing on file for or against</span>}</div> },
    ...(canAsk ? [{ key: 'ask', align: 'right' as const, render: (_: unknown, m: Match) => (m.stops.length ? null : waiting.has(m.home_id) ? (asked.some((o) => o.home_id === m.home_id && o.status === 'accepted') ? <Tag color="green">Accepted</Tag> : <Space><Tag>Asked</Tag><Link to="?tab=calls">Record the answer</Link></Space>) : <Button size="small" disabled={m.conflicts.length > 0 && !manages} title={m.conflicts.length > 0 && !manages ? 'A supervisor must approve a home that doesn’t match.' : undefined} onClick={() => ask(m)}>{m.conflicts.length ? 'Ask anyway' : 'Send request'}</Button>) }] : []),
  ]} />;
  if (q.error) return <LoadError error={q.error} onRetry={() => void q.refetch()} />;
  return (
    <>
      {rows.length > possible.length && <div className="cp-bar"><label className="cp-inline"><Switch size="small" checked={all} onChange={setAll} /> Show homes that cannot take the child ({rows.length - possible.length})</label></div>}
      {!matching.length && other.length > 0 && <Notice of={[{ tone: 'warn', title: 'No home on file matches this request', why: manages ? 'Ask one of these only with your reason, or add a home that matches.' : 'A supervisor must decide on any of these.' }]} />}
      {(matching.length > 0 || !other.length) && table(matching)}
      {matching.length > 0 && other.length > 0 && <h3 className="ss-gap-top">Do not match this request</h3>}
      {other.length > 0 && table(other)}
      {dialog && <StepDialog step={dialog} onClose={() => setDialog(null)} />}
    </>
  );
}

function Calls({ offers, open, canEdit }: { offers: Offer[]; open: boolean; canEdit: boolean }) {
  const { option } = useMeta(); const { message } = App.useApp(); const [dialog, setDialog] = useState<Dialog | null>(null);
  const answer = (o: Offer, status: string, label: string, asks: Ask[]) => setDialog({ label: `${label}: ${o.home}`, asks, run: async (v) => { await api(`/api/foster/offers/${o.id}/answer`, { json: { ...v, status } }); void message.success('Answer saved'); } });
  const note: Ask = { key: 'note', label: 'Note', type: 'textarea' };
  return (
    <>
      <DataTable<Offer> rowKey="id" size="small" dataSource={offers} opens={null} pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No calls' }} columns={[
        { title: 'Home', render: (_, o) => <Link to={`${PATHS.foster_home}/${o.home_id}`}><strong>{o.home}</strong></Link> }, { title: 'Asked', dataIndex: 'asked_at', render: (v: string) => formatDateTime(v) }, { title: 'Requested by', dataIndex: 'asked_by_name' },
        { title: 'Answer', dataIndex: 'status', render: (v: string, o) => <><StatusTag list="foster_offer_status" value={v} />{o.decline_reason && <div className="l-faint l-tiny">{option('foster_decline_reason', o.decline_reason)?.label ?? o.decline_reason}</div>}</> },
        { title: 'Note', render: (_, o) => { const words = [o.conflicts && `Did not match: ${o.conflicts.split('\n').join('; ')}.`, o.override_reason, o.note].filter(Boolean).join(' '); return words ? <div className="fc-note">{words}</div> : null; } },
        ...(open && canEdit ? [{ key: 'do', fixed: 'right' as const, render: (_: unknown, o: Offer) => (o.status === 'asked' ? <Space><Button size="small" onClick={() => answer(o, 'accepted', 'Accept', [note])}>Accept</Button><Button size="small" onClick={() => answer(o, 'declined', 'Decline', [{ key: 'decline_reason', label: 'Decline reason', type: 'picklist', picklist: 'foster_decline_reason', required: true }, note])}>Decline</Button></Space> : o.status === 'accepted' ? <Button size="small" onClick={() => answer(o, 'withdrawn', 'Withdraw', [note])}>Withdraw</Button> : null) }] : []),
      ]} />
      {dialog && <StepDialog step={dialog} onClose={() => setDialog(null)} />}
    </>
  );
}

export function RequestPage() {
  const { id } = useParams(); const { can, object, personName } = useMeta(); const field = (k: string) => object('foster_request')!.fields.find((f) => f.key === k)!;
  return (
    <CaseFrame object="foster_request" back="/foster-care?tab=requests">{(d) => {
      const r = d.record; const open = ['open', 'accepted'].includes(String(r.status)); const offers = d.offers ?? [];
      return {
        title: d.child?.name ? `${d.child.name}${d.child.age === null ? '' : `, age ${d.child.age}`}` : undefined,
        sub: open && r.urgency === 'emergency' ? `Emergency${r.needed_by ? `, needed ${formatDate(r.needed_by)}` : ''}` : null,
        banner: d.placement ? <Alert type="info" showIcon className="ss-gap-bottom" title={<>Placed: <Link to={`${PATHS.foster_placement}/${d.placement.id}`}>{d.placement.number}</Link></>} /> : null,
        tabs: [...(open ? [{ key: 'matches', label: 'Matches', children: <Matches id={id!} canAsk={r.status === 'open' && can('foster_request.edit')} manages={d.manages} asked={offers} /> }] : []), { key: 'calls', label: `Calls${offers.length ? ` (${offers.length})` : ''}`, children: <Calls offers={offers} open={open} canEdit={can('foster_request.edit')} /> }],
        side: <>
          <Side label="Member"><FieldValue field={field('member_id')} record={r} /></Side>
          <Side label="Needed by">{r.needed_by ? <>{formatDate(r.needed_by)} {open && String(r.needed_by).slice(0, 10) < agencyToday() && <Tag color="red">Overdue</Tag>}</> : null}</Side>
          <Side label="Urgency"><FieldValue field={field('urgency')} record={r} /></Side>
          <Side label="Placement agency"><FieldValue field={field('placing_agency_id')} record={r} /></Side>
          <Side label="Moving from">{d.from ? <Link to={`${PATHS.foster_placement}/${d.from.id}`}>{d.from.number}</Link> : null}</Side>
          <Side label="Social worker">{personName(r.worker_id)}</Side>
        </>,
      };
    }}</CaseFrame>
  );
}
