import { SwapOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Form, Input, Modal, Radio, Segmented, Space, Typography } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { listRecords, useInvalidateRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { DateInput, LookupInput } from '../../platform/FieldInput';

interface Candidate { id: string; name: string; reasons: string[]; score?: number }

/** Turns a lead into a member with a referral, or into a partner organization with a contact and an opportunity. */
export function ConvertLeadButton({ lead }: { lead: RecordRow }) {
  const { can } = useMeta();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const invalidate = useInvalidateRecords();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'member' | 'partner'>(lead.company && !lead.date_of_birth ? 'partner' : 'member');
  const [memberChoice, setMemberChoice] = useState<string>('new');
  const [orgChoice, setOrgChoice] = useState<string>('new');
  const [busy, setBusy] = useState(false);
  const [form] = Form.useForm();
  const dob = Form.useWatch('dateOfBirth', form) as string | undefined;
  const lastName = Form.useWatch('lastName', form) as string | undefined;
  const orgName = Form.useWatch('organizationName', form) as string | undefined;

  const memberMatches = useQuery({
    queryKey: ['convert-member', lead.id, dob, lastName], enabled: open && mode === 'member',
    queryFn: () => api<{ candidates: Candidate[] }>('/api/duplicates/check', { json: { object: 'member', values: { first_name: lead.first_name, last_name: lastName ?? lead.last_name, date_of_birth: dob ?? lead.date_of_birth, cin: lead.cin, phone: lead.phone, email: lead.email } } }),
  });
  const orgMatches = useQuery({
    queryKey: ['convert-org', lead.id, orgName], enabled: open && mode === 'partner' && Boolean(orgName ?? lead.company),
    queryFn: () => api<{ candidates: Candidate[] }>('/api/duplicates/check', { json: { object: 'organization', values: { name: orgName ?? lead.company, phone: lead.phone, email: lead.email } } }),
  });

  // Carry forward what the lead already says: the program from "Interested in", the plan from "Health plan",
  // and an existing member when the Medi-Cal ID or another exact identifier matches.
  const references = useQuery({
    queryKey: ['convert-refs'], enabled: open && mode === 'member', staleTime: 60_000,
    queryFn: async () => ({ programs: (await listRecords('program', { pageSize: 100 })).records, payers: (await listRecords('payer', { pageSize: 200 })).records }),
  });
  const touched = useRef(false);
  useEffect(() => {
    if (!open || mode !== 'member' || !references.data) return;
    const interests = (Array.isArray(lead.interests) ? lead.interests : []) as string[];
    const typeFor: Record<string, string> = { enhanced_care_management: 'ecm', community_supports: 'cs', community_health_worker: 'chw', doula: 'doula', housing_help: 'cs' };
    const wanted = interests.map((i) => typeFor[i]).filter(Boolean);
    const program = references.data.programs.find((p) => wanted.includes(String(p.type)) && p.status !== 'inactive');
    if (program && !form.getFieldValue('programId')) form.setFieldValue('programId', program.id);
    const plan = String(lead.health_plan ?? '').trim().toLowerCase();
    const payer = plan ? references.data.payers.find((p) => { const n = String(p.name ?? '').toLowerCase(); return n.includes(plan) || plan.includes(n); }) : undefined;
    if (payer && !form.getFieldValue('payerId')) form.setFieldValue('payerId', payer.id);
  }, [open, mode, references.data, lead.interests, lead.health_plan, form]);
  useEffect(() => {
    const exact = memberMatches.data?.candidates.find((c) => (c.score ?? 0) >= 90);
    if (exact && !touched.current && memberChoice === 'new') setMemberChoice(exact.id);
  }, [memberMatches.data, memberChoice]);

  if (lead.status === 'converted' || !can('lead.edit')) return null;
  const canMember = can('member.create') && can('referral.create');
  const canPartner = can('organization.create') && can('contact.create');
  if (!canMember && !canPartner) return null;

  const submit = async (values: Record<string, unknown>) => {
    setBusy(true);
    try {
      const body = mode === 'member'
        ? { mode, programId: values.programId, payerId: values.payerId ?? undefined, dateOfBirth: values.dateOfBirth ?? undefined, lastName: values.lastName ?? undefined, existingMemberId: memberChoice === 'new' ? undefined : memberChoice }
        : { mode, lastName: values.lastName ?? undefined, organizationName: values.organizationName ?? undefined, existingOrganizationId: orgChoice === 'new' ? undefined : orgChoice, createOpportunity: Boolean(values.createOpportunity), opportunityName: values.opportunityName ?? undefined };
      const result = await api<Record<string, string>>(`/api/crm/leads/${lead.id}/convert`, { json: body });
      invalidate();
      setOpen(false);
      message.success(mode === 'member' ? 'Lead converted. The referral is ready for intake.' : 'Lead converted to a partner organization.');
      navigate(result.referralId ? `/o/referral/${result.referralId}` : `/o/organization/${result.organizationId}`);
    } catch (e) { message.error(e instanceof Error ? e.message : 'Could not convert the lead.'); } finally { setBusy(false); }
  };

  return (
    <>
      <Button icon={<SwapOutlined />} onClick={() => setOpen(true)}>Convert</Button>
      <Modal title="Convert this lead" open={open} onCancel={() => setOpen(false)} okText="Convert" okButtonProps={{ loading: busy }} onOk={() => form.submit()} width={640} destroyOnHidden>
        <Form form={form} layout="vertical" onFinish={(v) => void submit(v)} initialValues={{ dateOfBirth: lead.date_of_birth ?? undefined, lastName: lead.last_name ?? undefined, organizationName: lead.company ?? undefined, createOpportunity: true }}>
          {canMember && canPartner && (
            <Form.Item label="What is this lead?">
              <Segmented block value={mode} onChange={(value) => setMode(value as 'member' | 'partner')} options={[{ value: 'member', label: 'A person who needs services' }, { value: 'partner', label: 'A partner organization' }]} />
            </Form.Item>
          )}
          {mode === 'member' ? (
            <>
              <Typography.Paragraph type="secondary">Creates a member record (or uses an existing one) and a referral for intake to review. The lead’s notes and calls are copied to the member.</Typography.Paragraph>
              <Form.Item name="lastName" label="Last name" rules={[{ required: memberChoice === 'new', message: 'Enter the last name.' }]}><Input maxLength={255} /></Form.Item>
              <Form.Item name="dateOfBirth" label="Date of birth" rules={[{ required: memberChoice === 'new', message: 'Enter the date of birth.' }]}><DateInput /></Form.Item>
              {memberMatches.data?.candidates.length ? (
                <Form.Item label="This person may already be a member">
                  <Radio.Group value={memberChoice} onChange={(e) => { touched.current = true; setMemberChoice(e.target.value); }}>
                    <Space orientation="vertical">
                      {memberMatches.data.candidates.map((c) => <Radio key={c.id} value={c.id}>Use existing member <strong>{c.name}</strong> <Typography.Text type="secondary">({c.reasons.join(', ')})</Typography.Text></Radio>)}
                      <Radio value="new">None of these. Create a new member.</Radio>
                    </Space>
                  </Radio.Group>
                </Form.Item>
              ) : null}
              <Form.Item name="programId" label="Program they are referred to" rules={[{ required: true, message: 'Choose a program.' }]}><LookupInput object="program" filters={[{ field: 'status', op: 'in', value: ['active'] }]} /></Form.Item>
              <Form.Item name="payerId" label="Health plan or payer (if known)"><LookupInput object="payer" /></Form.Item>
            </>
          ) : (
            <>
              <Typography.Paragraph type="secondary">Creates the organization (or uses an existing one), adds this person as a contact there, and can open an opportunity to track the partnership.</Typography.Paragraph>
              <Form.Item name="organizationName" label="Organization name" rules={[{ required: orgChoice === 'new', message: 'Enter the organization name.' }]}><Input maxLength={255} /></Form.Item>
              {orgMatches.data?.candidates.length ? (
                <Form.Item label="This organization may already exist">
                  <Radio.Group value={orgChoice} onChange={(e) => setOrgChoice(e.target.value)}>
                    <Space orientation="vertical">
                      {orgMatches.data.candidates.map((c) => <Radio key={c.id} value={c.id}>Use existing <strong>{c.name}</strong> <Typography.Text type="secondary">({c.reasons.join(', ')})</Typography.Text></Radio>)}
                      <Radio value="new">None of these. Create a new organization.</Radio>
                    </Space>
                  </Radio.Group>
                </Form.Item>
              ) : null}
              <Form.Item name="lastName" label="Contact’s last name" rules={[{ required: true, message: 'Enter the last name.' }]}><Input maxLength={255} /></Form.Item>
              {can('opportunity.create') && <Form.Item name="createOpportunity" valuePropName="checked" className="ss-tight"><Checkbox>Open an opportunity to track this partnership</Checkbox></Form.Item>}
              <Form.Item name="opportunityName" label="Opportunity name"><Input maxLength={255} placeholder={`Partnership with ${String(lead.company ?? lead.first_name)}`} /></Form.Item>
            </>
          )}
          <Alert type="info" showIcon title="The lead is kept and marked Converted, with links to what was created." />
        </Form>
      </Modal>
    </>
  );
}
