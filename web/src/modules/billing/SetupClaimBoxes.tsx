// Which value stands in a box of the claim, by payer, kind of claim and payer order (CUST-183). A box that is not listed holds its usual value.
// Precedent: the insurance setup of the leading practice systems, where a payer's own numbers are placed box by box for primary and secondary claims.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Form, Input, Select } from 'antd';
import { PartTabs } from '../../platform/Views';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { act } from '../../lib/act';
import { agencyToday } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { DateInput, LookupInput, DateSince } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Count, Nothing } from '../../ui/Page';
import { useBillingRefresh } from './data';
import { count, errorText, LoadError, required } from './shared';
import { endAfterStart } from './SetupFeeSchedule';
import { periodOf, type Period } from './setupData';
import { datesOf, PanelForm, SetupPage } from './setupShared';

type Option = { value: string; label: string };
interface Rule { id: string; payer_id: string; payer: string; claim_type: 'professional' | 'institutional'; payer_order: string; box: string; label: string; source: string; source_label: string; fixed: string | null; qualifier: string | null; needed: boolean; from: string; to: string | null }
interface Boxes { can_change: boolean; boxes: Array<{ type: string; box: string; label: string; max: number; ids: Option[]; file: boolean }>; sources: Option[]; orders: Option[]; rules: Rule[] }
interface BoxForm { payer_id: string; claim_type: string; payer_order: string; box: string; source: string; fixed?: string | null; qualifier?: string | null; needed?: boolean; effective_from: string; effective_to?: string | null }
const FORMS: Record<string, string> = { professional: 'Professional (CMS-1500)', institutional: 'Institutional (UB-04)' };
const dated = (r: Rule) => ({ effective_from: r.from, effective_to: r.to });
const TABS: Array<[Period, string, string]> = [['current', 'In effect', 'No claim box rules'], ['future', 'Starting later', 'No claim box rules that start later'], ['ended', 'Ended', 'No ended claim boxes']];

