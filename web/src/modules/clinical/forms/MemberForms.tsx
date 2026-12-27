// What was asked of one member, with its link and state, and the time points of forms that repeat.
import { handOver } from '../../../lib/handed';
import { App, Button, Modal } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { LeftOut } from '../../../platform/LeftOut';
import { api } from '../../../lib/api';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DataTable } from '../../../platform/DataTable';
import { MoreActions, Section, Status, type Tone } from '../../../ui/Page';
import { errorText, useClinical, type FormRow } from '../api';
import { AssignDrawer } from './Assign';
import { LinkBox, withQr, type Made } from './ResponseParts';

interface Item { kind: string; name: string; state: string; required: boolean; response_id?: string }
interface Assignment { id: string; number: string; name: string; status: string; due_date: string | null; sent_how: string; items: Item[] }
const ITEM: Record<string, [Tone, string]> = { done: ['good', 'Done'], waiting_signature: ['warn', 'Waiting for signature'], started: ['info', 'Started'], open: ['none', 'To do'], declined: ['bad', 'Declined'] };
const POINT: Record<string, [Tone, string]> = { done: ['good', 'Done'], due: ['warn', 'Due'], missed: ['bad', 'Missed'], upcoming: ['none', 'Upcoming'] };

export function MemberForms({ memberId, memberName, bare }: { memberId: string; memberName?: string; /** Only the button: nothing was asked yet, and the page has a heading of its own. */ bare?: boolean }) {
  const { can } = useMeta();
  const { message, modal } = App.useApp();
  const navigate = useNavigate();
  const [assigning, setAssigning] = useState(false);
  const [link, setLink] = useState<Made | null>(null);
  const q = useQuery({ queryKey: ['clinical', 'assignments', memberId], queryFn: () => api<{ today: string; assignments: Assignment[] }>(`/api/forms/assignments?memberId=${memberId}`), enabled: can('form_assignment.view') });
  if (!can('form_assignment.view')) return null;
  const give = async (a: Assignment, kiosk: boolean) => {
    try {
      const r = await api<{ path: string; code: string | null }>('/api/actions/create_assignment_link', { json: { assignment_id: a.id, kiosk } });
      if (kiosk) handOver(`${r.path}?kiosk=1`); else setLink(await withQr(r.path, r.code));
    } catch (e) { void message.error(errorText(e)); }
  };
  const cancel = (a: Assignment) => modal.confirm({ title: `Cancel ${a.name}?`, content: 'The link stops working, and unsubmitted forms are removed.', okText: 'Cancel forms', cancelText: 'Keep', okButtonProps: { danger: true }, onOk: () => api('/api/actions/cancel_form_assignment', { json: { assignment_id: a.id } }).then(() => q.refetch()).catch((e: unknown) => void message.error(errorText(e))) });
  if (bare) return <>{can('forms.assign') && <Button onClick={() => setAssigning(true)}>Assign forms</Button>}<AssignDrawer open={assigning} onClose={() => { setAssigning(false); void q.refetch(); }} memberId={memberId} memberName={memberName} /></>;
  return (
    <Section title="Assigned forms" extra={can('forms.assign') && <Button onClick={() => setAssigning(true)}>Assign forms</Button>}>
      <DataTable<Assignment> opens={null} rowKey="id" loading={q.isLoading} dataSource={q.data?.assignments ?? []} pagination={{ pageSize: 10, hideOnSinglePage: true }} locale={{ emptyText: q.isError ? 'Could not load assigned forms' : 'No assigned forms' }} cards={['Status', 'Forms']}
        columns={[
          { title: 'Name', key: 'name', render: (_, a) => <b>{a.name}</b> },
          { title: 'Forms', key: 'items', render: (_, a) => <ul className="cl-assigned">{a.items.map((i, k) => <li key={k}>{i.response_id && a.status !== 'cancelled' ? <a onClick={() => navigate(`/forms/responses/${i.response_id}`)}>{i.name}</a> : <span>{i.name}</span>}<Status tone={ITEM[i.state]?.[0] ?? 'none'}>{ITEM[i.state]?.[1] ?? i.state}</Status></li>)}</ul> },
          { title: 'Status', key: 'status', render: (_, a) => (a.status === 'done' ? <Status tone="good">Done</Status> : a.status === 'cancelled' ? <Status tone="none">Canceled</Status> : a.due_date && a.due_date < q.data!.today ? <Status tone="bad">Overdue</Status> : <Status tone="info">Open</Status>) },
          { title: 'Due', key: 'due', render: (_, a) => formatDate(a.due_date) },
          { title: 'How it was sent', key: 'sent', render: (_, a) => a.sent_how },
          { title: '', key: 'act', align: 'right', render: (_, a) => (a.status === 'open' && can('forms.assign') ? <MoreActions items={[{ key: 'link', label: 'Copy a link', onClick: () => void give(a, false) }, { key: 'kiosk', label: 'Fill in on this device', onClick: () => void give(a, true) }, { type: 'divider' }, { key: 'cancel', label: 'Cancel', danger: true, onClick: () => cancel(a) }]} /> : null) },
        ]} />
      <AssignDrawer open={assigning} onClose={() => { setAssigning(false); void q.refetch(); }} memberId={memberId} memberName={memberName} />
      <Modal title="Link to the forms" open={Boolean(link)} onCancel={() => setLink(null)} footer={<Button onClick={() => setLink(null)}>Close</Button>} destroyOnHidden>{link && <LinkBox made={link} />}</Modal>
      <TimePoints memberId={memberId} />
    </Section>
  );
}

function TimePoints({ memberId }: { memberId: string }) {
  const forms = useClinical<{ forms: Array<FormRow & { rules?: { schedule?: { points?: unknown[] } } }> }>(['forms', 'startable'], '/forms?status=published');
  const scheduled = (forms.data?.forms ?? []).filter((f) => f.rules?.schedule?.points?.length);
  return <>{scheduled.map((f) => <PointRow key={f.id} form={f} memberId={memberId} />)}</>;
}
function PointRow({ form, memberId }: { form: FormRow; memberId: string }) {
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ['clinical', 'grid', form.id, memberId], queryFn: () => api<{ rows: Array<{ episodeId: string; points: Array<{ label: string; due: string; state: string; responseId: string | null }> }> }>(`/api/forms/${form.id}/grid?memberId=${memberId}`) });
  if (!q.data?.rows.length) return null;
  return (
    <div className="cl-points">
      <b>{form.name}</b>
      <LeftOut />
      {q.data.rows.map((row) => <ol key={row.episodeId}>{row.points.map((p) => <li key={p.label}>{p.responseId ? <a onClick={() => navigate(`/forms/responses/${p.responseId}`)}>{p.label}</a> : <span>{p.label}</span>}<small>{formatDate(p.due)}</small><Status tone={POINT[p.state]?.[0] ?? 'none'}>{POINT[p.state]?.[1]}</Status></li>)}</ol>)}
    </div>
  );
}
