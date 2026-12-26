// Adding a staff member. Follows the BambooHR "New employee" form: the person, their job and their access in one
// step. Saving creates the staff record at once and an invitation link to send; the link only turns access on.
// Outside people (a contract biller, an auditor) are added the same way and marked External.
import { App, Button, Form, Input, Modal, Select, Switch, Typography } from 'antd';
import { DatePicker } from '../../../platform/pickers';
import type { Dayjs } from 'dayjs';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api, ApiError } from '../../../lib/api';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { CodeOnce, InvitationLink, useAccessRefresh, useRoles } from './access';
import { LookupInput } from '../../../platform/FieldInput';
import { ListInput } from '../../../platform/ListInput';
import { DATE_FORMATS } from '../../../lib/dates-input';
import { zoneOptions } from '../../calendar/time';

interface Values {
  legal_name?: string; mobile_phone?: string; time_zone?: string; moreRoleIds?: string[]; access_ends_on?: Dayjs; license_type?: string; license_number?: string; license_state?: string; license_expires?: Dayjs;
  name: string; email: string; roleId: string; teamId?: string; external?: boolean; external_organization?: string; job_title?: string; department?: string; employment_type?: string; supervisor_id?: string;
  start_date?: Dayjs; work_phone?: string; credential_suffix?: string; npi?: string; staff_classification?: 'clinical' | 'non_clinical'; site_id?: string | null; programIds?: string[] | null;
}
interface Added { user_id: string; token: string; code: string | null; expires_at: string }

