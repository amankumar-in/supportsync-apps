// Admin setup for screening and assessment: what the agency decides for itself. Nothing here has a value until someone writes it.
import { MinusCircleOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Card, Form, Input, InputNumber, Modal, Select, Space, Tabs, Tag, Typography } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { listRecords, useInvalidateRecords } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { DataTable } from '../../../platform/DataTable';
import { RecordForm } from '../../../platform/RecordForm';
import { act } from '../../cards/data';
import { cPatch, errorText, useClinical, useClinicalSettings, useRefreshClinical, type ClinicalSettings } from '../api';
import { Loadable, PageHead } from '../shared';

interface SetupView { roles: Array<{ key: string; name: string }>; instruments: Array<{ key: string; name: string }> }
const KINDS = [{ value: 'ed_visits', label: 'Emergency visits in 12 months' }, { value: 'admissions', label: 'Hospital stays in 12 months' }, { value: 'flag', label: 'Flag on a completed form' }, { value: 'answer', label: 'Answer on a completed form' }];

export function ScreeningSetupPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'screening';
  const settings = useClinicalSettings();
  const setup = useClinical<SetupView>(['screening-setup'], '/screening-setup');
  return (
    <div className="ss-page">
      <PageHead title="Screening and assessment" />
      <Tabs activeKey={tab} onChange={(key) => setParams({ tab: key }, { replace: true })} items={[{ key: 'screening', label: 'Screening' }, { key: 'templates', label: 'Assessment templates' }, { key: 'destinations', label: 'Destination contacts' }, { key: 'risk', label: 'Risk level' }]} />
      {tab === 'templates' ? <Records object="assessment_template" add="Add template" empty="No assessment templates" columns={[['program_id', 'Program'], ['form_id', 'Assessment form'], ['reassess_months', 'Reassessment (months)'], ['source_label', 'Schedule source']]} />
        : tab === 'destinations' ? <Destinations />
          : <Loadable query={settings}>{(s) => (tab === 'risk' ? <Risk settings={s.settings} /> : <Loadable query={setup}>{(d) => <Screening settings={s.settings} setup={d} />}</Loadable>)}</Loadable>}
    </div>
  );
}

function useSaveSettings() {
  const { message } = App.useApp();
  const refresh = useRefreshClinical();
  return async (patch: Partial<ClinicalSettings>) => { try { await cPatch('/settings', patch); refresh(); void message.success('Settings saved'); } catch (e) { void message.error(errorText(e)); } };
}

function Screening({ settings, setup }: { settings: ClinicalSettings; setup: SetupView }) {
  const { meta, can } = useMeta();
  const save = useSaveSettings();
  return (
    <Card size="small">
      <Form layout="vertical" disabled={!can('setup.customize')} initialValues={settings} onFinish={(v: ClinicalSettings) => void save({ crisisProtocol: v.crisisProtocol ?? '', flagTaskRoles: Object.fromEntries(Object.entries(v.flagTaskRoles ?? {}).filter(([, role]) => role)), under21AssessmentReminderDays: v.under21AssessmentReminderDays ?? null, assessmentFormDeciderId: v.assessmentFormDeciderId || null })}>
        <Form.Item name="crisisProtocol" label="Crisis protocol" extra="Shown when a screening stops for an emergency."><Input.TextArea maxLength={4000} autoSize={{ minRows: 4, maxRows: 14 }} /></Form.Item>
        <Typography.Title level={5}>Role for a flagged answer</Typography.Title>
        {setup.instruments.map((i) => <Form.Item key={i.key} name={['flagTaskRoles', i.key]} label={i.name}><Select allowClear placeholder="As the form says" options={setup.roles.map((r) => ({ value: r.key, label: r.name }))} /></Form.Item>)}
        <Form.Item name="under21AssessmentReminderDays" label="Reminder for a member under 21 (days after the authorization decision)" extra="A reminder, not a deadline."><InputNumber min={1} max={365} precision={0} /></Form.Item>
        <Form.Item name="assessmentFormDeciderId" label="Who decides the form when a member turns 21"><Select allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Supervisor" options={meta.people.map((p) => ({ value: p.id, label: p.name }))} /></Form.Item>
        <Button type="primary" htmlType="submit">Save settings</Button>
      </Form>
    </Card>
  );
}

