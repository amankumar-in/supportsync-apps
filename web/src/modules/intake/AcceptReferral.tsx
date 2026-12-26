// What a person confirms when a referral becomes a case (research flow phase 2): who the member is, that Medi-Cal is
// active, whether another program already gives care management, and who leads the case.
import { SafetyCertificateOutlined } from '@ant-design/icons';
import { Alert, App, Button, Descriptions, Form, Input, Modal, Radio, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, ApiError } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { UserInput } from '../../platform/FieldInput';
import { ScanCardButton } from '../cards/ScanCardButton';
import { runCheck, useEligibilityOptions } from '../eligibility/data';
import { ManualCheckForm, refusalOf, type Refusal } from '../eligibility/ManualCheckForm';

const CARE_ROLES = ['care_manager', 'clinician', 'trainee', 'supervisor'];
interface Answers { otherProgram: 'no' | 'yes' | 'later'; otherProgramName?: string; careManagerId?: string; backupCareManagerId?: string; eligibilityReason?: string; dualConfirmed?: string }
interface Props {
  open: boolean; referral: RecordRow; member: { id: string; number: string; name: string } | null; minor: boolean; conflicts: number; /** Why ECM may not apply to somebody with both Medicare and Medi-Cal. */ dual?: string | null;
  eligibility: { id: string; active: boolean | null; checked_on: string; payer: string | null } | null;
  careTeam: { care_manager_id: string | null; backup_care_manager_id: string | null } | null;
  /** Whether the program is ECM. The check for a program that duplicates this one is asked for every program (a Community Supports step and the gate of Complex Care Management read it); only its words name ECM. */ ecm: boolean;
  onClose: () => void; onChecked: () => void; onAccepted: (episodeId: string | null, memberId: string | null) => void;
}

export function AcceptReferral({ open, ecm, referral, member, minor, conflicts, dual, eligibility, careTeam, onClose, onChecked, onAccepted }: Props) {
  const { option, can } = useMeta();
  const { message } = App.useApp();
  const [form] = Form.useForm<Answers>();
  const other = Form.useWatch('otherProgram', form);
  const lead = Form.useWatch('careManagerId', form);
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [byHand, setByHand] = useState<Refusal | null>(null); const payers = useEligibilityOptions();
  const check = async () => {
    if (!member) return;
    setChecking(true); setProblem(null);
    try { await runCheck({ memberId: member.id }); onChecked(); } catch (e) { if (e instanceof ApiError && e.code === 'manual_check') setByHand(refusalOf(e)); else setProblem((e as Error).message); } finally { setChecking(false); }
  };
  const save = async (answers: Answers) => {
    setSaving(true); setProblem(null);
    try {
      const saved = await api<RecordRow>(`/api/intake/referrals/${referral.id}/accept`, { json: answers });
      void message.success('Referral accepted');
      onAccepted(saved.episode_id ? String(saved.episode_id) : null, saved.member_id ? String(saved.member_id) : member?.id ?? null);
    } catch (e) { setProblem((e as Error).message); } finally { setSaving(false); }
  };
  return (<>
    <Modal title="Accept referral" open={open} onCancel={onClose} okText="Accept referral" confirmLoading={saving} onOk={() => form.submit()} width={640} destroyOnHidden>
      <Descriptions size="small" column={1} className="ss-gap-bottom" items={[
        { key: 'member', label: 'Member', children: member ? <span>{member.name} · {member.number}</span> : 'New member' },
        ...(minor ? [{ key: 'guardian', label: 'Guardian consent', children: option('yes_no_unsure', referral.guardian_consent)?.label ?? 'Not answered' }] : []),
        { key: 'coverage', label: 'Eligibility', children: (
          <span className="l-mid l-iflex l-wrap l-g8">
            {eligibility ? <><Tag variant="filled" color={eligibility.active ? 'green' : 'red'}>{eligibility.active ? 'Active' : 'Not active'}</Tag><Link to={`/o/eligibility_check/${eligibility.id}`} target="_blank">{[eligibility.payer, formatDate(eligibility.checked_on)].filter(Boolean).join(' · ')}</Link></> : <Typography.Text type="warning">Not checked</Typography.Text>}
            {can('eligibility_check.create') && member && <Button size="small" icon={<SafetyCertificateOutlined />} loading={checking} onClick={() => void check()}>Check eligibility</Button>}
            {member && <ScanCardButton size="small" kind="insurance" memberId={member.id} onSaved={(r) => { if (r.checkEligibility) void check(); }} />}
          </span>
        ) },
      ]} />
      {minor && referral.guardian_consent !== 'yes' && <Alert type="warning" showIcon className="ss-gap-bottom" title="Guardian consent is not confirmed." />}
      {conflicts > 0 && <Alert type="warning" showIcon className="ss-gap-bottom" title={`${conflicts} ${conflicts === 1 ? 'value differs' : 'values differ'} between the referral and the member record.`} />}
      <Form form={form} layout="vertical" onFinish={(v) => void save(v)} initialValues={{ careManagerId: careTeam?.care_manager_id ?? undefined, backupCareManagerId: careTeam?.backup_care_manager_id ?? undefined }}>
        {eligibility?.active === false && <Form.Item name="eligibilityReason" label="Reason for accepting without active coverage" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input maxLength={200} /></Form.Item>}
        {dual && <Form.Item name="dualConfirmed" label="Who at the plan confirmed ECM, and when?" extra={dual} rules={[{ required: true, whitespace: true, message: 'Who at the plan confirmed ECM is required.' }]}><Input maxLength={200} /></Form.Item>}
        <Form.Item name="otherProgram" label={ecm ? 'Is the member in another care management program that duplicates ECM?' : 'Is the member in another program that duplicates this one?'} rules={[{ required: true, message: 'Select an answer.' }]}>
          <Radio.Group options={[{ value: 'no', label: 'No' }, { value: 'yes', label: 'Yes' }, { value: 'later', label: 'Not screened yet' }]} />
        </Form.Item>
        {other === 'yes' && <Form.Item name="otherProgramName" label="Program" rules={[{ required: true, whitespace: true, message: 'Program is required.' }]}><Input maxLength={250} /></Form.Item>}
        <div className="ri-accept-team">
          <Form.Item name="careManagerId" label="Lead care manager"><UserInput roles={CARE_ROLES} members /></Form.Item>
          <Form.Item name="backupCareManagerId" label="Backup care manager" rules={[{ validator: (_, v) => (v && v === lead ? Promise.reject(new Error('The backup must be someone other than the care manager.')) : Promise.resolve()) }]}><UserInput roles={CARE_ROLES} members /></Form.Item>
        </div>
      </Form>
      {problem && <Alert type="error" showIcon title={problem} />}
    </Modal>
    {member && <ManualCheckForm open={open && byHand !== null} onClose={() => setByHand(null)} memberId={member.id} memberName={member.name} payer={payers.data?.payers.find((p) => p.id === referral.payer_id) ?? null} why={byHand} onSaved={onChecked} />}
  </>);
}