export function AddStaffDialog({ onClose }: { onClose: () => void }) {
  const { meta, can } = useMeta();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const refresh = useAccessRefresh();
  const roles = useRoles();
  const [form] = Form.useForm<Values>();
  const external = Form.useWatch('external', form) === true; const roleId = Form.useWatch('roleId', form); const license = Form.useWatch('license_type', form);
  /** Somebody in training or an auditor: both dates and a named person are required, and one role is all. */
  const kind = ((r) => r?.based_on ?? r?.key)(roles.data?.roles.find((r) => r.id === roleId)); const dated = kind === 'trainee' || kind === 'auditor'; const required = (message: string) => (dated ? [{ required: true, message }] : []);
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState<(Added & { name: string }) | null>(null);
  const options = (list: string) => (meta.picklists.find((l) => l.key === list)?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));

  const save = async (values: Values) => {
    setBusy(true);
    try {
      const { name, email, roleId, teamId, programIds, external: outside, start_date, mobile_phone, time_zone, moreRoleIds, access_ends_on, license_type, license_number, license_state, license_expires, ...details } = values; const day = (d?: Dayjs) => d?.format('YYYY-MM-DD');
      const profile = Object.fromEntries(Object.entries({ ...details, start_date: start_date?.format('YYYY-MM-DD'), is_external: outside === true }).filter(([, v]) => v !== undefined && v !== null && v !== ''));
      const result = await api<Added>('/api/workforce/staff', { json: { name, email, roleId, teamId, ...(programIds?.length ? { programIds } : {}), ...(moreRoleIds?.length && !dated ? { moreRoleIds } : {}), access_ends_on: day(access_ends_on), mobile_phone, time_zone, ...(license_type ? { license: { license_type, identifier: license_number, state: license_state, expiry_date: day(license_expires) } } : {}), profile } });
      setAdded({ ...result, name });
      await refresh();
    } catch (e) { void message.error(e instanceof ApiError ? e.message : 'Could not add staff member.'); } finally { setBusy(false); }
  };

  if (added) {
    return (
      <Modal open title={`${added.name} added`} onCancel={onClose} footer={<><Button onClick={onClose}>Close</Button><Button type="primary" onClick={() => { onClose(); navigate(`/workforce/staff/${added.user_id}`); }}>Open staff record</Button></>}>
        <Typography.Paragraph>{meta.emailArrives ? `${added.name} gets this link by email.` : `No email is sent from here. Give ${added.name} this link and the code.`} It expires {formatDate(added.expires_at)}.</Typography.Paragraph>
        <InvitationLink token={added.token} />
        {added.code && <div className="ss-gap-top"><CodeOnce code={added.code} label="Enrollment code" /></div>}
      </Modal>
    );
  }
  return (
    <Modal open title="Add staff member" okText="Add and create invitation" confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()} width={760} mask={{ closable: false }} destroyOnHidden>
      <Form<Values> form={form} layout="vertical" onFinish={(v) => void save(v)}>
        <Typography.Title level={5}>Person</Typography.Title>
        <div className="wf-form-grid">
          <Form.Item name="name" label="Full name" rules={[{ required: true, whitespace: true, min: 2, message: 'Full name is required.' }]}><Input maxLength={120} autoFocus /></Form.Item>
          <Form.Item name="email" label="Sign-in email" rules={[{ required: true, message: 'Sign-in email is required.' }, { type: 'email', message: 'Enter a valid email address.' }]}><Input inputMode="email" maxLength={200} /></Form.Item>
          <Form.Item name="legal_name" label="Legal name" extra="If it differs from the full name."><Input maxLength={160} /></Form.Item>
          <Form.Item name="mobile_phone" label="Mobile phone"><Input inputMode="tel" maxLength={30} /></Form.Item>
          <Form.Item name="external" label="External" valuePropName="checked"><Switch aria-label="External" /></Form.Item>
          {external && <Form.Item name="external_organization" label="Organization" rules={[{ required: true, whitespace: true, message: 'Organization is required.' }]}><Input maxLength={160} /></Form.Item>}
        </div>
        <Typography.Title level={5}>Access</Typography.Title>
        <div className="wf-form-grid">
          <Form.Item name="roleId" label="Role" rules={[{ required: true, message: 'Role is required.' }]}><Select loading={roles.isLoading} showSearch={{ optionFilterProp: 'label' }} options={(roles.data?.roles ?? []).filter((r) => r.in_use !== false).map((r) => ({ value: r.id, label: r.name }))} /></Form.Item>
          {!dated && can('setup.roles') && <Form.Item name="moreRoleIds" label="Additional roles"><Select mode="multiple" allowClear optionFilterProp="label" options={(roles.data?.roles ?? []).filter((r) => r.in_use !== false && r.id !== roleId && !['trainee', 'auditor'].includes(r.based_on ?? r.key ?? '')).map((r) => ({ value: r.id, label: r.name }))} /></Form.Item>}
          <Form.Item name="access_ends_on" label="Last day of access" rules={required('Last day of access is required.')}><DatePicker format={DATE_FORMATS} className="ss-full" /></Form.Item>
          <Form.Item name="teamId" label="Team"><Select allowClear options={meta.teams.map((t) => ({ value: t.id, label: t.name }))} notFoundContent="No teams" /></Form.Item>
          <Form.Item name="site_id" label="Site"><LookupInput object="site" /></Form.Item>
          <Form.Item name="programIds" label="Programs"><ListInput listOf="program" placeholder="None" /></Form.Item>
        </div>
        <Typography.Title level={5}>Job</Typography.Title>
        <div className="wf-form-grid">
          <Form.Item name="job_title" label="Job title"><Input maxLength={120} /></Form.Item>
          <Form.Item name="supervisor_id" label={kind === 'auditor' ? 'Approved by' : 'Supervisor'} rules={required(kind === 'auditor' ? 'Approver is required.' : 'Supervisor is required.')}><Select allowClear showSearch={{ optionFilterProp: 'label' }} options={meta.people.filter((p) => p.status === 'active').map((p) => ({ value: p.id, label: p.name }))} /></Form.Item>
          <Form.Item name="department" label="Department"><Select allowClear options={options('wf_department')} /></Form.Item>
          {!external && <Form.Item name="employment_type" label="Employment type"><Select allowClear options={options('wf_employment_type')} /></Form.Item>}
          <Form.Item name="start_date" label="Start date" rules={required('Start date is required.')}><DatePicker format={DATE_FORMATS} className="ss-full" /></Form.Item>
          <Form.Item name="work_phone" label="Work phone"><Input inputMode="tel" maxLength={30} /></Form.Item>
          <Form.Item name="time_zone" label="Time zone" initialValue={meta.agency.timezone}><Select showSearch={{ optionFilterProp: 'label' }} options={zoneOptions()} /></Form.Item>
        </div>
        <Typography.Title level={5}>Billing and credentials</Typography.Title>
        <div className="wf-form-grid">
          <Form.Item name="credential_suffix" label="Credential suffix"><Input maxLength={120} placeholder="LCSW" /></Form.Item>
          <Form.Item name="license_type" label="License type"><Select allowClear showSearch={{ optionFilterProp: 'label' }} options={options('wf_override_license')} /></Form.Item>
          {license && <Form.Item name="license_number" label="License number"><Input maxLength={60} /></Form.Item>}
          {license && <Form.Item name="license_state" label="License state" initialValue="CA"><Select showSearch={{ optionFilterProp: 'label' }} options={options('us_state')} /></Form.Item>}
          {license && <Form.Item name="license_expires" label="License expiration date"><DatePicker format={DATE_FORMATS} className="ss-full" /></Form.Item>}
          <Form.Item name="npi" label="Individual NPI" rules={[{ pattern: /^\d{10}$/, message: 'Enter a valid 10-digit NPI.' }]}><Input inputMode="numeric" maxLength={10} /></Form.Item>
          <Form.Item name="staff_classification" label="Staff classification"><Select allowClear options={options('wf_staff_classification')} /></Form.Item>
        </div>
      </Form>
    </Modal>
  );
}
