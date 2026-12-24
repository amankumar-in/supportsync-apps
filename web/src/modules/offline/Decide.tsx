// Entries that were written offline and could not be saved by themselves: the record changed meanwhile, a rule stopped them, or the person may no longer change the record and a supervisor decides.
// Only with a connection. Precedent: the conflict page of Notion.
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Form, Input, Modal, Skeleton } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { act } from '../../lib/act';
import { api, ApiError } from '../../lib/api';
import { formatDateTime, formatMinutes, formatTime } from '../../lib/format';
import { check, type Kind } from '../../lib/offline';
import { Facts, Section, Status } from '../../ui/Page';
import type { Answers, FormDefinition } from '../clinical/forms-eval';
import { FormRenderer } from '../clinical/FormRenderer';
import { useMeta } from '../../lib/meta';
import { KIND } from './data';

interface Row { id: string; kind: Kind; label: string; state: 'conflict' | 'held' | 'refused'; reason: string | null; author: string; mine: boolean; made_at: string; received_at: string; can_decide: boolean }
interface Item { id: string; kind: Kind; state: Row['state']; reason: string | null; data: Record<string, unknown> | null; member: { id: string; name: string } | null; made_at: string }

export function Decisions() {
  const q = useQuery({ queryKey: ['offline', 'items'], queryFn: () => act<{ items: Row[] }>('list_offline_items') }); const [open, setOpen] = useState<string | null>(null); const rows = q.data?.items ?? [];
  if (q.error) return <Section title="Needs a decision"><p className="of-none">Could not load.</p></Section>; if (!rows.length) return null;
  return (
    <Section title="Needs a decision" count={rows.length}>
      <ul className="of-rows">{rows.map((r) => {
        const words = <><b>{KIND[r.kind] ?? 'Entry'}{r.mine ? '' : `, ${r.author}`}</b><span>Written {formatDateTime(r.made_at)}</span><small>{r.reason}</small></>;
        return <li key={r.id}>{r.can_decide ? <button type="button" onClick={() => setOpen(r.id)}>{words}</button> : <div>{words}<Status tone="none">Waiting for a supervisor</Status></div>}</li>;
      })}</ul>
      {open && <DecideDialog id={open} onClose={() => { setOpen(null); void q.refetch(); void check(); }} />}
    </Section>
  );
}

function DecideDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ['offline', 'item', id], queryFn: () => act<Item>('get_offline_item', { id }), retry: false, staleTime: Infinity }); const { message } = App.useApp(); const [form] = Form.useForm(); const [leaving, setLeaving] = useState(false); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const item = q.data; const d = item?.data ?? {}; const over = item?.state === 'conflict' && Boolean(d.record_id || d.after_item);
  const finish = async (decision: 'save' | 'leave_out') => {
    const v = (await form.validateFields().catch(() => null)) as Record<string, string | undefined> | null; if (!v) return; setBusy(true); setProblem(null);
    const fixed = item!.kind === 'outreach' && decision === 'save' ? { ...d, comment: v.comment?.trim() || null, consent_exception: v.consent_exception?.trim() || null } : undefined;
    try { await act('decide_offline_item', { id, decision, ...(fixed ? { data: fixed } : {}), ...(decision === 'leave_out' ? { reason: v.reason } : {}) }); void message.success(decision === 'save' ? 'Entry saved' : 'Entry left out'); onClose(); }
    catch (e) { setBusy(false); const f = e instanceof ApiError ? e.fields.find((x) => x.path === 'consent_exception') : undefined; if (f) form.setFields([{ name: 'consent_exception', errors: [f.message] }]); else setProblem(e instanceof Error ? e.message : 'This could not be saved. Try again.'); }
  };
  return (
    <Modal open width={640} title={item ? KIND[item.kind] : 'Entry'} onCancel={onClose} destroyOnHidden footer={!item ? null : leaving ? [<Button key="back" onClick={() => setLeaving(false)}>Back</Button>, <Button key="out" danger type="primary" loading={busy} onClick={() => void finish('leave_out')}>Leave out</Button>]
      : [<Button key="out" onClick={() => setLeaving(true)}>Leave out</Button>, <Button key="save" type="primary" loading={busy} onClick={() => void finish('save')}>{over ? 'Replace current text' : 'Save entry'}</Button>]}>
      {q.isPending ? <Skeleton active /> : !item ? <Alert type="error" showIcon title={q.error instanceof Error ? q.error.message : 'Could not load.'} /> : (
        <Form form={form} layout="vertical" initialValues={{ comment: d.comment, consent_exception: d.consent_exception }}>
          <p className="of-why">{item.reason}{typeof d.record_id === 'string' && item.kind === 'note' && <> <Link to={`/notes/${d.record_id}`} onClick={onClose}>Open current note</Link></>}{typeof d.record_id === 'string' && item.kind === 'form' && <> <Link to={`/forms/responses/${d.record_id}`} onClick={onClose}>Open current form</Link></>}</p>
          {leaving ? <Form.Item name="reason" label="Reason" extra="What was written is deleted." rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={500} /></Form.Item> : <Written item={item} />}
          {problem && <Alert type="error" showIcon title={problem} />}
        </Form>)}
    </Modal>
  );
}

