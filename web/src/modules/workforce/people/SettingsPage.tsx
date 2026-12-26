// Staff › Staff settings. Follows the Workday and BambooHR company settings pages: one list of settings per topic, each
// saved when changed. A value that came from research shows "Not confirmed" until a named person confirms it with the
// source they checked, as the credentialing and training rules are the agency's own choice.
import { ClearanceRules } from './Clearance';
import { App, Button, Card, Form, Input, InputNumber, Modal, Select, Switch, Tooltip, Typography } from 'antd';
import { useState, type ReactNode } from 'react';
import { api } from '../../../lib/api';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useRecords } from '../../../lib/records';
import { Loading, errorText } from './helpers';
import { StaffPageFrame, useWorkforce, useWorkforceRefresh } from './shared';
import { Choose } from '../../../ui/Choose';
import { DataTable } from '../../../platform/DataTable';
import { Status } from '../../../ui/Page';

type Rule = 'warn' | 'block_schedule' | 'block_sign' | 'block_both';
interface Settings {
  reminderDays: number[]; credentialRules: Record<string, Rule>; trainingReminderDays: number[]; placementReminderDays: number[]; pendingCertificateGraceDays: number; caqhAttestationDays: number | null; recredentialMonths: number | null;
  screeningEveryDays: number; screeningLists: string[]; supervisionCategories: string[]; minSupervisionHoursPerWeek: number | null; maxWorkHoursPerWeek: number | null; supervisionRules: Record<string, { min: number | null; max: number | null }>; supervisionSetting: 'exempt' | 'non_exempt' | null; scope: Record<string, string[]>; timeOffNeedsApproval: boolean; requiredByType: Record<string, string[]>; supervisorSees: string[];
  confirmations: Record<string, { by: string; byName: string; at: string; source: string }>;
}
interface Data { settings: Settings; confirmable: Record<string, string>; canEdit: boolean; requirable: string[] }

const SEES = [{ value: 'training', label: 'Training status' }, { value: 'credentials', label: 'Credentials and their status' }, { value: 'time_off', label: 'Approved time off' }, { value: 'personal_contact', label: 'Personal contact' }, { value: 'emergency_contacts', label: 'Emergency contacts' }];

const RULES: Array<{ value: Rule; label: string }> = [{ value: 'warn', label: 'Warn' }, { value: 'block_schedule', label: 'Block scheduling' }, { value: 'block_sign', label: 'Block signing' }, { value: 'block_both', label: 'Block scheduling and signing' }];

export function SettingsPage() {
  const data = useWorkforce<Data>('settings');
  return (
    <StaffPageFrame title="Staff settings">
      <Loading query={data}>{(d) => <Body data={d} />}</Loading>
    </StaffPageFrame>
  );
}