function Risk({ settings }: { settings: ClinicalSettings }) {
  const { can } = useMeta();
  const save = useSaveSettings();
  return (
    <Card size="small">
      {!settings.riskFormula && <Typography.Paragraph type="secondary">Not confirmed: no formula is set up, so no risk level is computed.</Typography.Paragraph>}
      <Form layout="vertical" disabled={!can('setup.customize')} initialValues={settings.riskFormula ?? { inputs: [], levels: [] }} onFinish={(v: NonNullable<ClinicalSettings['riskFormula']>) => void save({ riskFormula: v.inputs?.length && v.levels?.length ? v : null })}>
        <Typography.Title level={5}>Inputs</Typography.Title>
        <Form.List name="inputs">{(fields, { add, remove }) => <>
          {fields.map((f) => <Space key={f.key} wrap align="start">
            <Form.Item name={[f.name, 'label']} label="Input" rules={[{ required: true, message: 'Input is required.' }]}><Input maxLength={120} /></Form.Item>
            <Form.Item name={[f.name, 'kind']} label="Source" rules={[{ required: true, message: 'Source is required.' }]}><Select className="cl-search" options={KINDS} /></Form.Item>
            <Form.Item name={[f.name, 'match']} label="Flag or answer" extra="need_food or ahc_hrsn.q5=yes"><Input maxLength={120} /></Form.Item>
            <Form.Item name={[f.name, 'points']} label="Points" rules={[{ required: true, message: 'Points is required.' }]}><InputNumber min={-100} max={100} precision={0} /></Form.Item>
            <Button type="text" aria-label="Remove input" icon={<MinusCircleOutlined />} onClick={() => remove(f.name)} />
          </Space>)}
          <div><Button icon={<PlusOutlined />} onClick={() => add({ points: 1 })}>Add input</Button></div>
        </>}</Form.List>
        <Typography.Title level={5}>Levels</Typography.Title>
        <Form.List name="levels">{(fields, { add, remove }) => <>
          {fields.map((f) => <Space key={f.key} wrap align="start">
            <Form.Item name={[f.name, 'label']} label="Level" rules={[{ required: true, message: 'Level is required.' }]}><Input maxLength={60} /></Form.Item>
            <Form.Item name={[f.name, 'min']} label="From points" rules={[{ required: true, message: 'From points is required.' }]}><InputNumber precision={0} /></Form.Item>
            <Button type="text" aria-label="Remove level" icon={<MinusCircleOutlined />} onClick={() => remove(f.name)} />
          </Space>)}
          <div><Button icon={<PlusOutlined />} onClick={() => add()}>Add level</Button></div>
        </>}</Form.List>
        <Button type="primary" htmlType="submit" className="ss-gap-top">Save formula</Button>
      </Form>
    </Card>
  );
}

function Records({ object, add, empty, columns, extra }: { object: string; add: string; empty: string; columns: Array<[string, string]>; extra?: (row: RecordRow) => React.ReactNode }) {
  const { can } = useMeta();
  const [editing, setEditing] = useState<{ record?: RecordRow } | null>(null);
  const q = useQuery({ queryKey: ['records', object, 'setup'], queryFn: () => listRecords(object, { pageSize: 100 }) });
  const shown = (r: RecordRow, key: string) => { const v = r._labels?.[key] ?? r[key]; return v === null || v === undefined ? '' : String(v); };
  return (
    <Card size="small" extra={can(`${object}.create`) && <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditing({})}>{add}</Button>}>
      <DataTable opens={can(`${object}.edit`) ? { run: (r: RecordRow) => setEditing({ record: r }) } : null} rowKey="id" loading={q.isLoading} dataSource={q.data?.records ?? []} pagination={{ pageSize: 50, hideOnSinglePage: true }} locale={{ emptyText: empty }}
        columns={[...columns.map(([key, title]) => ({ title, key, render: (_: unknown, r: RecordRow) => shown(r, key) })), ...(extra ? [{ title: 'Verification', key: 'verify', render: (_: unknown, r: RecordRow) => extra(r) }] : [])]} />
      {editing && <RecordForm object={object} open record={editing.record} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void q.refetch(); }} />}
    </Card>
  );
}

function Destinations() {
  const { can } = useMeta();
  const { message } = App.useApp();
  const invalidate = useInvalidateRecords();
  const [verifying, setVerifying] = useState<string | null>(null);
  const [source, setSource] = useState('');
  const verify = async () => { try { await act('mark_destination_contact_verified', { contact_id: verifying, source }); invalidate('destination_contact'); setVerifying(null); void message.success('Contact verified'); } catch (e) { void message.error(errorText(e)); } };
  return (
    <>
      <Records object="destination_contact" add="Add contact" empty="No destination contacts" columns={[['name', 'Plan name'], ['kind', 'Delivery system'], ['phone', 'Phone'], ['fax', 'Fax']]}
        extra={(r) => (r.verified_on ? <Tag color="green">Verified {formatDate(String(r.verified_on))}</Tag> : can('destination_contact.edit') ? <Button size="small" onClick={() => { setSource(''); setVerifying(r.id); }}>Verify</Button> : <Tag color="gold">Not verified</Tag>)} />
      <Modal open={Boolean(verifying)} title="Verify contact" okText="Verify contact" okButtonProps={{ disabled: source.trim().length < 3 }} onCancel={() => setVerifying(null)} onOk={() => void verify()} destroyOnHidden>
        <Input aria-label="Verification source" placeholder="Verification source" value={source} onChange={(e) => setSource(e.target.value)} maxLength={250} />
      </Modal>
    </>
  );
}
