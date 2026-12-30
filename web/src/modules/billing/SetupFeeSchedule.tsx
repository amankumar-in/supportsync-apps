// The agency's own fee schedule: its standard charge for each code and modifiers, by date of service (BILL-013).
// Follows the practice fee schedule of the leading billing products: the billed charge comes from here when the agency's charge policy says so,
// while what each payer is expected to pay stays on the payer contract. Every change waits for a second person.
import { Button, Form, Input, InputNumber } from 'antd';
import { PartTabs } from '../../platform/Views';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { agencyToday, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { DateInput, DateSince } from '../../platform/FieldInput';
import { Icon } from '../../ui/Icon';
import { Count, Nothing, Notice } from '../../ui/Page';
import { useAll, useSettings } from './data';
import { count, LoadError, Money, paths, required } from './shared';
import { periodOf, type Period } from './setupData';
import { None, PanelForm, SetupPage, SourceField, useSetupSave } from './setupShared';

interface FeeRow extends RecordRow { id: string; service_code: string; modifier_1: string | null; modifier_2: string | null; modifier_3: string | null; modifier_4: string | null; description: string | null; amount: number; effective_from: string; effective_to: string | null }
type FeeForm = Omit<Partial<FeeRow>, 'modifiers'> & { modifiers?: string; _source?: string };
export const mods = (r: { modifier_1?: unknown; modifier_2?: unknown; modifier_3?: unknown; modifier_4?: unknown }) => [r.modifier_1, r.modifier_2, r.modifier_3, r.modifier_4].filter(Boolean).join(' ');
/** Modifiers typed in one field, such as "U1 GQ", as the four fields of a record. */
export const modifierFields = (typed: unknown) => { const list = String(typed ?? '').toUpperCase().split(/[\s,]+/).filter(Boolean); return Object.fromEntries([1, 2, 3, 4].map((n) => [`modifier_${n}`, list[n - 1] ?? null])); };
export const MODIFIERS_RULE = { pattern: /^\s*([A-Za-z0-9]{2}[\s,]*){0,4}$/, message: 'Enter up to 4 modifiers of 2 characters, such as U1 GQ.' };
export const CODE_RULE = { pattern: /^[A-Za-z0-9]{4,7}$/, message: 'Enter letters and digits, such as H0004.' };
const TABS: Array<[Period, string]> = [['current', 'In effect'], ['future', 'Starting later'], ['ended', 'Ended']];

export function SetupFeeSchedule() {
  const { can } = useMeta(); const save = useSetupSave(); const settings = useSettings(can('claim.view') || can('setup.agency')); const [params, setParams] = useSearchParams(); const [form, setForm] = useState<FeeRow | 'new' | null>(null);
  const order = useMemo(() => ({ sort: [{ field: 'service_code', dir: 'asc' as const }] }), []); const query = useAll<FeeRow>('fee_schedule_item', order); const canEdit = can('fee_schedule_item.edit'); const canAdd = can('fee_schedule_item.create');
  const all = query.data ?? []; const show = (TABS.some(([k]) => k === params.get('show')) ? params.get('show') : 'current') as Period; const of = (p: Period) => all.filter((r) => periodOf(r) === p);
  const rows = of(show).sort((a, b) => `${a.service_code} ${mods(a)}`.localeCompare(`${b.service_code} ${mods(b)}`)); const unused = settings.data && (settings.data.settings.chargePolicy ?? 'contract') !== 'fee_schedule';
  return (
    <SetupPage title="Fee schedule" actions={canAdd && <Button type="primary" icon={<Icon name="plus" />} onClick={() => setForm('new')}>Add fee</Button>}>
      <Notice of={[unused && all.length > 0 && { tone: 'info', title: 'Claims do not use this fee schedule now', why: 'They carry the charge of the payer contract.', action: <Link to={paths.setupAt('claims')}>Claim settings</Link> }]} />
      <PartTabs activeKey={show} onChange={(k) => setParams(k === 'current' ? {} : { show: k }, { replace: true })} items={TABS.map(([key, label]) => ({ key, label: <>{label}{of(key).length ? <Count n={of(key).length} /> : null}</> }))} />
      {query.error ? <LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not load the fee schedule" /> : (
        <DataTable<FeeRow> opens={{ run: (r) => setForm(r), when: () => canEdit }} rowKey="id" loading={query.isLoading} dataSource={rows} scroll={{ x: 'max-content' }} cards={['Service', 'Charge', 'From', 'To']}
          pagination={{ pageSize: 50, hideOnSinglePage: true, showTotal: (t) => count(t, 'fee') }} locale={{ emptyText: <Nothing sign="billing" title={show === 'current' ? 'No fees in effect' : show === 'future' ? 'No fees that start later' : 'No ended fees'} action={canAdd && show !== 'ended' && <Button type="primary" icon={<Icon name="plus" />} onClick={() => setForm('new')}>Add fee</Button>} /> }}
          columns={[
            { title: 'Code', key: 'c', render: (_, r) => <b className="bl-code">{[r.service_code, mods(r)].filter(Boolean).join(' ')}</b> },
            { title: 'Service', key: 's', render: (_, r) => (r.description ? <span className="bl-needs">{r.description}</span> : <None />) },
            { title: 'Charge', key: 'a', align: 'right', render: (_, r) => <Money value={r.amount} strong /> },
            { title: 'From', key: 'f', render: (_, r) => formatDate(r.effective_from) },
            { title: 'To', key: 't', render: (_, r) => (r.effective_to ? formatDate(r.effective_to) : <None>No end</None>) },
          ]} />
      )}
      {form && <PanelForm<FeeForm> title={form === 'new' ? 'Add fee' : 'Change fee'} ok="Send for approval" initial={form === 'new' ? { effective_from: agencyToday() } : { ...form, modifiers: mods(form) }} onClose={() => setForm(null)}
        onSave={({ modifiers, ...v }) => save('fee_schedule_item', form === 'new' ? null : form.id, { service_code: String(v.service_code).trim().toUpperCase(), ...modifierFields(modifiers), description: String(v.description ?? '').trim() || null, amount: v.amount, effective_from: v.effective_from, effective_to: v.effective_to ?? null, _source: v._source!.trim() }, 'Fee saved')}>
        <div className="bl-form-row"><Form.Item name="service_code" label="Code" rules={[required('Code'), CODE_RULE]}><Input maxLength={7} className="bl-code" /></Form.Item><Form.Item name="modifiers" label="Modifiers" rules={[MODIFIERS_RULE]}><Input className="bl-code" placeholder="U1 GQ" /></Form.Item></div>
        <Form.Item name="description" label="Service"><Input maxLength={200} /></Form.Item>
        <Form.Item name="amount" label="Charge" rules={[{ required: true, message: 'Charge is required.' }]}><InputNumber className="ss-full" min={0.01} precision={2} prefix="$" /></Form.Item>
        <div className="bl-form-row"><Form.Item name="effective_from" label="From" rules={[required('From')]}><DateInput /></Form.Item><Form.Item name="effective_to" label="To" dependencies={['effective_from']} rules={[endAfterStart]}><DateSince since="effective_from" what="To" /></Form.Item></div>
        <SourceField />
      </PanelForm>}
    </SetupPage>
  );
}
export const endAfterStart = ({ getFieldValue }: { getFieldValue: (name: string) => unknown }) => ({ validator: async (_: unknown, to?: string | null) => { const from = getFieldValue('effective_from') as string | null; if (to && from && to < from) throw new Error('The last day is before the first.'); } });