const TEXTS: Array<[string, string]> = [['narrative', 'Narrative'], ['member_response', 'Member response'], ['plan', 'Plan']];
function Written({ item }: { item: Item }) {
  const { option } = useMeta(); const d = item.data ?? {}; const patch = (d.patch ?? {}) as Record<string, unknown>; const formId = item.kind === 'form' ? String(d.form_id) : null;
  const def = useQuery({ queryKey: ['clinical', 'form', formId], queryFn: () => api<{ form: { draft?: FormDefinition | null } }>(`/api/clinical/forms/${formId}`), enabled: Boolean(formId), retry: false }).data; const known = def?.form.draft;
  if (item.kind === 'lead' || item.kind === 'contact' || item.kind === 'activity') {
    const said = [['Name', [d.first_name, d.last_name].filter(Boolean).join(' ')], ['Organization', d.company], ['Job title', d.job_title], ['Phone', d.phone], ['Email', d.email], ['Subject', d.subject], ['Notes', d.note ?? d.body]] as const;
    return <Facts items={[['Written', formatDateTime(item.made_at)], ...said.filter(([, v]) => v).map(([label, v]): [string, React.ReactNode] => [label, String(v)])]} />;
  }
  const who: [string, React.ReactNode] = ['Member', item.member?.name ?? 'Restricted']; const at: [string, React.ReactNode] = ['Written', formatDateTime(item.made_at)]; const content = (patch.content ?? {}) as Record<string, unknown>;
  if (item.kind === 'note') return <><Facts items={[who, at, typeof patch.start_time === 'string' && ['Time', [patch.start_time, patch.end_time].filter(Boolean).map((t) => formatTime(t)).join(' to ')]]} />{TEXTS.filter(([k]) => patch[k]).map(([k, label]) => <div key={k} className="of-text"><h3>{label}</h3><p>{String(patch[k])}</p></div>)}{Object.entries(content).filter(([, v]) => typeof v === 'string' && v).map(([k, v]) => <div key={k} className="of-text"><p>{String(v)}</p></div>)}</>;
  if (item.kind === 'photo') return <><Facts items={[who, at, Boolean(d.description) && ['Description', String(d.description)]]} /><img className="of-photo" src={`data:image/*;base64,${String(d.file ?? '')}`} alt={String(d.description ?? d.name ?? 'Photo')} /></>;
  if (item.kind === 'form') return <><Facts items={[who, at, ['Answers', Object.keys((d.answers as object | null) ?? {}).length]]} />{known && <FormRenderer def={known} answers={(d.answers ?? {}) as Answers} readOnly />}</>;
  return (
    <>
      <Facts items={[who, ['When', formatDateTime(d.attempted_at)], ['Method', option('outreach_method', String(d.method))?.label ?? 'Not recorded'], ['Outcome', option('outreach_outcome', String(d.outcome))?.label ?? 'Not recorded'], typeof d.minutes === 'number' && ['Time', formatMinutes(d.minutes)], Boolean(d.contact_used) && ['Contact used', String(d.contact_used)]]} />
      <Form.Item name="comment" label="Comment"><Input.TextArea autoSize={{ minRows: 2 }} maxLength={4000} /></Form.Item>
      <Form.Item name="consent_exception" label="Why this contact took place"><Input.TextArea autoSize={{ minRows: 1 }} maxLength={2000} /></Form.Item>
    </>
  );
}
