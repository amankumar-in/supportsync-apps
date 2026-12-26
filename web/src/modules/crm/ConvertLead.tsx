import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Form, Input, Modal, Radio } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { listRecords, useInvalidateRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { DateInput, LookupInput } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import { Notice } from '../../ui/Page';
import { useLeadCheck } from './LeadSide';

interface Candidate { id: string; name: string; reasons: string[]; score?: number }
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** Is this someone already on file? "Not sure" keeps the records apart and asks a supervisor. */
function OnFile({ of, one, value, missing, onChange }: { of: Candidate[]; one: string; value: string; missing: boolean; onChange: (v: string) => void }) {
  return (
    <Form.Item label="Already on file?" required validateStatus={missing ? 'error' : undefined} help={missing ? 'Choose one.' : undefined}>
      <Radio.Group className="crm-same l-grid l-g4" value={value} onChange={(e) => onChange(e.target.value as string)}>
        {of.map((c) => <Radio key={c.id} value={c.id}><b>{c.name}</b><span>{c.reasons.map((x, i) => (i ? lower(x) : x)).join(', ')}</span></Radio>)}
        <Radio value="new">No, create a new {one}</Radio>
        <Radio value="unsure">Not sure<span>Creates a new {one}. A supervisor checks.</span></Radio>
      </Radio.Group>
    </Form.Item>
  );
}

/** Turns a lead into a member with a referral, or into a partner organization with a contact and an opportunity. */
export function ConvertLeadButton({ lead, main }: { lead: RecordRow; main?: boolean }) {
  const { can } = useMeta();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const invalidate = useInvalidateRecords();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'member' | 'partner'>(lead.type === 'partner' ? 'partner' : 'member');
  const [memberChoice, setMemberChoice] = useState<string>('');
  const [orgChoice, setOrgChoice] = useState<string>('');
  const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const [asked, setAsked] = useState(false);
  const isNew = (choice: string) => !choice || choice === 'new' || choice === 'unsure';
  const [form] = Form.useForm();
  const dob = Form.useWatch('dateOfBirth', form) as string | undefined;
  const lastName = Form.useWatch('lastName', form) as string | undefined;
  const orgName = Form.useWatch('organizationName', form) as string | undefined; const withDeal = Form.useWatch('createOpportunity', form) as boolean | undefined;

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
  useEffect(() => { if (open && lead.program_id && !form.getFieldValue('programId')) form.setFieldValue('programId', lead.program_id); }, [open, lead.program_id, form]);
  // The plan that already said yes for this person.
  const checked = useLeadCheck(lead.id, open && mode === 'member' && can('eligibility_check.view')); const activePlan = checked.data?.active === true ? checked.data.payer_id : null;
  useEffect(() => { if (open && activePlan && !form.getFieldValue('payerId')) form.setFieldValue('payerId', activePlan);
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
    if (exact && !touched.current && !memberChoice) setMemberChoice(exact.id);
  }, [memberMatches.data, memberChoice]);

  if (lead.status === 'converted' || !can('lead.edit')) return null;
  const canMember = can('member.create') && can('referral.create');
  const canPartner = can('organization.create') && can('contact.create');
  if (!canMember && !canPartner) return null;

  const submit = async (values: Record<string, unknown>) => {
    // A match is never passed over in silence: someone says whether it is the same.
    if (mode === 'member' ? memberMatches.data?.candidates.length && !memberChoice : orgMatches.data?.candidates.length && !orgChoice) { setAsked(true); return; }
    setBusy(true); setProblem(null); const unsure = (choice: string, list?: Candidate[]) => (choice === 'unsure' ? list?.map((c) => c.id) : undefined);
    try {
      const body = mode === 'member'
        ? { mode, programId: values.programId, payerId: values.payerId ?? undefined, dateOfBirth: values.dateOfBirth ?? undefined, lastName: values.lastName ?? undefined, existingMemberId: isNew(memberChoice) ? undefined : memberChoice, unsureIds: unsure(memberChoice, memberMatches.data?.candidates) }
        : { mode, lastName: values.lastName ?? undefined, organizationName: values.organizationName ?? undefined, existingOrganizationId: isNew(orgChoice) ? undefined : orgChoice, unsureIds: unsure(orgChoice, orgMatches.data?.candidates), createOpportunity: Boolean(values.createOpportunity), opportunityName: (values.opportunityName as string | undefined)?.trim() || undefined };
      const result = await api<Record<string, string>>(`/api/crm/leads/${lead.id}/convert`, { json: body });
      invalidate();
      setOpen(false);
      message.success(result.restricted ? 'Lead converted. The referral is restricted.' : 'Lead converted');
      navigate(result.restricted ? `/o/member/${result.memberId}` : result.referralId ? `/o/referral/${result.referralId}` : `/o/organization/${result.organizationId}`);
    } catch (e) { setProblem(e instanceof Error ? e.message : 'Could not convert the lead.'); } finally { setBusy(false); }
  };

  return (
    <>
      <Button type={main ? 'primary' : undefined} onClick={() => setOpen(true)}>Convert lead</Button>
      <Modal title="Convert lead" open={open} onCancel={() => setOpen(false)} okText="Convert lead" okButtonProps={{ loading: busy }} onOk={() => form.submit()} width={640} destroyOnHidden>
        <Notice of={[problem && { tone: 'bad', title: problem }]} />
        <Form form={form} layout="vertical" onFinish={(v) => void submit(v)} initialValues={{ dateOfBirth: lead.date_of_birth ?? undefined, lastName: lead.last_name ?? undefined, organizationName: lead.company ?? undefined, createOpportunity: true }}>
          {canMember && canPartner && (
            <Form.Item label="Convert to"><Choose label="Convert to" value={mode} onChange={(v) => { setMode(v); setProblem(null); }} options={[{ value: 'member', label: 'Member' }, { value: 'partner', label: 'Partner' }]} /></Form.Item>
          )}
          {mode === 'member' ? (
            <>
              <Form.Item name="lastName" label="Last name" rules={[{ required: isNew(memberChoice), message: 'Last name is required.' }]}><Input maxLength={255} /></Form.Item>
              <Form.Item name="dateOfBirth" label="Date of birth" rules={[{ required: isNew(memberChoice), message: 'Date of birth is required.' }]}><DateInput /></Form.Item>
              {memberMatches.data?.candidates.length ? <OnFile of={memberMatches.data.candidates} one="member" value={memberChoice} missing={asked && !memberChoice} onChange={(v) => { touched.current = true; setMemberChoice(v); }} /> : null}
              <Form.Item name="programId" label="Program" rules={[{ required: true, message: 'Program is required.' }]}><LookupInput object="program" filters={[{ field: 'status', op: 'in', value: ['active'] }]} /></Form.Item>
              <Form.Item name="payerId" label="Payer"><LookupInput object="payer" /></Form.Item>
            </>
          ) : (
            <>
              <Form.Item name="organizationName" label="Organization name" rules={[{ required: isNew(orgChoice), message: 'Organization name is required.' }]}><Input maxLength={255} /></Form.Item>
              {orgMatches.data?.candidates.length ? <OnFile of={orgMatches.data.candidates} one="organization" value={orgChoice} missing={asked && !orgChoice} onChange={setOrgChoice} /> : null}
              <Form.Item name="lastName" label="Contact last name" rules={[{ required: true, message: 'Contact last name is required.' }]}><Input maxLength={255} /></Form.Item>
              {can('opportunity.create') && <Form.Item name="createOpportunity" valuePropName="checked"><Checkbox>Create opportunity</Checkbox></Form.Item>}
              {can('opportunity.create') && withDeal && <Form.Item name="opportunityName" label="Opportunity name"><Input maxLength={255} placeholder={`Partnership with ${orgName || lead.company || lead.first_name}`} /></Form.Item>}
            </>
          )}
        </Form>
      </Modal>
    </>
  );
}
