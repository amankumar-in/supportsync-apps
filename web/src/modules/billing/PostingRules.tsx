// How a payer's reason codes are posted, and whose remittances post by themselves. A rule is asked for with its source and used after a second person
// approves it. Precedent: posting rules by payer and adjustment code in the leading remittance automation products.
import { App, Button, Form, Input, Select } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { LookupInput } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import { MoreActions, Nothing, Page, Section, Status } from '../../ui/Page';
import { act } from '../cards/data';
import { saveSettings, useAll, useBillingRefresh, useSettings } from './data';
import { PaymentsFrame, States } from './PaymentsFrame';
import { ReasonInput } from './RemitManual';
import { SecondPerson } from './SecondPerson';
import { count, errorText, FormDialog, LoadError, NoAccess, ReasonModal, required, type ReasonRequest } from './shared';

type Action = 'contractual' | 'case_rate' | 'member' | 'denial' | 'ignore';
interface Rule { id: string; payer_id: string | null; payer: string | null; reason: string; meaning: string | null; action: Action; note: string; status: 'proposed' | 'approved' | 'returned' | 'ended'; asked_by: string; asked_at: string; decided_by: string | null; decided_at: string | null; decision_note: string | null; mine: boolean }
interface Rules { rules: Rule[]; can_ask: boolean; can_approve: boolean; alone: boolean }
const ACTIONS: Array<{ value: Action; label: string; note: string }> = [{ value: 'contractual', label: 'Contractual adjustment', note: 'Adjusted off the charge' }, { value: 'case_rate', label: 'Paid under the case rate', note: 'Adjusted off: another charge carries the payment' }, { value: 'member', label: 'Member or next payer owes it', note: 'Stays on the balance.' }, { value: 'denial', label: 'Denial', note: 'Goes to Denials and follow-up.' }, { value: 'ignore', label: 'Ignore', note: 'Nothing is posted for it. The amount stays on the balance.' }]; const words = (a: Action) => ACTIONS.find((x) => x.value === a)!.label;
const Tag = ({ r }: { r: Rule }) => (r.status === 'approved' ? <Status tone="good">In use</Status> : r.status === 'proposed' ? <Status tone="warn">To approve</Status> : <Status tone="none">{r.status === 'returned' ? 'Returned' : 'Ended'}</Status>);

export function PostingRules() {
  const { can } = useMeta(); const { message, modal } = App.useApp(); const refresh = useBillingRefresh(); const allowed = can('claim.view') || can('setup.agency'); const [params] = useSearchParams(); const tab = ['ended', 'automatic'].includes(params.get('tab') ?? '') ? params.get('tab')! : 'rules'; const [adding, setAdding] = useState(false); const [reason, setReason] = useState<ReasonRequest | null>(null);
  const q = useQuery({ queryKey: ['billing', 'posting-rules'], queryFn: () => act<Rules>('list_posting_rules', { ended: true }), enabled: allowed }); const all = q.data?.rules ?? []; const rows = all.filter((r) => (tab === 'ended') === ['ended', 'returned'].includes(r.status)); const waiting = all.filter((r) => r.status === 'proposed').length;
  if (!allowed) return <Page><NoAccess what="see posting rules" /></Page>;
  const about = (r: Rule) => `${r.reason} from ${r.payer ?? 'every payer'}: ${words(r.action).toLowerCase()}. Source: ${r.note}`; const run = async (name: string, input: Record<string, unknown>, said: string) => { await act(name, input); refresh(); message.success(said); };
  const approve = (r: Rule) => modal.confirm({ title: 'Approve this rule?', content: about(r), okText: 'Approve', onOk: async () => { try { await run('decide_posting_rule', { rule_id: r.id, approve: true }, 'Rule approved'); } catch (e) { message.error(errorText(e)); } } });
  const end = (r: Rule) => modal.confirm({ title: r.status === 'proposed' ? 'Withdraw this rule?' : 'End this rule?', content: r.status === 'proposed' ? undefined : 'Payments already posted with it don’t change.', okText: r.status === 'proposed' ? 'Take back' : 'End rule', okButtonProps: { danger: true }, onOk: async () => { try { await run('end_posting_rule', { rule_id: r.id }, r.status === 'proposed' ? 'Rule withdrawn' : 'Rule ended'); } catch (e) { message.error(errorText(e)); } } });
  const decides = (r: Rule) => r.status === 'proposed' && q.data?.can_approve && (!r.mine || q.data.alone);
  return (
    <PaymentsFrame actions={q.data?.can_ask && tab !== 'automatic' && <Button type="primary" onClick={() => setAdding(true)}>New rule</Button>}>
      <States value={tab as 'rules' | 'ended' | 'automatic'} options={[{ value: 'rules', label: 'Rules', count: waiting }, { value: 'ended', label: 'Ended' }, { value: 'automatic', label: 'Automatic posting' }]} />
      {tab === 'automatic' ? <Automatic /> : q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load posting rules" /> : (
        <DataTable<Rule> opens={null} rowKey="id" loading={q.isLoading} dataSource={rows} scroll={{ x: 'max-content' }} cards={['Payer', 'Posted as', 'Source', 'Status']} pagination={{ pageSize: 50, hideOnSinglePage: true, showTotal: (t) => count(t, 'rule') }} locale={{ emptyText: <Nothing sign="file" title={tab === 'ended' ? 'No ended rules' : 'No rules yet'} action={tab === 'rules' && q.data?.can_ask ? <Button onClick={() => setAdding(true)}>Write the first rule</Button> : undefined}>{tab === 'rules' ? 'A rule says how a payer’s reason code is posted: as an adjustment, a denial or a balance.' : undefined}</Nothing> }} columns={[
          { title: 'Reason code', key: 'r', render: (_, r) => <span className="bl-needs"><b className="bl-code">{r.reason}</b>{r.meaning && <span className="bl-under">{r.meaning}</span>}</span> }, { title: 'Payer', key: 'p', render: (_, r) => r.payer ?? 'Every payer' }, { title: 'Posted as', key: 'a', render: (_, r) => words(r.action) }, { title: 'Source', key: 's', render: (_, r) => <span className="bl-needs">{r.note}{r.decision_note && <span className="bl-under">{r.decided_by}: {r.decision_note}</span>}</span> },
          { title: 'Status', key: 't', render: (_, r) => <><Tag r={r} /><span className="bl-under">{r.decided_by && r.decided_at ? `${r.decided_by}, ${formatDate(r.decided_at)}` : `${r.asked_by}, ${formatDateTime(r.asked_at)}`}</span></> },
          ...(tab === 'rules' ? [{ title: '', key: 'x', render: (_: unknown, r: Rule) => <span className="l-mid l-iflex l-g8">{decides(r) && <Button data-saves size="small" onClick={() => approve(r)}>Approve</Button>}<MoreActions label={`Steps for ${r.reason}`} items={[...(decides(r) && !r.mine ? [{ key: 'b', label: 'Return', onClick: () => setReason({ title: 'Return this rule', okText: 'Return', about: about(r), onSubmit: (note) => run('decide_posting_rule', { rule_id: r.id, approve: false, note }, 'Rule returned') }) }] : []), ...((r.status === 'approved' ? q.data?.can_approve : q.data?.can_ask && (r.mine || q.data.can_approve)) ? [{ key: 'e', label: r.status === 'proposed' ? 'Take back' : 'End rule', danger: true, onClick: () => end(r) }] : [])]} /></span> }] : []),
        ]} />
      )}
      <ReasonModal request={reason} onClose={() => setReason(null)} />
      {adding && <FormDialog<{ payer_id?: string | null; reason: string; action: Action; note: string }> title="New posting rule" ok="Submit for approval" about="A second person must approve the rule before it applies." onClose={() => setAdding(false)} onSave={(v) => run('ask_posting_rule', { payer_id: v.payer_id ?? null, reason: v.reason, action: v.action, note: v.note.trim() }, 'Rule sent for approval')}><SecondPerson step="setup_change" />
        <Form.Item name="reason" label="Reason code" rules={[required('Reason code')]}><CodeField /></Form.Item><Form.Item name="payer_id" label="Payer" extra="Leave blank to apply the rule to all payers."><LookupInput object="payer" /></Form.Item>
        <Form.Item name="action" label="Posted as" rules={[required('Posted as')]}><Select placeholder="Select" options={ACTIONS} optionRender={(o) => <>{o.label}<span className="bl-under">{(o.data as { note: string }).note}</span></>} /></Form.Item>
        <Form.Item name="note" label="Source" extra="Where the payer states this, such as a contract, letter or remittance." rules={[required('Source')]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={500} /></Form.Item>
      </FormDialog>}
    </PaymentsFrame>
  );
}
const CodeField = ({ value, onChange }: { value?: string; onChange?: (v: string) => void }) => <ReasonInput label="Reason code" value={value ?? ''} onChange={(v) => onChange?.(v)} />;

