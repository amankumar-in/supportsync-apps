// The records gathered for a request. Everything is included unless a person decides otherwise; withholding needs a
// licensed reviewer and a legal ground (45 CFR 164.524(a)). Precedent: the release worklist in MRO and Epic Release of Information.
import { useQuery } from '@tanstack/react-query';
import { Button, Dropdown, Select } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { Icon } from '../../ui/Icon';
import { Status, type Tone } from '../../ui/Page';
import { StepDialog, type Dialog } from './StepDialog';
import type { Ask, CaseDetail, RequestItem } from './types';

const area = (key: string, label: string, required = true, help?: string): Ask => ({ key, label, type: 'textarea', required, help });
const waiting = (i: RequestItem) => Boolean(i.asked_by && !i.decided_at);
const GROUNDS = ['danger', 'other_person', 'representative_harm', 'minor_harm', 'psychotherapy_notes', 'legal_proceeding', 'confidential_source', 'other_law'];
/** Where a record stands on the request. */
const STATES: Array<{ key: string; label: string; tone: Tone; of: (i: RequestItem) => boolean }> = [
  { key: 'waiting', label: 'Waiting for reviewer', tone: 'warn', of: waiting }, { key: 'withheld', label: 'Withheld', tone: 'bad', of: (i) => i.state === 'withheld' }, { key: 'left_out', label: 'Left out', tone: 'none', of: (i) => i.state === 'left_out' },
  { key: 'hidden', label: 'Not for a representative', tone: 'none', of: (i) => i.state === 'hidden' }, { key: 'included', label: 'Included', tone: 'none', of: (i) => i.state === 'included' && !waiting(i) },
];

export function RequestItems({ detail, onDone }: { detail: CaseDetail; onDone: () => unknown }) {
  const { option, meta } = useMeta(); const forMember = detail.record.requester === 'member';
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [filter, setFilter] = useState('all');
  const reviewers = useQuery({ queryKey: ['compliance', 'reviewers'], queryFn: () => api<{ people: Array<{ id: string; name: string }> }>('/api/compliance/reviewers') });
  const r = detail.record; const items = detail.items ?? [];
  const open = ['gathering', 'review', 'ready'].includes(String(r.status));
  const outside = ['third_party', 'court'].includes(String(r.requester));
  const send = (i: RequestItem, action: string) => async (v: Record<string, unknown>) => { await api(`/api/compliance/records/${r.id}/items/${i.id}`, { json: { action, ...v } }); await onDone(); };
  const menu = (i: RequestItem) => {
    const out: Array<{ key: string; label: string; onClick: () => void }> = [];
    if (!open || i.state === 'hidden') return out;
    const add = (key: string, label: string, asks: Ask[], warning?: string) => out.push({ key, label, onClick: () => setDialog({ label, asks, warning, run: send(i, key) }) });
    if (i.state === 'left_out') add('include', 'Include', i.sensitive && outside ? [area('reason', 'How the release covers this record')] : /under 18|minor can agree/.test(i.state_reason ?? '') ? [area('reason', 'Why this person may have the record')] : []);
    if (i.state === 'included' && !waiting(i)) {
      if (r.requester !== 'member' || (r.scope as unknown[] | null)?.length || r.from_date || r.to_date) add('leave_out', 'Leave out', [area('reason', 'Reason')]);
      add('ask', 'Ask reviewer to withhold', [area('reason', 'Reason'), { key: 'reviewer', label: 'Licensed reviewer', type: 'user', required: true }]);
    }
    if (detail.can_review && !detail.license?.problem && i.asked_by !== meta.user.id) {
      if (waiting(i) || i.state === 'included') add('withhold', 'Withhold', [
        { key: 'ground', label: 'Legal ground', type: 'picklist', picklist: 'withhold_ground', required: true, choices: GROUNDS.filter((g) => r.requester === 'representative' || !['representative_harm', 'minor_harm'].includes(g)) },
        area('reason', 'Reason', true, 'For the file. The letter gives the ground in plain words, not this text.'), ...(detail.license?.number ? [] : [{ key: 'license', label: 'Your license number', type: 'text', required: true } as Ask]),
        ...(detail.info_blocking ? [{ key: 'exception', label: 'Information-blocking exception', type: 'picklist', picklist: 'sharing_exception' } as Ask] : []),
      ], forMember ? 'The member gets a letter that some records are not included.' : 'The requester gets a letter that some records are not included.');
      if (waiting(i) || i.state === 'withheld') add('keep', 'Include', [area('reason', 'Reason')]);
    }
    return out;
  };
  const why = (i: RequestItem) => waiting(i) ? `${i.asked_reason} Asked by ${i.asked_by_name}.` : i.state === 'withheld' ? [option('withhold_ground', i.ground_code)?.label, i.ground, `${i.reviewer_name}, license ${i.reviewer_license}`].filter(Boolean).map((x) => String(x).replace(/\.$/, '')).join('. ') : i.state_reason;
  const found = STATES.map((s) => ({ ...s, n: items.filter(s.of).length })).filter((s) => s.n > 0); const at = found.some((s) => s.key === filter) ? filter : 'all';
  const rows = at === 'all' ? items : items.filter(STATES.find((s) => s.key === at)!.of);
  return (
    <>
      {found.length > 1 && <div className="cp-bar"><Select value={at} onChange={setFilter} aria-label="Status" className="cp-filter" showSearch={false} options={[{ value: 'all', label: `All records, ${items.length}` }, ...found.map((s) => ({ value: s.key, label: `${s.label}, ${s.n}` }))]} /></div>}
      <DataTable<RequestItem> rowKey="id" dataSource={rows} opens={null} pagination={{ pageSize: 25, hideOnSinglePage: true }} cards={['Date', 'Section', 'Status']} locale={{ emptyText: 'No records' }} columns={[
        { title: 'Record', dataIndex: 'label', render: (v: string, i) => <div className="cp-record"><strong>{v}</strong>{i.sensitive && <> <Status tone="info">Restricted</Status></>}</div> },
        { title: 'Date', dataIndex: 'item_date', render: (v: string | null) => <span className="cp-day">{formatDate(v)}</span> }, { title: 'Section', dataIndex: 'section', render: (v: string) => option('records_section', v)?.label ?? v },
        { title: 'Status', render: (_, i) => { const s = STATES.find((x) => x.of(i))!; return <div className="cp-state"><Status tone={s.tone}>{s.key === 'waiting' && i.reviewer_name ? `Waiting for ${i.reviewer_name}` : s.label}</Status>{why(i) && <small>{why(i)}</small>}{i.second_decision && <small>Second review: {option('second_review_decision', i.second_decision)?.label}, {i.second_reviewer_name}</small>}</div>; } },
        { title: '', key: 'actions', width: 48, render: (_, i) => { const m = menu(i); return m.length ? <Dropdown trigger={['click']} menu={{ items: m }}><Button type="text" icon={<Icon name="more" />} aria-label={`Actions for ${i.label}`} /></Dropdown> : null; } },
      ]} />
      {dialog && <StepDialog step={{ ...dialog, asks: dialog.asks.map((a) => (a.key === 'reviewer' ? { ...a, people: reviewers.data?.people.map((p) => p.id) } : a)) }} onClose={() => setDialog(null)} />}
    </>
  );
}