export function SetupClaimBoxes() {
  const { message, modal } = App.useApp(); const refresh = useBillingRefresh(); const [params, setParams] = useSearchParams(); const [form, setForm] = useState<Rule | 'new' | null>(null); const row = form === 'new' ? null : form;
  const q = useQuery({ queryKey: ['billing', 'claim-boxes'], queryFn: () => act<Boxes>('list_claim_boxes', {}) }); const d = q.data; const canEdit = d?.can_change === true; const show = (TABS.find(([k]) => k === params.get('show'))?.[0] ?? 'current') as Period; const of = (p: Period) => (d?.rules ?? []).filter((r) => periodOf(dated(r)) === p);
  const kind = (r: Rule) => d?.boxes.find((b) => b.type === r.claim_type && b.box === r.box)?.ids.find((x) => x.value === r.qualifier)?.label;
  const told = (what: string, n: number) => { refresh(); message.success(n ? `${what}. ${count(n, 'draft claim')} checked again` : what); };
  const remove = (r: Rule) => modal.confirm({ title: `Remove the rule for box ${r.box}?`, content: 'The box holds its usual value again. To end the rule on a day, give it a last day.', okText: 'Remove', okButtonProps: { danger: true }, onOk: async () => { try { const x = await act<{ checked: number }>('remove_claim_box', { rule_id: r.id }); told('Removed', x.checked); setForm(null); } catch (e) { message.error(errorText(e)); } } });
  return <SetupPage title="Claim box rules" actions={canEdit && <Button type="primary" icon={<Icon name="plus" />} onClick={() => setForm('new')}>Add box rule</Button>}>
    <PartTabs activeKey={show} onChange={(k) => setParams(k === 'current' ? {} : { show: k }, { replace: true })} items={TABS.map(([key, name]) => ({ key, label: <>{name}{of(key).length ? <Count n={of(key).length} /> : null}</> }))} />
    {q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load the claim boxes" /> : <DataTable<Rule> rowKey="id" loading={q.isLoading} dataSource={of(show)} opens={{ run: (r) => setForm(r), when: () => canEdit }} cards={['Payer', 'Value', 'Claims']} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 'max-content' }}
      locale={{ emptyText: <Nothing sign="file" title={TABS.find(([k]) => k === show)![2]}>{show === 'current' ? 'Every box holds its usual value.' : undefined}</Nothing> }}
      columns={[
        { title: 'Box', key: 'b', render: (_, r) => <span className="bl-needs"><b>{r.box}</b><span className="bl-under">{r.label}</span></span> }, { title: 'Payer', key: 'p', render: (_, r) => r.payer },
        { title: 'Value', key: 'v', render: (_, r) => <span className="bl-needs">{r.source === 'fixed' ? <span className="bl-code">{r.fixed}</span> : r.source_label}{(kind(r) || r.needed) && <span className="bl-under">{[kind(r), r.needed && 'Required'].filter(Boolean).join(', ')}</span>}</span> },
        { title: 'Claims', key: 'c', render: (_, r) => <span className="bl-needs">{FORMS[r.claim_type]}<span className="bl-under">{d?.orders.find((o) => o.value === r.payer_order)?.label}</span></span> }, { title: 'In effect', key: 'd', render: (_, r) => <span className="bl-nowrap">{datesOf(dated(r))}</span> },
      ]} />}
    {form && d && <PanelForm<BoxForm> title={row ? `Box ${row.box}, ${row.payer}` : 'Add box rule'} ok="Save" onClose={() => setForm(null)} extra={row && <Button danger type="text" onClick={() => remove(row)}>Remove</Button>}
      initial={row ? { ...row, ...dated(row) } : { claim_type: 'professional', payer_order: 'any', effective_from: agencyToday() }}
      onSave={async (v) => { const x = await act<{ checked: number }>('save_claim_box', { rule_id: row?.id ?? null, payer_id: v.payer_id, claim_type: v.claim_type, payer_order: v.payer_order, box: v.box, source: v.source, fixed: v.fixed ?? null, qualifier: v.qualifier ?? null, needed: Boolean(v.needed), valid_from: v.effective_from, valid_to: v.effective_to ?? null }); told('Saved', x.checked); }}>
      {(f) => <>
        <Form.Item name="payer_id" label="Payer" rules={[required('Payer')]}><LookupInput object="payer" initialLabel={row?.payer} /></Form.Item>
        <Form.Item name="claim_type" label="Claim type"><Choose label="Claim type" options={Object.entries(FORMS).map(([value, label]) => ({ value, label }))} onChange={() => f.setFieldsValue({ box: undefined, qualifier: undefined })} /></Form.Item>
        <Form.Item noStyle shouldUpdate>{() => {
          const type = f.getFieldValue('claim_type') as string; const box = d.boxes.find((b) => b.type === type && b.box === f.getFieldValue('box')); const source = f.getFieldValue('source') as string | undefined;
          return <>
            <Form.Item name="box" label="Box" rules={[required('Box')]} extra={box && (box.file ? 'Also sent in the electronic claim.' : 'On paper claims and for the payer’s website. The electronic claim stays as it is.')}><Select placeholder="Select" showSearch={{ optionFilterProp: 'label' }} options={d.boxes.filter((b) => b.type === type).map((b) => ({ value: b.box, label: `${b.box} ${b.label}` }))} onChange={(v: string) => { const ids = d.boxes.find((b) => b.type === type && b.box === v)?.ids ?? []; f.setFieldValue('qualifier', ids.length ? ids[0]!.value : undefined); }} /></Form.Item>
            <Form.Item name="source" label="Value" rules={[required('Value')]}><Select placeholder="Select" options={d.sources} /></Form.Item>
            {source === 'fixed' && <Form.Item name="fixed" label="Text" rules={[required('Text')]}><Input className="bl-code" maxLength={box?.max ?? 80} /></Form.Item>}
            {box && box.ids.length > 0 && source !== 'nothing' && <Form.Item name="qualifier" label="ID type" rules={[required('ID type')]}><Select placeholder="Select" options={box.ids} /></Form.Item>}
            {source !== 'nothing' && <Form.Item name="needed" valuePropName="checked"><Checkbox>Hold the claim if this value is missing</Checkbox></Form.Item>}
          </>;
        }}</Form.Item>
        <Form.Item name="payer_order" label="Payer order"><Choose label="Payer order" options={d.orders} /></Form.Item>
        <div className="bl-form-row"><Form.Item name="effective_from" label="First day of service" rules={[required('First day of service')]}><DateInput /></Form.Item><Form.Item name="effective_to" label="Last day of service" dependencies={['effective_from']} rules={[endAfterStart]}><DateSince since="effective_from" what="Last day of service" /></Form.Item></div>
      </>}
    </PanelForm>}
  </SetupPage>;
}