type Way = 'default' | 'on' | 'off';
/** Which payers' matched lines are posted without a click. A line with a difference or without a charge always waits. */
function Automatic() {
  const { can } = useMeta(); const { message } = App.useApp(); const refresh = useBillingRefresh(); const settings = useSettings(); const payers = useAll('payer', { sort: [{ field: 'name', dir: 'asc' }] }, can('payer.view')); const [busy, setBusy] = useState(false); const s = settings.data?.settings; const edit = can('setup.agency');
  if (settings.error) return <LoadError error={settings.error} onRetry={() => void settings.refetch()} />;
  const save = async (changes: Parameters<typeof saveSettings>[0]) => { setBusy(true); try { await saveSettings(changes); await settings.refetch(); refresh(); message.success('Saved'); } catch (e) { message.error(errorText(e)); } finally { setBusy(false); } }; const own = s?.autoPostPayers ?? {};
  const set = (id: string, way: Way) => { const next = { ...own }; if (way === 'default') delete next[id]; else next[id] = way === 'on'; void save({ autoPostPayers: next }); };
  return (
    <>
      <Section title="Every payer"><div className="bl-row"><Choose label="Every payer" disabled={!edit || busy || !s} value={s?.autoPost ? 'on' : 'off'} onChange={(v) => void save({ autoPost: v === 'on' })} options={[{ value: 'off', label: 'Manual posting' }, { value: 'on', label: 'Automatic posting' }]} /></div><p className="bl-under">Lines with a difference, uncertainty, or no charge always require review.</p></Section>
      <Section title="Payers with custom rules">
        <DataTable scroll={{ x: 'max-content' }} opens={null} rowKey="id" loading={payers.isLoading || !s} dataSource={payers.data ?? []} pagination={{ pageSize: 50, hideOnSinglePage: true }} cards={['Remittances']} locale={{ emptyText: <Nothing title="No payers" /> }} columns={[{ title: 'Payer', key: 'n', render: (_, r) => <b>{String(r._name ?? r.name)}</b> }, { title: 'Remittances', key: 'w', render: (_, r) => <Select<Way> className="bl-filter" aria-label={`Remittances of ${String(r._name ?? r.name)}`} disabled={!edit || busy} value={own[r.id] === undefined ? 'default' : own[r.id] ? 'on' : 'off'} onChange={(v) => set(r.id, v)} options={[{ value: 'default', label: 'Same as default' }, { value: 'off', label: 'Manual posting' }, { value: 'on', label: 'Automatic posting' }]} /> }]} />
      </Section>
    </>
  );
}
