// In the place Medicines of a member: their prescriptions with how each stands, renewing several at once, an agency order set, a pharmacy's request,
// the preferred pharmacies, and medication history from pharmacies.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Modal, Select } from 'antd';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { count, formatPhone } from '../../lib/format';
import { memberAddress } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { Rows, type RowItem } from '../../ui/Cards';
import { searchBox } from '../../ui/Choose';
import { MoreActions, Nothing, Panel } from '../../ui/Page';
import { line, Newest, Past, Quiet } from '../clinical/chart/kit';
import { RequestDialog, RxStatus } from './parts';
import { RxDrawer } from './RxDrawer';
import { act, problem, type MemberData, type RxRow } from './types';
import '../../styles/rx.css';

/** Those that wait for somebody here, and those that are not over. */
const WAITS = ['draft', 'pending', 'signed', 'error']; const LIVE = [...WAITS, 'sent', 'verified', 'printed', 'faxed', 'on_chart'];
interface Line { name: string; dose: string | null; frequency: string | null; prescriber: string | null; pharmacy: string | null; filled_on: string | null }
type Open = 'new' | 'renew' | 'set' | 'request' | 'pharmacy' | null;
const need = (label: string) => [{ required: true, message: `${label} is required.` }];

export function MemberRx({ member, medications }: { member: RecordRow; medications: RecordRow[] }) {
  const { can } = useMeta(); const { message } = App.useApp(); const navigate = useNavigate(); const [open, setOpen] = useState<Open>(null); const [lines, setLines] = useState<Line[] | null>(null);
  const memberId = String(member.id); const name = String(member._name ?? '');
  const q = useQuery({ queryKey: ['rx', 'member', memberId], queryFn: () => act<MemberData>('get_member_prescribing', { member_id: memberId }), enabled: can('prescription.view') });
  const d = q.data;
  if (!d) return q.error ? <Panel title="Prescriptions and pharmacy"><Nothing title="The prescriptions could not be loaded" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{problem(q.error)}</Nothing></Panel> : null;
  // With prescribing off, no pharmacy to choose from and nothing on file there is nothing to show here.
  if (!d.on && !d.rows.length && !d.pharmacies.length && !d.all_pharmacies.length) return null;
  const pharmacy = async (input: Record<string, unknown>) => { try { await act('save_member_pharmacy', { member_id: memberId, ...input }); await q.refetch(); } catch (e) { void message.error(problem(e)); } };
  const history = async () => { try { setLines((await act<{ lines: Line[] }>('request_medication_history', { member_id: memberId })).lines); } catch (e) { void message.error(problem(e)); } };
  const starts = d.on && d.can_prepare; const live = d.rows.filter((r) => LIVE.includes(String(r.status))); const past = d.rows.filter((r) => !live.includes(r)); const adds = d.all_pharmacies.length > 0;
  const items = starts ? [{ key: 'renew', label: 'Renew medications', onClick: () => setOpen('renew') }, { key: 'set', label: 'Add order set', onClick: () => setOpen('set') }, { key: 'request', label: 'Record pharmacy request', onClick: () => setOpen('request') }] : [];
  const row = (r: RxRow, next?: boolean): RowItem => ({ key: r.id, icon: 'file', tone: next ? 'coral' : 'none', next, to: `/prescriptions/${r.id}`, title: [r.name, r.strength].filter(Boolean).join(' '), note: line(r.directions, r.prescriber, r.refills != null && Number(r.refills) > 0 && count(Number(r.refills), 'refill')), end: <RxStatus value={r.status} /> });
  return (
    <>
      {(d.on || d.rows.length > 0) && <Panel title="Prescriptions" count={live.length || undefined} extra={starts && <span className="mhl-buttons"><Quiet onClick={() => setOpen('new')}>New prescription</Quiet><MoreActions label="More for prescriptions" items={items} /></span>}>
        {live.length > 0 ? <Newest label="Prescriptions" first={6} items={live.map((r) => row(r, WAITS.includes(String(r.status))))} /> : <p className="mhl-none">{past.length ? 'No prescription is open' : 'No prescriptions yet'}</p>}
        <Past label="Earlier prescriptions" words={`${past.length} canceled`} items={past.map((r) => row(r))} />
      </Panel>}
      <Panel title="Pharmacy" extra={adds && <Quiet onClick={() => setOpen('pharmacy')}>Add preferred pharmacy</Quiet>}>
        {!d.pharmacies.length ? <p className="mhl-none">No preferred pharmacy yet</p> : <Rows label="Preferred pharmacies" items={d.pharmacies.map((p) => ({ key: p.pharmacy_id, icon: 'shop', tone: p.is_primary ? 'coral' : 'none', title: p.name, note: line(p.is_primary && d.pharmacies.length > 1 && 'First choice', p.city, p.phone && <a key="t" href={`tel:${p.phone}`}>{formatPhone(p.phone)}</a>), actions: <MoreActions label={`Actions for ${p.name}`} items={[...(p.is_primary ? [] : [{ key: 'first', label: 'Make first choice', onClick: () => void pharmacy({ pharmacy_id: p.pharmacy_id, first: true }) }]), { key: 'remove', label: 'Remove pharmacy', danger: true, onClick: () => void pharmacy({ pharmacy_id: p.pharmacy_id, remove: true }) }]} /> }))} />}
        {d.on && <div className="mhl-said"><p><b>What pharmacies have given out</b><small>{!d.network_connected ? 'Not connected' : d.history_consent ? 'Consent on file' : 'Record the member’s consent first'}</small></p>{starts && d.network_connected && (d.history_consent ? <Button onClick={() => void history()}>Get medication history</Button> : can('consent.create') && <Link to={`${memberAddress(memberId, 'documents')}&add=consent`}><Button>Ask for consent</Button></Link>)}</div>}
      </Panel>
      {open === 'new' && <RxDrawer member={{ id: memberId, name }} onClose={() => setOpen(null)} onSaved={(id) => navigate(`/prescriptions/${id}`)} />}
      {open === 'request' && <RequestDialog member={memberId} prescribers={d.prescribers} onClose={() => { setOpen(null); void q.refetch(); }} />}
      {(open === 'renew' || open === 'set' || open === 'pharmacy') && <Ask kind={open} d={d} memberId={memberId} medications={medications} onClose={() => setOpen(null)} onDone={() => { setOpen(null); void q.refetch(); }} />}
      {lines && <History memberId={memberId} lines={lines} onClose={() => setLines(null)} />}
    </>
  );
}

