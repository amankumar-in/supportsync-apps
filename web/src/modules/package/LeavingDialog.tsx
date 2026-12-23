// Before somebody loses their seat or their access: what they still have open, and who takes it.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Modal, Space, Typography } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { formatNumber } from '../../lib/format';
import { UserInput } from '../../platform/FieldInput';
import { act } from '../cards/data';
import { errorText } from '../imports/data';
import { Section } from '../../ui/Page';

interface Work { user_id: string; name: string; items: Array<{ key: string; label: string; path: string; n: number; can_move: boolean; advice: string | null }> }
interface Moved { moved: number; not_moved: Array<{ label: string; reason: string; n: number }>; still_open: Work['items'] }

export function LeavingDialog({ ids, how, membershipId, onClose, onDone }: { ids: string[]; how: 'seat' | 'access'; membershipId?: string; onClose: () => void; onDone: () => void }) {
  const { message } = App.useApp(); const client = useQueryClient(); const q = useQuery({ queryKey: ['seats', 'open-work', ids], queryFn: () => act<{ people: Work[] }>('list_open_work_of_staff', { user_ids: ids }) }); const [to, setTo] = useState<Record<string, string | undefined>>({}); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [stayed, setStayed] = useState<string[]>([]);
  const people = q.data?.people ?? []; const open = people.filter((p) => p.items.length);
  const hand = async (p: Work) => { setBusy(true); setProblem(null); try { const r = await act<Moved>('hand_over_staff_work', { from_user_id: p.user_id, to_user_id: to[p.user_id] }); setStayed(r.not_moved.map((x) => `${x.label} (${x.n}): ${x.reason}`)); void message.success(`${formatNumber(r.moved)} handed over`); await client.invalidateQueries({ queryKey: ['seats', 'open-work'] }); } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); } };
  const go = async () => { setBusy(true); setProblem(null); try { if (how === 'seat') await act('release_seats', { user_ids: ids, leave_open: true }); else await api(`/api/setup/users/${membershipId}`, { method: 'PATCH', json: { status: 'deactivated', leaveOpen: true } }); await client.invalidateQueries({ queryKey: ['seats'] }); void message.success(how === 'access' ? 'Access deactivated' : ids.length === 1 ? 'Seat released' : 'Seats released'); onDone(); } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); } };
  return (
    <Modal open title={how === 'access' ? `Deactivate ${people[0]?.name ?? ''}` : ids.length === 1 ? `Release the seat of ${people[0]?.name ?? ''}` : `Release ${ids.length} seats`} okText={`${how === 'access' ? 'Deactivate' : 'Release'}${open.length ? ' anyway' : ''}`} okButtonProps={{ danger: true, disabled: !q.data }} confirmLoading={busy} onOk={() => void go()} onCancel={onClose} width={640}>
      {(problem ?? q.error) && <Alert type="error" showIcon className="ss-gap-bottom" title={problem ?? errorText(q.error)} />}{stayed.length > 0 && <Alert type="warning" showIcon className="ss-gap-bottom" title="Not handed over" description={stayed.map((x) => <div key={x}>{x}</div>)} />}
      <Typography.Paragraph>{how === 'access' ? 'This signs the person out now and blocks sign-in.' : `${ids.length === 1 ? 'This person' : 'These people'} cannot work here without a seat.`} Records stay.{open.length > 0 && ' Work that is left goes to the supervisor, or to an administrator, as a task.'}</Typography.Paragraph>
      {open.map((p) => <Section key={p.user_id}   title={`Open work of ${p.name}`}>{p.items.map((x) => <div key={x.key}><a href={x.path}>{x.label}</a>: {formatNumber(x.n)}{x.advice && <div><Typography.Text type="secondary">{x.advice}</Typography.Text></div>}</div>)}{p.items.some((x) => x.can_move) && <Space.Compact className="ss-full ss-gap-top"><UserInput value={to[p.user_id]} onChange={(v) => setTo({ ...to, [p.user_id]: (v as string | undefined) ?? undefined })} placeholder="Hand over to" /><Button loading={busy} disabled={!to[p.user_id] || to[p.user_id] === p.user_id} onClick={() => void hand(p)}>Hand over</Button></Space.Compact>}</Section>)}
    </Modal>
  );
}
