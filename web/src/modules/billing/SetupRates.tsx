// Rates of one payer contract: dated rows split by when they apply, a panel to add or change one, copying to a new period, and CSV in and out.
// Every change waits for a second person. Precedent: contract fee tables of the leading billing products, with a rate per code, modifiers and dates.
import { basedOn } from '../../lib/records';
import { App, Button, Form, Input, InputNumber, Select } from 'antd';
import dayjs from 'dayjs';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { DateInput, PicklistInput, DateSince } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import { MoreActions, Nothing, Notice, Section, Status } from '../../ui/Page';
import { useAll, useBillingRefresh } from './data';
import { useDone } from './memberShared';
import { count, errorText, FormDialog, LoadError, Money, paths, required, usePickLabel, useListExport } from './shared';
import { createRecord, hasAmount, patchRecord, pendingOf, periodOf, type Contract, type Period, type Rate, type ServiceCode } from './setupData';
import { CODE_RULE, endAfterStart, modifierFields, mods, MODIFIERS_RULE } from './SetupFeeSchedule';
import { SetupRatesImport } from './SetupRatesImport';
import { None, PanelForm, useSetupSave } from './setupShared';

const TABS: Array<[Period, string, string]> = [['current', 'In effect', 'No rates in effect'], ['future', 'Starting later', 'No rates that start later'], ['ended', 'Ended', 'No ended rates']];
export const rateCode = (r: Rate) => [r.service_code ?? (r.revenue_code ? `Revenue ${r.revenue_code}` : ''), mods(r)].filter(Boolean).join(' ');
const sameCode = (r: Parameters<typeof mods>[0], code: unknown) => [code, ...mods(r).split(' ').sort()].join(' ').trim();
export const dayBefore = (day: string) => dayjs(day).subtract(1, 'day').format('YYYY-MM-DD');
const NOT_PAID = ['encounter_only']; const unpaid = (r: { payment_basis?: string | null }) => NOT_PAID.includes(String(r.payment_basis));

function CopyRates({ rates, contract, onClose }: { rates: Rate[]; contract: Contract; onClose: () => void }) {
  const done = useDone(); const { message } = App.useApp(); const refresh = useBillingRefresh();
  // The rows in effect on the day before the new period.
  const from = (day?: string | null) => (day ? rates.filter((r) => r.effective_from < day && (!r.effective_to || r.effective_to >= day)) : []);
  const copy = async (day: string, source: string) => {
    let waits = 0; let made = 0;
    try {
      for (const r of from(day)) {
        const next = await createRecord('rate', { contract_id: contract.id, service_code: r.service_code, revenue_code: r.revenue_code ?? null, modifier_1: r.modifier_1, modifier_2: r.modifier_2, modifier_3: r.modifier_3, modifier_4: r.modifier_4, description: r.description, service_group: r.service_group ?? null, staff_classification: r.staff_classification, payment_basis: r.payment_basis,
          amount: r.amount ?? 0, charge_amount: r.charge_amount, max_units_per_day: r.max_units_per_day, max_units_per_month: r.max_units_per_month, effective_from: day, effective_to: r.effective_to, telehealth: Boolean(r.telehealth), outreach: Boolean(r.outreach), contract_clause: source, _effective_date: day });
        const ended = await patchRecord('rate', r.id, { effective_to: dayBefore(day), _source: source, _effective_date: day }); if (pendingOf(next) || pendingOf(ended)) waits += 1; made += 1;
      }
    } catch (e) { refresh(); throw new Error(`${errorText(e)} ${made ? `${count(made, 'rate')} before this one ${made === 1 ? 'is' : 'are'} copied.` : ''}`.trim()); }
    if (waits) message.info(`${count(waits, 'rate')} sent for approval`, 8);
    return made;
  };
  return (
    <FormDialog<{ day: string; source: string }> title="Copy rates to a new period" ok="Copy rates" about="Each rate ends the day before and restarts with the same amounts. Then edit the new amounts." onClose={onClose}
      onSave={async (v) => { if (!from(v.day).length) throw new Error('No rate is in effect before that day.'); await done(copy(v.day, v.source.trim()), (n) => `${count(n, 'rate')} copied`); }}>
      {(form) => <>
        <Form.Item name="day" label="First day of the new period" rules={[required('First day')]}><DateInput /></Form.Item>
        <Form.Item name="source" label="Source document and page" rules={[required('Source')]}><Input maxLength={200} placeholder="Amendment 3, exhibit B" /></Form.Item>
        <Form.Item noStyle dependencies={['day']}>{() => { const day = form.getFieldValue('day') as string | undefined; const already = day ? rates.filter((r) => r.effective_from === day).length : 0; return day ? <p role="status">{count(from(day).length, 'rate')} will be copied.{already ? `${count(already, 'rate')} already ${already === 1 ? 'starts' : 'start'} that day. Check for duplicates.` : ''}</p> : null; }}</Form.Item>
      </>}
    </FormDialog>
  );
}