function Body({ data }: { data: Data }) {
  const { message } = App.useApp();
  const { picklist, object } = useMeta();
  const refresh = useWorkforceRefresh();
  const { settings: s, canEdit, confirmable } = data;
  const [confirming, setConfirming] = useState<string | null>(null);
  const [form] = Form.useForm<{ source: string }>();
  const [busy, setBusy] = useState(false);
  const patch = async (body: Record<string, unknown>) => {
    try { await api('/api/workforce/settings', { method: 'PATCH', json: body }); void message.success('Saved'); refresh(); return true; } catch (e) { void message.error(errorText(e)); refresh(); return false; }
  };
  const days = (key: 'reminderDays' | 'trainingReminderDays' | 'placementReminderDays', value: string[]) => {
    const parsed = value.map((v) => Number(v));
    if (!parsed.length || parsed.length > 6 || parsed.some((n) => !Number.isInteger(n) || n < 0 || n > 365)) { void message.error('Enter between 1 and 6 whole numbers of days, from 0 to 365.'); return; }
    void patch({ [key]: [...new Set(parsed)].sort((a, b) => b - a) });
  };
  const status = (key: string, set = true): ReactNode => {
    if (!(key in confirmable)) return null;
    const c = s.confirmations[key];
    if (c) return <Tooltip title={`${confirmable[key]}: ${c.source}`}><Status tone="good">Confirmed by {c.byName} · {formatDate(c.at)}</Status></Tooltip>;
    if (!set) return <Typography.Text type="secondary">Not set</Typography.Text>;
    return <span className="wf-setting-status l-mid l-iflex l-wrap l-g8"><Status tone="warn">Not confirmed</Status>{canEdit && <Button data-saves size="small" onClick={() => { form.resetFields(); setConfirming(key); }}>Confirm</Button>}</span>;
  };
  const row = (label: string, control: ReactNode, confirmKey?: string, set = true) => (
    <div className="wf-setting"><span className="wf-setting-label">{label}</span><span className="wf-setting-control">{control}</span><span className="wf-setting-confirm">{confirmKey ? status(confirmKey, set) : null}</span></div>
  );
  const number = (label: string, key: keyof Settings, value: number | null, options: { min: number; max: number; step?: number; nullable?: boolean }) => (
    <NumberSetting value={value} disabled={!canEdit} label={label} {...options} onCommit={(v) => patch({ [key]: v })} />
  );
  const types = (picklist('wf_credential_type')?.options ?? []).filter((o) => o.active !== false);
  const options = (list: string) => (picklist(list)?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  return (
    <div className="wf-stack l-flex l-col l-g16">
      <ClearanceRules />
      <Card size="small" title="Staff profile">
        {options('wf_staff_classification').map((t) => <div key={t.value}>{row(`Required for ${t.label.toLowerCase()} staff`, <Select mode="multiple" aria-label={`Required for ${t.label.toLowerCase()} staff`} disabled={!canEdit} value={s.requiredByType[t.value] ?? []} options={data.requirable.map((key) => ({ value: key, label: object('staff_profile')?.fields.find((f) => f.key === key)?.label ?? key }))} showSearch={{ optionFilterProp: 'label' }} onChange={(v) => void patch({ requiredByType: { ...s.requiredByType, [t.value]: v } })} />)}</div>)}
        {row('Supervisors see', <Select mode="multiple" aria-label="Supervisors see" disabled={!canEdit} value={s.supervisorSees} options={SEES} onChange={(v) => void patch({ supervisorSees: v })} />)}
      </Card>
      <Card size="small" title="Credentials">
        {row('Reminder days before expiration', <Select mode="tags" aria-label="Reminder days before expiration" disabled={!canEdit} value={s.reminderDays.map(String)} tokenSeparators={[',', ' ']} open={false} onChange={(v) => days('reminderDays', v)} />, 'reminderDays')}
        {row('Months between recredentialing reviews', number('Months between recredentialing reviews', 'recredentialMonths', s.recredentialMonths, { min: 1, max: 120, nullable: true }), 'recredentialMonths', s.recredentialMonths != null)}
        {row('Days between CAQH attestations', number('Days between CAQH attestations', 'caqhAttestationDays', s.caqhAttestationDays, { min: 1, max: 730, nullable: true }), 'caqhAttestationDays', s.caqhAttestationDays != null)}
        {row('Days between exclusion checks', number('Days between exclusion checks', 'screeningEveryDays', s.screeningEveryDays, { min: 1, max: 365 }), 'screeningEveryDays')}
        {row('Exclusion lists', <Select mode="multiple" aria-label="Exclusion lists" disabled={!canEdit} value={s.screeningLists} options={options('wf_screening_list')} onChange={(v) => void patch({ screeningLists: v })} />)}
      </Card>
      <Card size="small" title="Expired credential rule" extra={status('credentialRules')}>
        <DataTable opens={null} size="small" rowKey="value" pagination={false} dataSource={types} cards={[]} columns={[
          { title: 'Credential type', dataIndex: 'label' },
          { title: 'When expired', key: 'r', render: (_, t) => <Select aria-label={`${t.label} rule`} className="wf-rule-select" disabled={!canEdit} value={s.credentialRules[t.value] ?? 'warn'} options={RULES} onChange={(v: Rule) => { const next = { ...s.credentialRules }; if (v === 'warn') delete next[t.value]; else next[t.value] = v; void patch({ credentialRules: next }); }} /> },
        ]} />
      </Card>
      <Scope scope={s.scope} canEdit={canEdit} onSave={(scope) => patch({ scope })} />
      <Card size="small" title="Training">
        {row('Reminder days before due date', <Select mode="tags" aria-label="Reminder days before due date" disabled={!canEdit} value={s.trainingReminderDays.map(String)} tokenSeparators={[',', ' ']} open={false} onChange={(v) => days('trainingReminderDays', v)} />, 'trainingReminderDays')}
        {row('Grace period for pending certificates (days)', number('Grace period for pending certificates (days)', 'pendingCertificateGraceDays', s.pendingCertificateGraceDays, { min: 0, max: 365 }), 'pendingCertificateGraceDays')}
      </Card>
      <Card size="small" title="Supervision and time off">
        {row('Warning days before a placement ends', <Select mode="tags" aria-label="Warning days before a placement ends" disabled={!canEdit} value={s.placementReminderDays.map(String)} tokenSeparators={[',', ' ']} open={false} onChange={(v) => days('placementReminderDays', v)} />, 'placementReminderDays')}
        {row('Hour categories that count as supervision', <Select mode="multiple" aria-label="Hour categories that count as supervision" disabled={!canEdit} value={s.supervisionCategories} options={options('wf_hours_category')} onChange={(v) => void patch({ supervisionCategories: v })} />)}
        {row('Minimum supervision hours per week', number('Minimum supervision hours per week', 'minSupervisionHoursPerWeek', s.minSupervisionHoursPerWeek, { min: 0, max: 40, step: 0.25, nullable: true }), 'supervisionHours', s.minSupervisionHoursPerWeek != null || s.maxWorkHoursPerWeek != null)}
        {row('Maximum work hours per week', number('Maximum work hours per week', 'maxWorkHoursPerWeek', s.maxWorkHoursPerWeek, { min: 0, max: 100, step: 0.5, nullable: true }))}
        <DataTable opens={null} size="small" rowKey="value" pagination={false} dataSource={options('wf_supervisee_type').filter((o) => o.value !== 'not_a_trainee')} cards={[]} scroll={{ x: 'max-content' }} columns={[
          { title: 'Supervisee type', dataIndex: 'label' },
          ...(['min', 'max'] as const).map((k) => ({ title: k === 'min' ? 'Minimum supervision hours' : 'Maximum work hours', key: k, render: (_: unknown, o: { value: string; label: string }) => { const r = s.supervisionRules[o.value] ?? { min: null, max: null }; return <NumberSetting value={r[k]} disabled={!canEdit} label={`${o.label}, ${k === 'min' ? 'minimum supervision hours' : 'maximum work hours'}`} min={0} max={k === 'min' ? 40 : 100} step={0.25} nullable onCommit={(v) => patch({ supervisionRules: { ...s.supervisionRules, [o.value]: { ...r, [k]: v } } })} />; } })),
        ]} />
        {row('Licensing setting', <Choose label="Licensing setting" disabled={!canEdit} value={s.supervisionSetting ?? 'unknown'} options={[{ value: 'unknown', label: 'Unknown' }, { value: 'exempt', label: 'Exempt' }, { value: 'non_exempt', label: 'Non-exempt' }]} onChange={(v) => void patch({ supervisionSetting: v === 'unknown' ? null : v })} />)}
        {row('Time off needs approval', <Switch aria-label="Time off needs approval" disabled={!canEdit} checked={s.timeOffNeedsApproval} onChange={(v) => void patch({ timeOffNeedsApproval: v })} />)}
      </Card>
      <Modal open={Boolean(confirming)} title={`Confirm: ${confirming ? confirmable[confirming] : ''}`} okText="Confirm" confirmLoading={busy} onCancel={() => setConfirming(null)} destroyOnHidden
        onOk={() => void form.validateFields().then(async (v) => { setBusy(true); const ok = await patch({ confirm: { key: confirming, source: v.source.trim() } }); setBusy(false); if (ok) setConfirming(null); }).catch(() => null)}>
        <Form form={form} layout="vertical">
          <Form.Item name="source" label="Source" rules={[{ required: true, whitespace: true, message: 'Source is required.' }, { min: 3, message: 'Enter at least 3 characters.' }]}><Input maxLength={300} placeholder="Document, page or person" /></Form.Item>
        </Form>
      </Modal>
    </div>
  );
}

/** A number that saves when the person leaves the field or presses Enter, and only when it changed. */
function NumberSetting({ value, min, max, step, nullable, disabled, label, onCommit }: { value: number | null; min: number; max: number; step?: number; nullable?: boolean; disabled: boolean; label: string; onCommit: (value: number | null) => Promise<boolean> }) {
  const [draft, setDraft] = useState<number | null>(value);
  const [seen, setSeen] = useState(value);
  if (seen !== value) { setSeen(value); setDraft(value); }
  const commit = () => { if (draft === value || (draft === null && !nullable)) { if (draft === null && !nullable) setDraft(value); return; } void onCommit(draft).then((ok) => { if (!ok) setDraft(value); }); };
  return <InputNumber aria-label={label} disabled={disabled} min={min} max={max} step={step} value={draft} onChange={(v) => setDraft(v === null ? null : Number(v))} onBlur={commit} onPressEnter={commit} />;
}

/** Services by license level. A level without codes is not limited, so it is not in the table. */
const ASSOCIATE = ['lcsw', 'lpcc', 'lmft', 'psychologist'];
function Scope({ scope, canEdit, onSave }: { scope: Record<string, string[]>; canEdit: boolean; onSave: (scope: Record<string, string[]>) => Promise<boolean> }) {
  const { picklist } = useMeta();
  const [added, setAdded] = useState<string[]>([]);
  const codes = useRecords('service_code', { filters: [{ field: 'status', op: 'eq', value: 'active' }], sort: [{ field: 'code', dir: 'asc' }], pageSize: 500 });
  const names = new Map<string, string>(); for (const r of codes.data?.records ?? []) if (!names.has(String(r.code))) names.set(String(r.code), String(r.name ?? ''));
  const types = picklist('wf_override_license')?.options ?? [];
  const levels = [...types.flatMap((t) => [{ value: t.value, label: t.label }, ...(ASSOCIATE.includes(t.value) ? [{ value: `${t.value}:associate`, label: `${t.label}, registered or in training` }] : [])]), { value: 'none', label: 'No license' }];
  const rows = levels.filter((l) => scope[l.value]?.length || added.includes(l.value)); const free = levels.filter((l) => !rows.includes(l));
  const save = (level: string, list: string[]) => { const next = { ...scope }; if (list.length) next[level] = list; else delete next[level]; void onSave(next).then((ok) => { if (ok) setAdded((a) => a.filter((x) => x !== level)); }); };
  return (
    <Card size="small" title="Services by license level" extra={canEdit && <Select aria-label="Add license level" className="wf-level-add" placeholder="Add license level" value={null} options={free} showSearch={{ optionFilterProp: 'label' }} onChange={(v: string | null) => { if (v) setAdded((a) => [...a, v]); }} />}>
      <DataTable opens={null} size="small" rowKey="value" pagination={false} dataSource={rows} locale={{ emptyText: 'No limits' }} cards={[]} columns={[
        { title: 'License level', dataIndex: 'label' },
        { title: 'Procedure codes', key: 'c', render: (_, l) => <CodesInput label={`Procedure codes, ${l.label}`} value={scope[l.value] ?? []} names={names} disabled={!canEdit} onSave={(list) => save(l.value, list)} /> },
      ]} />
    </Card>
  );
}
/** Saved when the list closes, so that choosing ten codes is one change. */
function CodesInput({ label, value, names, disabled, onSave }: { label: string; value: string[]; names: Map<string, string>; disabled: boolean; onSave: (list: string[]) => void }) {
  const [draft, setDraft] = useState<string[] | null>(null); const [open, setOpen] = useState(false); const now = draft ?? value;
  const finish = (list: string[]) => { setDraft(null); if (list.join() !== value.join()) onSave(list); };
  return <Select mode="multiple" aria-label={label} className="ss-full" disabled={disabled} value={now} optionFilterProp="label" options={[...new Set([...names.keys(), ...now])].map((c) => ({ value: c, label: [c, names.get(c)].filter(Boolean).join(' · ') }))} optionLabelProp="value"
    onChange={(v: string[]) => { const list = [...v].sort(); if (open) setDraft(list); else finish(list); }} onOpenChange={(o) => { setOpen(o); if (!o && draft) finish(draft); }} />;
}
