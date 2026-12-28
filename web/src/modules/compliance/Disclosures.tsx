// The agency's disclosure log and the tries the sharing check stopped, and what the page of one entry adds.
// Precedent: Epic Release of Information (disclosure tracking) and MRO: one log, corrections as new entries.
import { States } from '../../platform/Views';
import { App, Button } from 'antd';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { act } from '../documents/api';
import { agencyToday, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { listRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { ObjectListPage } from '../../platform/ObjectListPage';
import { NewButton } from '../../ui/ListBar';
import { MoreActions, Notice, Status } from '../../ui/Page';
import { useSize } from '../../ui/size';
import { ComplianceFrame } from './Parts';
import { NewDisclosureDrawer } from '../clinical/consents/DisclosureLog';
import { useReload } from './ProgramActions';
import { StepDialog, type Dialog } from './StepDialog';
import type { Ask } from './types';

export function DisclosuresPage() {
  const { can } = useMeta(); const phone = useSize() === 'phone'; const navigate = useNavigate(); const [params] = useSearchParams(); const [adding, setAdding] = useState(false);
  const refused = can('compliance.manage') && can('disclosure_refusal.view'); const tab = refused && params.get('tab') === 'refused' ? 'refused' : 'log';
  return (
    <>
      <ComplianceFrame at="disclosures" actions={<>{can('report_release.view') && (phone ? <MoreActions items={[{ key: 'releases', label: 'Report releases', onClick: () => void navigate('/tasks?view=releases') }]} /> : <Button onClick={() => navigate('/tasks?view=releases')}>Report releases</Button>)}{can('disclosure.create') && <NewButton words="Log disclosure" onClick={() => setAdding(true)} />}</>}>
        {refused && <States value={tab} options={[{ value: 'log', label: 'Disclosures' }, { value: 'refused', label: 'Refused' }]} />}
        {tab === 'log' ? <ObjectListPage key="log" object="disclosure" embedded noCreate without={['categories', 'legal_basis', 'purpose', 'disclosed_by', ...(phone ? ['disclosed_at', 'recipient_name'] : [])]} /> : <ObjectListPage key="refused" object="disclosure_refusal" embedded noCreate onPhone={['member_id', 'recipient_name', 'tried_at', 'reason']} />}
      </ComplianceFrame>
      <NewDisclosureDrawer open={adding} onClose={() => setAdding(false)} />
    </>
  );
}

const day = (v: unknown) => (v ? String(v).slice(0, 10) : null);
export function DisclosureActions({ record: r }: { record: RecordRow }) {
  const { can, meta } = useMeta(); const { message } = App.useApp(); const reload = useReload(); const navigate = useNavigate(); const [dialog, setDialog] = useState<Dialog | null>(null); const newer = useNewer(r);
  const manages = can('compliance.manage'); if (r.voided || newer.data) return null;
  const delivery: Ask[] = [
    { key: 'outcome', label: 'Delivery', type: 'text', required: true, initial: r.delivery === 'failed' ? 'failed' : 'received', options: [{ value: 'received', label: 'Received' }, { value: 'failed', label: 'Failed' }] }, { key: 'on', label: 'Date', type: 'date', required: true, initial: agencyToday() }, { key: 'note', label: 'Comments', type: 'textarea', required: true, help: 'Who confirmed it, or why it failed.' },
  ];
  const mayDeliver = Boolean(r.delivery) && r.delivery !== 'received' && can('disclosure.create') && (manages || r.disclosed_by === meta.user.id);
  const deliver = mayDeliver && <Button data-saves onClick={() => setDialog({ label: 'Record delivery', asks: delivery, run: async (v) => { await act('record_disclosure_delivery', { disclosure_id: r.id, ...v }); await reload(); void message.success('Delivery recorded'); } })}>Record delivery</Button>;
  if (!manages) return deliver ? <>{deliver}{dialog && <StepDialog step={dialog} onClose={() => setDialog(null)} />}</> : null;
  const correct: Ask[] = [
    { key: 'kind', label: 'Correction', type: 'text', required: true, initial: 'details', options: [{ value: 'details', label: 'Change details' }, { value: 'error', label: 'Entered in error' }] }, { key: 'reason', label: 'Reason', type: 'textarea', required: true },
    ...([
      { key: 'recipient_name', label: 'Recipient', type: 'text', required: true, initial: r.recipient_name }, { key: 'recipient_state', label: 'Recipient state', type: 'picklist', picklist: 'us_state', initial: r.recipient_state }, { key: 'disclosed_at', label: 'Date and time', type: 'datetime', required: true, initial: r.disclosed_at },
      { key: 'purpose', label: 'Purpose', type: 'picklist', picklist: 'disclosure_purpose', required: true, initial: r.purpose }, { key: 'purpose_detail', label: 'Purpose details', type: 'text', initial: r.purpose_detail }, { key: 'categories', label: 'Information categories', type: 'multipicklist', picklist: 'disclosure_category', required: true, initial: r.categories },
      { key: 'route', label: 'Submission method', type: 'picklist', picklist: 'share_route', initial: r.route }, { key: 'description', label: 'Description', type: 'textarea', required: true, initial: r.description },
    ] as Ask[]).map((a) => ({ ...a, visibleWhen: { field: 'kind', in: ['details'] } })),
  ];
  const suspend: Ask[] = [
    { key: 'asked_by', label: 'Agency and official', type: 'text', required: true }, { key: 'form', label: 'Request', type: 'picklist', picklist: 'delay_form', required: true, initial: 'written' }, { key: 'stated_on', label: 'Request date', type: 'date', required: true, initial: agencyToday() },
    { key: 'until', label: 'Leave out until', type: 'date', required: true, help: 'A verbal request is valid for up to 30 days.' },
  ];
  const changed = (v: Record<string, unknown>) => Object.fromEntries(Object.entries(v).filter(([k, x]) => k !== 'kind' && (k === 'reason' || JSON.stringify(x ?? null) !== JSON.stringify(r[k] ?? null))));
  return (
    <>
      {deliver}
      {r.legal_basis === 'required_by_law' && (day(r.suspended_until) ?? '') < agencyToday() && <Button onClick={() => setDialog({ label: 'Leave out of accounting', asks: suspend, warning: 'Only when a law enforcement or oversight agency says that telling the member would impede its work (45 CFR 164.528).', run: async (v) => { await act('suspend_disclosure_accounting', { id: r.id, ...v }); await reload(); void message.success('Left out of the member’s accounting'); } })}>Leave out of accounting</Button>}
      <Button onClick={() => setDialog({ label: 'Correct entry', asks: correct, warning: 'This entry stays in the log. The correction is a new entry.', run: async (v) => { const made = await act<{ id: string }>('correct_disclosure', { id: r.id, ...(v.kind === 'error' ? { reason: v.reason, entered_in_error: true } : changed(v)) }); await reload(); void message.success('Entry corrected'); void navigate(`/o/disclosure/${made.id}`); } })}>Correct entry</Button>
      {dialog && <StepDialog step={dialog} onClose={() => setDialog(null)} />}
    </>
  );
}

/** The log's own column: what was shared and on which legal basis, and whether the entry was replaced, entered in error or is kept from the member for now.
 *  A phone row has this one line under the member's name, so it says to whom and when as well. */
export function useEntryStates(ids: string[]) {
  const { option } = useMeta(); const phone = useSize() === 'phone';
  const q = useQuery({ queryKey: ['records', 'disclosure', 'states', ids], enabled: ids.length > 0, queryFn: () => listRecords('disclosure', { filters: [{ field: 'corrects_id', op: 'in', value: ids }, { field: 'id', op: 'in', value: ids }], match: 'or', pageSize: 200 }) });
  const rows = q.data?.records ?? [];
  return (id: string) => {
    const r = rows.find((x) => x.id === id); if (!r) return null; const newer = rows.find((x) => x.corrects_id === id);
    const state = r.voided || newer?.voided ? <span className="cp-replaced"><Status tone="none">Entered in error</Status></span> : newer ? <span className="cp-replaced"><Status tone="none">Replaced</Status></span>
      : (day(r.suspended_until) ?? '') >= agencyToday() ? <Status tone="warn">Not shown to member</Status> : r.corrects_id ? <Status tone="none">Correction</Status> : null;
    const shared = ((r.categories as string[] | null) ?? []).map((v) => option('disclosure_category', v)?.label ?? v).join(', ') || 'Not recorded';
    const basis = option('disclosure_basis', r.legal_basis)?.label; const by = r._labels?.disclosed_by;
    return (
      <span className="cp-stack">
        {phone && <span>{String(r.recipient_name ?? '')}, {formatDate(r.disclosed_at)}</span>}
        <span>{shared}</span>{basis && <small>{basis}</small>}{by && <small>Disclosed by {by}</small>}{state}
      </span>
    );
  };
}

/** The entry that replaced this one, if any. */
const useNewer = (r: RecordRow) => useQuery({ queryKey: ['records', 'disclosure', 'corrects', r.id], queryFn: async () => (await listRecords('disclosure', { filters: [{ field: 'corrects_id', op: 'eq', value: r.id }], pageSize: 1 })).records[0] ?? null });
export function DisclosureNotice({ record: r }: { record: RecordRow }) {
  const newer = useNewer(r).data; const name = (r._labels as Record<string, string> | undefined)?.corrects_id;
  return <Notice of={[
    newer && { tone: 'warn', title: newer.voided ? 'Entered in error' : 'This entry was replaced', why: String(newer.correction ?? ''), action: <Link to={`/o/disclosure/${newer.id}`}>Open {String(newer.number)}</Link> },
    r.voided === true && { tone: 'warn', title: 'Entered in error', why: String(r.correction ?? '') },
    Boolean(r.corrects_id) && !r.voided && { tone: 'info', title: `Corrects ${name ?? 'an earlier entry'}`, why: String(r.correction ?? ''), action: <Link to={`/o/disclosure/${String(r.corrects_id)}`}>Open the earlier entry</Link> },
    (day(r.suspended_until) ?? '') >= agencyToday() && { tone: 'info', title: `Not shown to the member until ${formatDate(r.suspended_until)}`, why: `Requested by ${String(r.suspended_for ?? '')} on ${formatDate(r.suspended_stated_on)}, ${r.suspended_form === 'oral' ? 'spoken' : 'in writing'}.` },
  ]} />;
}