/** A yes or no kept as such, asked with two words that say what each means. */
const YesNo = ({ name, label, no, yes }: { name: string; label: string; no: string; yes: string }) => <Form.Item name={name} label={label} getValueProps={(v: unknown) => ({ value: v ? 'yes' : 'no' })} normalize={(v: unknown) => v === 'yes'}><Choose options={[{ value: 'no', label: no }, { value: 'yes', label: yes }]} /></Form.Item>;
type RateValues = Partial<Rate> & { modifiers?: string };
function RatePanel({ contract, row, like, groups, onRemove, onClose }: { contract: Contract; row: Rate | null; /** A row to start from. */ like?: Rate; groups: string[]; onRemove?: () => void; onClose: () => void }) {
  const save = useSetupSave(); const institutional = contract.claim_form === '837i' || Boolean((row ?? like)?.revenue_code); const fresh: RateValues = { payment_basis: 'per_unit', effective_from: contract.effective_from, telehealth: false, outreach: false };
  const start: RateValues = row ? { ...row, modifiers: mods(row), amount: hasAmount(row.amount) ? row.amount : null } : like ? { ...like, id: undefined, modifiers: mods(like), amount: null, charge_amount: null, contract_clause: null } : fresh;
  return (
    <PanelForm<RateValues> title={row ? 'Change rate' : 'Add rate'} ok="Send for approval" initial={start} onClose={onClose}
      extra={(again) => (row ? onRemove && <Button type="text" danger onClick={onRemove}>Remove</Button> : <Button data-saves onClick={again}>Send and add another</Button>)}
      onSave={async (_, form, again) => {
        const v = form.getFieldsValue(true) as RateValues; const words = (x: unknown) => (typeof x === 'string' && x.trim() ? x.trim() : null);
        const values = { service_code: words(v.service_code)?.toUpperCase() ?? null, revenue_code: words(v.revenue_code), ...modifierFields(v.modifiers), description: words(v.description), service_group: words(v.service_group), staff_classification: v.staff_classification ?? null, telehealth: Boolean(v.telehealth), outreach: Boolean(v.outreach), payment_basis: v.payment_basis,
          amount: unpaid(v) ? 0 : v.amount ?? 0, charge_amount: v.charge_amount ?? null, max_units_per_day: v.max_units_per_day ?? null, max_units_per_month: v.max_units_per_month ?? null, effective_from: v.effective_from, effective_to: v.effective_to ?? null, contract_clause: words(v.contract_clause) };
        await save('rate', row?.id ?? null, row ? basedOn(row, values) : { ...values, contract_id: contract.id }, row ? 'Rate saved' : 'Rate added');
        if (!again) return undefined; form.setFieldsValue({ ...fresh, service_code: undefined, modifiers: undefined, description: undefined, amount: undefined, charge_amount: undefined, revenue_code: undefined, max_units_per_day: undefined, max_units_per_month: undefined, service_group: v.service_group, payment_basis: v.payment_basis, effective_from: v.effective_from, effective_to: v.effective_to, contract_clause: v.contract_clause } as RateValues); return 'stay';
      }}>
      {(form) => <>
        <div className="bl-form-row"><Form.Item name="service_code" label="Code" required dependencies={['revenue_code']} rules={[CODE_RULE, { validator: async (_: unknown, v?: string) => { if (!v?.trim() && !form.getFieldValue('revenue_code')) throw new Error('Code is required.'); } }]}><Input maxLength={7} className="bl-code" /></Form.Item><Form.Item name="modifiers" label="Modifiers" rules={[MODIFIERS_RULE]}><Input className="bl-code" placeholder="U1 GQ" /></Form.Item></div>
        {institutional && <Form.Item name="revenue_code" label="Revenue code" rules={[{ pattern: /^\d{4}$/, message: 'Enter 4 digits.' }]}><Input maxLength={4} className="bl-code" /></Form.Item>}
        <div className="bl-form-row"><Form.Item name="description" label="Service"><Input maxLength={200} /></Form.Item><Form.Item name="service_group" label="Service group" extra="Groups rates in the list."><Input maxLength={60} list="bl-rate-groups" /></Form.Item></div><datalist id="bl-rate-groups">{groups.map((g) => <option key={g} value={g} />)}</datalist>
        <Form.Item name="payment_basis" label="Paid" rules={[required('Paid')]}><PicklistInput picklist="payment_basis" /></Form.Item>
        <div className="bl-form-row">
          <Form.Item noStyle dependencies={['payment_basis']}>{() => (unpaid(form.getFieldsValue(true) as RateValues) ? null : <Form.Item name="amount" label="Rate" extra="If blank, charges are on hold until it’s entered."><InputNumber className="ss-full" min={0} precision={2} prefix="$" /></Form.Item>)}</Form.Item>
          <Form.Item name="charge_amount" label="Amount charged" extra="Leave blank to use the rate."><InputNumber className="ss-full" min={0} precision={2} prefix="$" /></Form.Item>
        </div>
        <div className="bl-form-row"><Form.Item name="effective_from" label="From" rules={[required('From')]}><DateInput /></Form.Item><Form.Item name="effective_to" label="To" dependencies={['effective_from']} rules={[endAfterStart]}><DateSince since="effective_from" what="To" /></Form.Item></div>
        <h3>Rate conditions</h3>
        <Form.Item name="staff_classification" label="Staff classification" extra="If blank, applies to all staff."><PicklistInput picklist="staff_classification" /></Form.Item>
        <div className="bl-form-row"><YesNo name="telehealth" label="Contact" no="In person" yes="Telehealth" /><YesNo name="outreach" label="Purpose" no="Service" yes="Outreach" /></div>
        <div className="bl-form-row"><Form.Item name="max_units_per_day" label="Most units in a day"><InputNumber className="ss-full" min={1} precision={0} /></Form.Item><Form.Item name="max_units_per_month" label="Most units in a month"><InputNumber className="ss-full" min={1} precision={0} /></Form.Item></div>
        <Form.Item name="contract_clause" label="Contract document and page" rules={[required('Contract document and page')]}><Input maxLength={200} placeholder="Exhibit B, page 12" /></Form.Item>
      </>}
    </PanelForm>
  );
}

