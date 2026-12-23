// The safety check of a participant's contact details: staff ask the participant about each number, email and address on file, and record each answer. Follows the safe-contact
// form of victim-service case systems, where every contact detail has its own yes or no. Used on the county referral and on the roster of a group.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Form, Input, Modal, Skeleton } from 'antd';
import { useState } from 'react';
import { formatDate, formatPhone } from '../../lib/format';
import { Icon, type IconName } from '../../ui/Icon';
import { Choose } from '../../ui/Choose';
import { Nothing, Status } from '../../ui/Page';
import { act } from '../cards/data';
import type { Safety } from './types';

const ICON: Record<Safety['details'][number]['kind'], IconName> = { phone: 'phone', email: 'mail', address: 'place' };
export const shown = (d: { kind: string; value: string }) => (d.kind === 'phone' ? formatPhone(d.value) : d.value);
export const useSafety = (id: string, enabled = true) => useQuery({ queryKey: ['county', 'safety', id], queryFn: () => act<Safety>('show_safe_contact', { id }), enabled });

export function SafetyCheck({ id, name, onClose, onSaved }: { id: string; name?: string | null; onClose: () => void; onSaved?: () => void }) {
  const q = useSafety(id); const client = useQueryClient(); const { message } = App.useApp(); const [answers, setAnswers] = useState<Record<string, boolean>>({}); const [note, setNote] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const s = q.data; const left = s?.details.filter((d) => answers[d.key] === undefined).length ?? 0;
  const save = async () => {
    setBusy(true); setProblem(null);
    try { await act('confirm_safe_contact', { id, contacts: s!.details.map((d) => ({ key: d.key, safe: answers[d.key]! })), note: (note ?? s!.note ?? '').trim() || null }); await client.invalidateQueries({ queryKey: ['county'] }); void message.success('Check saved'); onSaved?.(); onClose(); }
    catch (e) { setProblem(e instanceof Error ? e.message : 'The check could not be saved. Try again.'); void q.refetch(); } finally { setBusy(false); }
  };
  return (
    <Modal open title="Record safety check" width={640} destroyOnHidden onCancel={onClose} okText="Save check" onOk={() => void save()} okButtonProps={{ disabled: !s || !s.details.length || left > 0, loading: busy }}>
      {q.isLoading ? <Skeleton active /> : !s ? <Nothing title="The contact details could not be loaded." action={<Button onClick={() => void q.refetch()}>Try again</Button>} /> : s.details.length === 0 ? <Nothing title="No contact details on file">Add a phone number, email or address to the member first.</Nothing> : (
        <Form layout="vertical">
          <p className="cy-lead">Ask {name ?? 'the participant'} about each one: is it safe to use?</p>
          <ul className="cy-safe">{s.details.map((d) => (
            <li key={d.key}><Icon name={ICON[d.kind]} /><span><b>{shown(d)}</b><small>{d.places.join(', ')}</small>{s.checked_on && (d.safe === null ? <Status tone="warn">New since the last check</Status> : <small>Last answer: {d.safe ? 'safe' : 'not safe'}</small>)}</span>
              <Choose label={`Safe to use ${shown(d)}`} value={answers[d.key] === undefined ? null : answers[d.key] ? 'yes' : 'no'} onChange={(v) => setAnswers({ ...answers, [d.key]: v === 'yes' })} options={[{ value: 'yes', label: 'Safe' }, { value: 'no', label: 'Not safe' }]} /></li>
          ))}</ul>
          <Form.Item label="What the participant asks for" htmlFor="cy-note" extra="The answers count for 30 days."><Input.TextArea id="cy-note" autoSize={{ minRows: 2, maxRows: 5 }} maxLength={300} placeholder="Call before 3 PM only" value={note ?? s.note ?? ''} onChange={(e) => setNote(e.target.value)} /></Form.Item>
          {problem && <Alert type="error" showIcon title={problem} />}
        </Form>
      )}
    </Modal>
  );
}

/** How each detail stands now. */
export function SafetyList({ s }: { s: Safety }) {
  return (
    <>
      <ul className="cy-safe is-read">{s.details.map((d) => <li key={d.key}><Icon name={ICON[d.kind]} /><span><b>{shown(d)}</b><small>{d.places.join(', ')}</small></span><Status tone={d.safe === null ? 'warn' : d.safe ? 'good' : 'bad'}>{d.safe === null ? 'Not checked' : d.safe ? 'Safe' : 'Do not use'}</Status></li>)}</ul>
      {s.note && <p className="cy-quote">{s.note}</p>}
      {s.checked_on && <p className="cy-by">Checked on {formatDate(s.checked_on)} by {s.checked_by}{!s.ended && s.valid_until ? `, valid until ${formatDate(s.valid_until)}` : ''}</p>}
    </>
  );
}