function Ask({ kind, d, memberId, medications, onClose, onDone }: { kind: 'renew' | 'set' | 'pharmacy'; d: MemberData; memberId: string; medications: RecordRow[]; onClose: () => void; onDone: () => void }) {
  const [form] = Form.useForm(); const { message, modal } = App.useApp(); const [busy, setBusy] = useState(false); const [failed, setFailed] = useState<string | null>(null);
  const sets = useRecords('rx_favorite', { filters: [{ field: 'shared', op: 'eq', value: true }], pageSize: 500 }, kind === 'set');
  const names = [...new Set((sets.data?.records ?? []).map((f) => String(f.set_name ?? '')).filter(Boolean))];
  const title = kind === 'renew' ? 'Renew medications' : kind === 'set' ? 'Add order set' : 'Add preferred pharmacy';
  const ok = kind === 'renew' ? 'Prepare renewals' : kind === 'set' ? 'Add order set' : 'Add preferred pharmacy';
  const save = async (v: Record<string, unknown>) => {
    setBusy(true); setFailed(null);
    try {
      if (kind === 'renew') { const out = await act<{ prepared: RecordRow[]; without: string[] }>('renew_medications', { member_id: memberId, ...v }); void message.success(`${out.prepared.length} submitted for approval`); if (out.without.length) modal.info({ title: 'No earlier prescription to renew', content: `${out.without.join(', ')}. Write a new prescription.` }); }
      else if (kind === 'set') await act('prepare_order_set', { member_id: memberId, ...v });
      else await act('save_member_pharmacy', { member_id: memberId, ...v });
      onDone();
    } catch (e) { setFailed(problem(e)); } finally { setBusy(false); }
  };
  const prescriber = <Form.Item name="prescriber_id" label="Prescriber" rules={need('Prescriber')} validateStatus={failed ? 'error' : undefined} help={failed ?? undefined}><Select options={d.prescribers.map((p) => ({ value: p.id, label: p.name }))} /></Form.Item>;
  return (
    <Modal open title={title} okText={ok} okButtonProps={{ loading: busy }} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden>
      <Form form={form} layout="vertical" initialValues={{ prescriber_id: d.prescribers.length === 1 ? d.prescribers[0]!.id : undefined }} onFinish={(v) => void save(v as Record<string, unknown>)}>
        {kind === 'renew' && <><Form.Item name="medication_ids" label="Medications" rules={need('Medications')}><Select mode="multiple" optionFilterProp="label" options={medications.map((m) => ({ value: m.id, label: [m.name, m.dose].filter(Boolean).join(', ') }))} /></Form.Item>{prescriber}</>}
        {kind === 'set' && <><Form.Item name="set_name" label="Order set" rules={need('Order set')}><Select options={names.map((n) => ({ value: n, label: n }))} notFoundContent="No order sets" /></Form.Item>{prescriber}</>}
        {kind === 'pharmacy' && <Form.Item name="pharmacy_id" label="Pharmacy" rules={need('Pharmacy')} validateStatus={failed ? 'error' : undefined} help={failed ?? undefined}><Select showSearch={searchBox(d.all_pharmacies.length)} options={d.all_pharmacies.map((p) => ({ value: p.id, label: [p.name, p.city].filter(Boolean).join(', ') }))} /></Form.Item>}
      </Form>
    </Modal>
  );
}

/** Each line is added only when a person accepts it. */
function History({ memberId, lines, onClose }: { memberId: string; lines: Line[]; onClose: () => void }) {
  const { message } = App.useApp(); const [done, setDone] = useState<number[]>([]);
  const accept = async (line: Line, i: number) => { try { await act('accept_medication_history', { member_id: memberId, line }); setDone((x) => [...x, i]); } catch (e) { void message.error(problem(e)); } };
  return (
    <Modal open width={640} title="Medication history from pharmacies" footer={<Button onClick={onClose}>Close</Button>} onCancel={onClose} destroyOnHidden>
      <DataTable<Line & { i: number }> rowKey="i" dataSource={lines.map((l, i) => ({ ...l, i }))} opens={null} pagination={false} locale={{ emptyText: 'No medications in the history' }} columns={[
        { title: 'Medication', render: (_, r) => <strong>{[r.name, r.dose].filter(Boolean).join(', ')}</strong> }, { title: 'Prescriber', dataIndex: 'prescriber' }, { title: 'Pharmacy', dataIndex: 'pharmacy' },
        { title: 'Actions', align: 'right' as const, render: (_, r) => (done.includes(r.i) ? 'Added' : <Button onClick={() => void accept({ name: r.name, dose: r.dose, frequency: r.frequency, prescriber: r.prescriber, pharmacy: r.pharmacy, filled_on: r.filled_on }, r.i)}>Add to list</Button>) },
      ]} />
    </Modal>
  );
}