export function SetupRates({ contract }: { contract: Contract }) {
  const files = useListExport();
  const { can } = useMeta(); const { message, modal } = App.useApp(); const pick = usePickLabel(); const refresh = useBillingRefresh(); const [params, setParams] = useSearchParams();
  const query = useAll<Rate>('rate', useMemo(() => ({ filters: [{ field: 'contract_id', op: 'eq' as const, value: contract.id }], sort: [{ field: 'service_code', dir: 'asc' as const }] }), [contract.id]));
  const [panel, setPanel] = useState<{ row: Rate | null; like?: Rate } | null>(null); const [copying, setCopying] = useState(false); const [importing, setImporting] = useState(false); const [q, setQ] = useState(''); const [group, setGroup] = useState<string>();
  const add = can('rate.create'); const edit = can('rate.edit'); const drop = can('rate.delete'); const show = (TABS.some(([k]) => k === params.get('show')) ? params.get('show') : 'current') as Period;
  const all = useMemo(() => [...(query.data ?? [])].sort((a, b) => rateCode(a).localeCompare(rateCode(b)) || b.effective_from.localeCompare(a.effective_from)), [query.data]); const groups = [...new Set(all.map((r) => r.service_group).filter((g): g is string => Boolean(g)))].sort(); const need = q.trim().toUpperCase();
  const rows = all.filter((r) => periodOf(r) === show && (!group || r.service_group === group) && (!need || `${rateCode(r)} ${r.description ?? ''} ${r.service_group ?? ''}`.toUpperCase().includes(need))); const noRate = all.filter((r) => periodOf(r) === 'current' && !unpaid(r) && !hasAmount(r.amount)).length;
  // A charge is refused when Service codes do not list its code with these modifiers, so a rate for such a code cannot be used yet.
  const codes = useAll<ServiceCode>('service_code', {}, can('service_code.view')); const listed = new Set((codes.data ?? []).filter((c) => c.status === 'active').map((c) => sameCode(c, c.code)));
  const unlisted = codes.data ? [...new Set(all.filter((r) => r.service_code && periodOf(r) !== 'ended' && !listed.has(sameCode(r, r.service_code))).map(rateCode))] : [];
  const remove = (row: Rate) => modal.confirm({ title: `Remove rate ${rateCode(row)}?`, okText: 'Remove', okButtonProps: { danger: true }, content: 'Only for a rate entered by mistake. To end a rate, give it a last day.', onOk: async () => {
    try { const pending = pendingOf(await api(`/api/o/rate/${row.id}`, { method: 'DELETE', json: { _source: `Removed (entered by mistake)${row.contract_clause ? ` (it cited ${row.contract_clause})` : ''}` } })); if (pending) message.info(pending, 8); else message.success('Rate removed'); refresh(); setPanel(null); } catch (e) { message.error(errorText(e)); }
  } });
  if (query.error) return <LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not load rates" />;
  return (
    <Section title="Rates" extra={<span className="bl-row"><MoreActions label="More actions for these rates" items={[...(add && edit && all.length ? [{ key: 'copy', label: 'Copy to a new period', onClick: () => setCopying(true) }] : []), ...(add ? [{ key: 'in', label: 'Import CSV', onClick: () => setImporting(true) }] : []), ...(rows.length ? files('rate', { filters: [{ field: 'contract_id', op: 'eq', value: contract.id }, { field: 'id', op: 'in', value: rows.map((r) => r.id) }], sort: [{ field: 'service_code', dir: 'asc' }] }, ['service_code', 'modifier_1', 'modifier_2', 'modifier_3', 'modifier_4', 'description', 'staff_classification', 'telehealth', 'outreach', 'payment_basis', 'amount', 'charge_amount', 'max_units_per_day', 'max_units_per_month', 'effective_from', 'effective_to', 'contract_clause', 'revenue_code', 'service_group'],
      ['service_code', 'modifier_1', 'modifier_2', 'description', 'staff_classification', 'payment_basis', 'amount', 'charge_amount', 'max_units_per_day', 'effective_from', 'effective_to', 'contract_clause']) : [])]} />{add && <Button type="primary" onClick={() => setPanel({ row: null })}>Add rate</Button>}</span>}>
      <Notice of={[noRate > 0 && { tone: 'warn', title: `${count(noRate, 'rate')} in effect ${noRate === 1 ? 'has' : 'have'} no amount`, why: 'Charges that need one are on hold and left out of totals.' },
        unlisted.length > 0 && { tone: 'warn', title: `${count(unlisted.length, 'rate')} ${unlisted.length === 1 ? 'has a code that is' : 'have codes that are'} not in Service codes`, why: `${unlisted.slice(0, 6).join(', ')}${unlisted.length > 6 ? ` and ${unlisted.length - 6} more` : ''}. No charge can be saved with ${unlisted.length === 1 ? 'it' : 'them'} until ${unlisted.length === 1 ? 'it is' : 'they are'} added there.`, action: <Link className="ant-btn ant-btn-default ant-btn-sm" to={paths.setupAt('codes')}>Service codes</Link> }]} />
      <div className="ss-list-toolbar">
        <Select className="bl-filter" aria-label="When the rates apply" value={show} onChange={(k: Period) => setParams((now) => { const next = new URLSearchParams(now); if (k === 'current') next.delete('show'); else next.set('show', k); return next; }, { replace: true })} options={TABS.map(([value, name]) => ({ value, label: `${name} (${all.filter((r) => periodOf(r) === value).length})` }))} />
        {groups.length > 0 && <Select allowClear className="bl-filter" placeholder="Service group" aria-label="Service group" value={group} onChange={setGroup} options={groups.map((g) => ({ value: g, label: g }))} />}
        {all.length > 7 && <Input allowClear className="bl-search" placeholder="Code or service" aria-label="Find a rate" value={q} onChange={(e) => setQ(e.target.value)} />}
      </div>
      <DataTable<Rate> opens={{ run: (r) => setPanel({ row: r }), when: () => edit }} rowKey="id" loading={query.isLoading} dataSource={rows} scroll={{ x: 'max-content' }} cards={['Service', 'Rate', 'Paid', 'In effect']} pagination={{ pageSize: 50, hideOnSinglePage: true, showTotal: (t) => count(t, 'rate') }}
        locale={{ emptyText: <Nothing title={need || group ? 'No rates match' : TABS.find(([k]) => k === show)![2]} /> }}
        columns={[
          { title: 'Code', key: 'c', render: (_, r) => <b className="bl-code">{rateCode(r)}</b> },
          { title: 'Service', key: 's', render: (_, r) => <span className="bl-needs">{r.description || <None>No description</None>}{r.service_group && <span className="bl-under">{r.service_group}</span>}</span> },
          { title: 'Rate', key: 'a', align: 'right', render: (_, r) => (unpaid(r) ? <None>Not paid</None> : hasAmount(r.amount) ? <Money value={r.amount} strong /> : <Status tone="warn">No amount</Status>) },
          { title: 'Charged', key: 'h', align: 'right', render: (_, r) => (hasAmount(r.charge_amount) ? <Money value={r.charge_amount} /> : <None>The rate</None>) },
          { title: 'Paid', key: 'b', render: (_, r) => <span className="bl-needs">{pick('payment_basis', r.payment_basis)}</span> },
          { title: 'Used for', key: 'w', render: (_, r) => [pick('staff_classification', r.staff_classification) || 'All staff', r.telehealth ? 'telehealth' : 'in person', r.outreach && 'outreach'].filter(Boolean).join(', ') },
          { title: 'Maximum units', key: 'm', render: (_, r) => [r.max_units_per_day && `${r.max_units_per_day} a day`, r.max_units_per_month && `${r.max_units_per_month} a month`].filter(Boolean).join(', ') || <None>No limit</None> },
          { title: 'In effect', key: 'd', render: (_, r) => <span className="bl-nowrap">{formatDate(r.effective_from)} to {r.effective_to ? formatDate(r.effective_to) : 'no end'}</span> },
          { title: 'Contract', key: 'l', render: (_, r) => <span className="bl-needs">{r.contract_clause || <None>Not recorded</None>}</span> },
          ...(add || drop ? [{ title: '', key: 'x', render: (_: unknown, r: Rate) => <MoreActions label={`More actions for ${rateCode(r)}`} items={[...(add ? [{ key: 'like', label: 'Add one like it', onClick: () => setPanel({ row: null, like: r }) }] : []), ...(drop ? [{ key: 'rm', label: 'Remove', danger: true, onClick: () => remove(r) }] : [])]} /> }] : []),
        ]} />
      {panel && <RatePanel key={panel.row?.id ?? panel.like?.id ?? 'new'} contract={contract} row={panel.row} like={panel.like} groups={groups} onRemove={panel.row && drop ? () => remove(panel.row!) : undefined} onClose={() => setPanel(null)} />}
      {copying && <CopyRates rates={all} contract={contract} onClose={() => setCopying(false)} />}
      {importing && <SetupRatesImport onClose={() => setImporting(false)} contract={contract} />}
    </Section>
  );
}
