// Rates of one payer contract: a grid edited in place, dated rows, copying to a new period, and CSV in and out.
import { CheckOutlined, CloseOutlined, CopyOutlined, DeleteOutlined, DownloadOutlined, EditOutlined, PlusOutlined, UploadOutlined } from '@ant-design/icons';
import { Alert, App, Button, DatePicker, Form, Input, InputNumber, Modal, Segmented, Switch, Table, Tag, Tooltip, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { type Dayjs } from 'dayjs';
import { useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DateInput, PicklistInput } from '../../platform/FieldInput';
import { useAll, useBillingRefresh } from './data';
import { count, errorText, LoadError, Money, NotConfirmedTag, NothingHere, saveCsv, usePhone, usePickLabel } from './shared';
import { createRecord, hasAmount, patchRecord, pendingOf, periodOf, PERIOD_LABEL, type Contract, type Period, type Rate } from './setupData';
import { RATE_CSV_HEADER, rateCsvRow, SetupRatesImport } from './SetupRatesImport';

const NEW = '__new';
const mods = (r: Rate) => [r.modifier_1, r.modifier_2, r.modifier_3, r.modifier_4].filter(Boolean).join(' ');
const code = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().toUpperCase() : null);

function CopyToNewPeriod({ open, onClose, rates, contract }: { open: boolean; onClose: () => void; rates: Rate[]; contract: Contract }) {
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const [start, setStart] = useState<Dayjs | null>(null);
  const [amendment, setAmendment] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const day = start?.format('YYYY-MM-DD') ?? null;
  // Rows in force on the day before the new period, and not already replaced by a row that starts on it.
  const source = useMemo(() => (day ? rates.filter((r) => r.effective_from < day && (!r.effective_to || r.effective_to >= day)) : []), [rates, day]);
  const already = day ? rates.filter((r) => r.effective_from === day).length : 0;
  const close = () => { setStart(null); setAmendment(''); setError(null); setDone(0); onClose(); };
  const run = async () => {
    if (!day) return;
    setBusy(true); setError(null); setDone(0);
    const before = dayjs(day).subtract(1, 'day').format('YYYY-MM-DD');
    let pending = 0;
    try {
      for (const r of source) {
        const made = await createRecord('rate', {
          contract_id: contract.id, service_code: r.service_code, modifier_1: r.modifier_1, modifier_2: r.modifier_2, modifier_3: r.modifier_3, modifier_4: r.modifier_4, description: r.description, staff_classification: r.staff_classification,
          payment_basis: r.payment_basis, amount: r.amount ?? 0, charge_amount: r.charge_amount, max_units_per_day: r.max_units_per_day, max_units_per_month: r.max_units_per_month, effective_from: day, effective_to: r.effective_to,
          telehealth: Boolean(r.telehealth), outreach: Boolean(r.outreach), contract_clause: amendment.trim(), _effective_date: day,
        });
        const ended = await patchRecord('rate', r.id, { effective_to: before, _source: amendment.trim(), _effective_date: day });
        if (pendingOf(made) || pendingOf(ended)) pending += 1;
        setDone((n) => n + 1);
      }
      if (pending) message.info(`${count(pending, 'rate')} sent for approval. Each takes effect when a second person approves it in Billing setup, under Changes.`, 8);
      else message.success(`${count(source.length, 'rate')} copied to the period starting ${formatDate(day)}. Now enter the new amounts.`);
      refresh(); close();
    } catch (e) { setError(`${errorText(e)} Rows copied before this are saved; check the grid before trying again.`); refresh(); }
    finally { setBusy(false); }
  };
  return (
    <Modal open={open} title="Copy rates to a new period" okText={busy ? `Copying ${done} of ${source.length}` : `Copy ${count(source.length, 'rate')}`} okButtonProps={{ disabled: !source.length || !amendment.trim(), loading: busy }} onOk={() => void run()} onCancel={close} destroyOnHidden>
      <Typography.Paragraph type="secondary">Use this when the payer changes its rates from a date. Each rate in force is ended the day before, and a copy starts on the date you choose with the same amount. No amount is changed or guessed: once the copies are approved, edit each to the new amount from the amendment. To change one rate from a date, edit it instead and enter the new amount and the date it starts. Every change waits for a second person’s approval, and charges keep the rate in force on their date of service.</Typography.Paragraph>
      {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
      <label htmlFor="rates-new-start" className="bl-set-row-label">The new rates start on</label>
      <DatePicker id="rates-new-start" className="ss-full" value={start} onChange={setStart} format={{ format: 'MM/DD/YYYY', type: 'mask' }} />
      <label htmlFor="rates-new-source" className="bl-set-row-label ss-gap-top">The contract amendment that sets these rates</label>
      <Input id="rates-new-source" value={amendment} onChange={(e) => setAmendment(e.target.value)} maxLength={200} placeholder="Document and page, for example Amendment 3, page 2" />
      {day && (
        <div className="ss-gap-top">
          {source.length
            ? <Alert type="info" showIcon title={`${count(source.length, 'rate')} will be ended on ${formatDate(dayjs(day).subtract(1, 'day').format('YYYY-MM-DD'))} and copied`} description={source.map((r) => [r.service_code, mods(r)].filter(Boolean).join(' ')).join(', ')} />
            : <Alert type="warning" showIcon title="No rate is in force just before that date" description="Choose a date after the start of the current rates." />}
          {already > 0 && <Alert type="warning" showIcon className="ss-gap-top" title={`${count(already, 'rate')} already ${already === 1 ? 'starts' : 'start'} on that date`} description="Copying again would make duplicates of those." />}
        </div>
      )}
    </Modal>
  );
}

export function SetupRates({ contract, readOnly }: { contract: Contract; readOnly: boolean }) {
  const { can } = useMeta();
  const { message, modal } = App.useApp();
  const phone = usePhone();
  const pick = usePickLabel();
  const refresh = useBillingRefresh();
  const params = useMemo(() => ({ filters: [{ field: 'contract_id', op: 'eq' as const, value: contract.id }], sort: [{ field: 'service_code', dir: 'asc' as const }] }), [contract.id]);
  const query = useAll<Rate>('rate', params);
  const [form] = Form.useForm<Record<string, unknown>>();
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState<Period | 'all'>('current');
  const [search, setSearch] = useState('');
  const [copyOpen, setCopyOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const canAdd = can('rate.create') && !readOnly;
  const canEdit = can('rate.edit') && !readOnly;
  const canDelete = can('rate.delete') && !readOnly;

  const all = useMemo(() => [...(query.data ?? [])].sort((a, b) => `${a.service_code} ${mods(a)}`.localeCompare(`${b.service_code} ${mods(b)}`) || b.effective_from.localeCompare(a.effective_from)), [query.data]);
  const counts = useMemo(() => ({ current: all.filter((r) => periodOf(r) === 'current').length, future: all.filter((r) => periodOf(r) === 'future').length, ended: all.filter((r) => periodOf(r) === 'ended').length }), [all]);
  const needle = search.trim().toUpperCase();
  const visible = all.filter((r) => (show === 'all' || periodOf(r) === show) && (!needle || `${r.service_code} ${mods(r)} ${r.description ?? ''}`.toUpperCase().includes(needle)));
  const noRate = all.filter((r) => periodOf(r) === 'current' && !hasAmount(r.amount)).length;
  const rows: Rate[] = editing === NEW ? [{ id: NEW } as Rate, ...visible] : visible;

  const start = (row: Rate | null) => {
    form.resetFields();
    form.setFieldsValue(row ? { ...row, amount: hasAmount(row.amount) ? row.amount : null } : { payment_basis: 'per_unit', effective_from: contract.effective_from, telehealth: false, outreach: false });
    setEditing(row ? row.id : NEW);
  };
  const cancel = () => { setEditing(null); form.resetFields(); };
  const save = async (another = false) => {
    let v: Record<string, unknown>;
    try { v = await form.validateFields(); }
    catch (error) {
      const first = (error as { errorFields?: Array<{ name: Array<string | number>; errors: string[] }> }).errorFields?.[0];
      if (first) form.scrollToField(first.name, { behavior: 'smooth', block: 'nearest', inline: 'center' });
      message.error('Some cells in this row need attention. They are marked in red.');
      return;
    }
    const values = {
      service_code: code(v.service_code), modifier_1: code(v.modifier_1), modifier_2: code(v.modifier_2), modifier_3: code(v.modifier_3), modifier_4: code(v.modifier_4), description: typeof v.description === 'string' && v.description.trim() ? v.description.trim() : null,
      staff_classification: v.staff_classification ?? null, telehealth: Boolean(v.telehealth), outreach: Boolean(v.outreach), payment_basis: v.payment_basis, amount: v.amount ?? 0, charge_amount: v.charge_amount ?? null,
      max_units_per_day: v.max_units_per_day ?? null, max_units_per_month: v.max_units_per_month ?? null, effective_from: v.effective_from, effective_to: v.effective_to ?? null, contract_clause: typeof v.contract_clause === 'string' && v.contract_clause.trim() ? v.contract_clause.trim() : null,
    };
    setBusy(true);
    try {
      const saved = editing === NEW ? await createRecord('rate', { ...values, contract_id: contract.id }) : await patchRecord('rate', editing!, values);
      const pending = pendingOf(saved);
      if (pending) message.info(pending, 8); else message.success(editing === NEW ? 'Rate added' : 'Rate saved');
      refresh();
      if (another) start(null); else cancel();
    } catch (e) { message.error(errorText(e)); }
    finally { setBusy(false); }
  };
  const remove = (row: Rate) => modal.confirm({
    title: `Remove the rate for ${[row.service_code, mods(row)].filter(Boolean).join(' ')}?`, okText: 'Remove', okButtonProps: { danger: true },
    content: 'Use this only for a row entered by mistake. To stop a rate from a date, edit it and enter an end date instead: charges before that date keep their price.',
    onOk: async () => { try { const done = await api(`/api/o/rate/${row.id}`, { method: 'DELETE', json: { _source: `Removed as a row entered by mistake${row.contract_clause ? ` (it cited ${row.contract_clause})` : ''}` } }); const pending = pendingOf(done); if (pending) message.info(pending, 8); else message.success('Rate removed'); refresh(); } catch (e) { message.error(errorText(e)); } },
  });
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape') { event.stopPropagation(); cancel(); }
    else if (event.key === 'Enter' && !(event.target as HTMLElement).closest('.ant-select, .ant-picker')) { event.preventDefault(); void save(editing === NEW); }
  };
  const exportCsv = () => saveCsv(`rates-${contract.number ?? 'contract'}.csv`, RATE_CSV_HEADER, visible.map(rateCsvRow));

  const isEditing = (r: Rate) => r.id === editing;
  const cell = (r: Rate, name: string, input: ReactNode, shown: ReactNode, rules: object[] = [], valuePropName?: string) =>
    (isEditing(r) ? <Form.Item name={name} rules={rules} valuePropName={valuePropName} className="bl-set-cell">{input}</Form.Item> : shown);
  const yes = (on: unknown) => (on ? 'Yes' : <span className="bl-muted">No</span>);
  const amountShown = (r: Rate) => (hasAmount(r.amount) ? <Money value={r.amount} strong /> : <Tooltip title="Charges that need this rate are held as “Rate not set”. No amount is ever filled in for you."><Tag color="orange" variant="filled">Rate not entered</Tag></Tooltip>);
  const periodTag = (r: Rate) => { const p = periodOf(r); return p === 'current' ? null : <Tag variant="filled">{PERIOD_LABEL[p]}</Tag>; };

  const columns: ColumnsType<Rate> = [
    { title: 'Code', key: 'code', fixed: phone ? undefined : 'left', width: 110, render: (_, r) => cell(r, 'service_code', <Input autoFocus aria-label="Service code" maxLength={7} placeholder="G9012" />, <Typography.Text strong className="bl-mono">{r.service_code}</Typography.Text>, [{ required: true, whitespace: true, message: 'Needed' }, { pattern: /^[A-Za-z0-9]{4,7}$/, message: 'Letters and digits' }]) },
    {
      title: 'Modifiers', key: 'mods', width: 190,
      render: (_, r) => (isEditing(r)
        ? <span className="bl-set-mods">{[1, 2, 3, 4].map((n) => <Form.Item key={n} name={`modifier_${n}`} rules={[{ pattern: /^[A-Za-z0-9]{2}$/, message: '2 characters' }]} className="bl-set-cell"><Input aria-label={`Modifier ${n}`} maxLength={2} /></Form.Item>)}</span>
        : <span className="bl-mono">{mods(r) || <span className="bl-muted">None</span>}</span>),
    },
    { title: 'What it pays for', key: 'description', width: 260, render: (_, r) => cell(r, 'description', <Input aria-label="Description" maxLength={200} />, <span className="bl-set-wrap">{r.description || '—'}</span>) },
    { title: 'Paid', key: 'basis', width: 190, render: (_, r) => cell(r, 'payment_basis', <PicklistInput picklist="payment_basis" />, pick('payment_basis', r.payment_basis), [{ required: true, message: 'Needed' }]) },
    { title: <span className="bl-row">Rate {!contract.terms_confirmed && <NotConfirmedTag what="These rates" />}</span>, key: 'amount', width: 170, align: 'right', render: (_, r) => cell(r, 'amount', <InputNumber aria-label="Rate" className="ss-full" min={0} precision={2} prefix="$" placeholder="From the contract" />, amountShown(r)) },
    { title: 'Billed charge', key: 'charge', width: 140, align: 'right', render: (_, r) => cell(r, 'charge_amount', <InputNumber aria-label="Billed charge" className="ss-full" min={0} precision={2} prefix="$" />, hasAmount(r.charge_amount) ? <Money value={r.charge_amount} /> : <Tooltip title="The rate is billed as the charge."><span className="bl-muted">Same as rate</span></Tooltip>) },
    {
      title: 'Where the contract says so', key: 'clause', width: 240,
      render: (_, r) => cell(r, 'contract_clause', <Input aria-label="Contract document and page" maxLength={200} placeholder="Document and page" />, r.contract_clause ? <span className="bl-set-wrap">{r.contract_clause}</span> : <Typography.Text type="warning">No reference</Typography.Text>,
        [() => ({ validator: (_: unknown, value: string | null) => (!(value ?? '').trim() ? Promise.reject(new Error('Needed: a second person checks the rate against it')) : Promise.resolve()) })]),
    },
    { title: 'Staff', key: 'staff', width: 150, render: (_, r) => cell(r, 'staff_classification', <PicklistInput picklist="staff_classification" />, pick('staff_classification', r.staff_classification) || <span className="bl-muted">Any</span>) },
    { title: 'Phone or video', key: 'telehealth', width: 110, render: (_, r) => cell(r, 'telehealth', <Switch aria-label="Phone or video" checkedChildren="Yes" unCheckedChildren="No" />, yes(r.telehealth), [], 'checked') },
    { title: 'Outreach', key: 'outreach', width: 100, render: (_, r) => cell(r, 'outreach', <Switch aria-label="Outreach" checkedChildren="Yes" unCheckedChildren="No" />, yes(r.outreach), [], 'checked') },
    { title: 'Most units a day', key: 'day', width: 120, align: 'right', render: (_, r) => cell(r, 'max_units_per_day', <InputNumber aria-label="Most units a day" className="ss-full" min={1} precision={0} />, r.max_units_per_day ?? <span className="bl-muted">No limit</span>) },
    { title: 'Most units a month', key: 'month', width: 130, align: 'right', render: (_, r) => cell(r, 'max_units_per_month', <InputNumber aria-label="Most units a month" className="ss-full" min={1} precision={0} />, r.max_units_per_month ?? <span className="bl-muted">No limit</span>) },
    { title: 'From', key: 'from', width: 150, render: (_, r) => cell(r, 'effective_from', <DateInput />, <span className="bl-nowrap">{formatDate(r.effective_from)}</span>, [{ required: true, message: 'Needed' }]) },
    {
      title: 'To', key: 'to', width: 170,
      render: (_, r) => cell(r, 'effective_to', <DateInput />, <span className="bl-row bl-nowrap">{formatDate(r.effective_to) || <span className="bl-muted">No end</span>}{periodTag(r)}</span>,
        [({ getFieldValue }: { getFieldValue: (name: string) => unknown }) => ({ validator: (_: unknown, value: string | null) => (!value || !getFieldValue('effective_from') || value >= String(getFieldValue('effective_from')) ? Promise.resolve() : Promise.reject(new Error('Before the start'))) })]),
    },
    ...(canEdit || canAdd || canDelete ? [{
      title: '', key: 'actions', fixed: 'right' as const, width: 130,
      render: (_: unknown, r: Rate) => (isEditing(r) ? (
        <span className="bl-row bl-nowrap">
          <Tooltip title="Save (Enter)"><Button type="primary" size="small" icon={<CheckOutlined />} loading={busy} aria-label="Save this rate" onClick={() => void save(false)} /></Tooltip>
          <Tooltip title="Cancel (Esc)"><Button size="small" icon={<CloseOutlined />} aria-label="Cancel" onClick={cancel} /></Tooltip>
        </span>
      ) : (
        <span className="bl-row bl-nowrap">
          {canEdit && <Tooltip title="Edit"><Button type="text" size="small" icon={<EditOutlined />} disabled={editing !== null} aria-label={`Edit the rate for ${r.service_code} ${mods(r)}`} onClick={() => start(r)} /></Tooltip>}
          {canAdd && <Tooltip title="Add a row like this one"><Button type="text" size="small" icon={<CopyOutlined />} disabled={editing !== null} aria-label={`Copy the rate for ${r.service_code} ${mods(r)}`} onClick={() => { start(null); form.setFieldsValue({ ...r, id: undefined, amount: null, charge_amount: null, contract_clause: null }); }} /></Tooltip>}
          {canDelete && <Tooltip title="Remove"><Button type="text" size="small" danger icon={<DeleteOutlined />} disabled={editing !== null} aria-label={`Remove the rate for ${r.service_code} ${mods(r)}`} onClick={() => remove(r)} /></Tooltip>}
        </span>
      )),
    }] : []),
  ];

  if (query.error) return <LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not load the rates" />;
  return (
    <div>
      {noRate > 0 && <Alert type="warning" showIcon className="ss-gap-bottom" title={`${count(noRate, 'rate')} in force ${noRate === 1 ? 'has' : 'have'} no amount`} description="Charges that need one of these rates are held as “Rate not set” and are left out of money totals. Enter each amount from the signed contract." />}
      <div className="bl-toolbar">
        <Segmented
          value={show} onChange={(v) => setShow(v as Period | 'all')}
          options={[{ value: 'current', label: `In force (${counts.current})` }, { value: 'future', label: `Starts later (${counts.future})` }, { value: 'ended', label: `Ended (${counts.ended})` }, { value: 'all', label: `All (${all.length})` }]}
        />
        <Input.Search className="bl-search" allowClear placeholder="Code or words" aria-label="Search rates" value={search} onChange={(e) => setSearch(e.target.value)} />
        <span className="ss-toolbar-spacer" />
        <Button icon={<DownloadOutlined />} disabled={!visible.length} onClick={exportCsv}>Export CSV</Button>
        {canAdd && <Button icon={<UploadOutlined />} disabled={editing !== null} onClick={() => setImportOpen(true)}>Import from CSV</Button>}
        {canAdd && canEdit && <Button icon={<CopyOutlined />} disabled={editing !== null || !all.length} onClick={() => setCopyOpen(true)}>Copy to a new period</Button>}
        {canAdd && <Button type="primary" icon={<PlusOutlined />} disabled={editing !== null} onClick={() => start(null)}>Add a rate</Button>}
      </div>
      {phone ? (
        <div className="bl-card-list">
          {visible.map((r) => (
            <div className="bl-card-item" key={r.id}>
              <div className="bl-card-item-head"><Typography.Text strong className="bl-mono">{[r.service_code, mods(r)].filter(Boolean).join(' ')}</Typography.Text>{amountShown(r)}</div>
              <span>{r.description}</span>
              <span className="bl-hint">{pick('payment_basis', r.payment_basis)} · {formatDate(r.effective_from)} to {formatDate(r.effective_to) || 'no end'} {periodTag(r)}</span>
              {!contract.terms_confirmed && <span><NotConfirmedTag what="These rates" /></span>}
            </div>
          ))}
          {!query.isLoading && !visible.length && <NothingHere text={all.length ? 'No rate matches' : 'No rates entered for this contract'} />}
        </div>
      ) : (
        <Form form={form} component={false}>
          <div onKeyDown={editing ? onKey : undefined}>
            <Table<Rate>
              className="bl-table bl-set-rates" size="small" rowKey="id" loading={query.isLoading} dataSource={rows} columns={columns} scroll={{ x: 'max-content' }}
              pagination={{ pageSize: 50, hideOnSinglePage: true, showSizeChanger: false }} rowClassName={(r) => (isEditing(r) ? 'bl-set-row-editing' : periodOf(r) === 'ended' ? 'bl-set-row-ended' : '')}
              locale={{ emptyText: <NothingHere text={all.length ? 'No rate matches. Try “All”.' : 'No rates entered for this contract. Charges under it are held as “Rate not set” until rates are entered.'}>{canAdd && !all.length && <Button type="primary" icon={<PlusOutlined />} onClick={() => start(null)}>Add the first rate</Button>}</NothingHere> }}
            />
          </div>
        </Form>
      )}
      {editing && <Typography.Text type="secondary" className="bl-hint">Tab moves between cells. Enter saves{editing === NEW ? ' and starts another row' : ''}. Esc cancels.</Typography.Text>}
      {!editing && <Typography.Text type="secondary" className="bl-hint">A charge uses the rate in force on its date of service. Changing a rate never changes a claim that was already sent. To change a rate from a date, edit it and enter the new amount and the date it starts. Every rate change waits for a second person’s approval under Changes.</Typography.Text>}
      <CopyToNewPeriod open={copyOpen} onClose={() => setCopyOpen(false)} rates={all} contract={contract} />
      <SetupRatesImport open={importOpen} onClose={() => setImportOpen(false)} contract={contract} />
    </div>
  );
}
