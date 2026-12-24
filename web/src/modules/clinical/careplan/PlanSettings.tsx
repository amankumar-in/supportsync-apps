// The agency's own rules for care plans: how often a plan is reviewed, when staff are reminded, who approves, and what the levels are called.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, InputNumber, Modal, Select, Skeleton, Switch } from 'antd';
import { useState } from 'react';
import { findRecords } from '../../../lib/lookup';
import { useMeta } from '../../../lib/meta';
import { UserInput } from '../../../platform/FieldInput';
import { searchBox } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { Notice } from '../../../ui/Page';
import { cPatch, errorText, useClinicalSettings, useRefreshClinical } from '../api';
import type { Levels } from './data';

interface Values { carePlanReviewMonths: number; carePlanReminderDays: number[]; carePlanRequiresAssessment: boolean; carePlanLevels: Levels }
const LEVELS = [['need', 'Need'], ['goal', 'Goal'], ['objective', 'Objective'], ['action', 'Action']] as const;

function Editor({ values, onClose }: { values: Values; onClose: () => void }) {
  const { message } = App.useApp(); const refresh = useRefreshClinical(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); setProblem(null);
    try { await cPatch('/settings', { ...v, carePlanReminderDays: [...new Set((v.carePlanReminderDays as Array<string | number>).map(Number))] }); void message.success('Settings saved'); refresh(); onClose(); } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open width={640} title="Care plan settings" okText="Save settings" confirmLoading={busy} onCancel={onClose} onOk={() => void save()} destroyOnHidden>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      <Form form={form} layout="vertical" initialValues={values}>
        <div className="clp-form-grid">
          <Form.Item name="carePlanReviewMonths" label="Review every" rules={[{ required: true, message: 'Review every is required.' }]}><InputNumber min={1} max={36} precision={0} suffix="months" className="ss-full" /></Form.Item>
          <Form.Item name="carePlanReminderDays" label="Remind staff" extra="Days before the review is due." rules={[{ validator: async (_, v: Array<string | number>) => { if (v.length > 5 || v.some((x) => !/^\d{1,3}$/.test(String(x)) || Number(x) > 180)) throw new Error('Use up to 5 numbers from 0 to 180.'); } }]}><Select mode="tags" open={false} suffixIcon={null} tokenSeparators={[',', ' ']} /></Form.Item>
        </div>
        <Form.Item name="carePlanRequiresAssessment" label="A signed assessment is needed before approval" valuePropName="checked"><Switch checkedChildren="Yes" unCheckedChildren="No" /></Form.Item>
        <h3 className="pl-set">What the levels are called</h3>
        <div className="pl-levels">{LEVELS.map(([key, name]) => (
          <div key={key}><Form.Item name={['carePlanLevels', key, 'label']} label={name} rules={[{ required: true, whitespace: true, message: `${name} is required.` }]}><Input maxLength={30} /></Form.Item>
            <Form.Item name={['carePlanLevels', key, 'shown']} label="Used" valuePropName="checked"><Switch aria-label={`${name} is used`} disabled={key === 'goal' || key === 'action'} /></Form.Item></div>))}</div>
        <p className="pl-none">Who reviews care plans is set in <Link to="/setup/review">Review and trainees</Link>.</p>
      </Form>
    </Modal>
  );
}
export function PlanSettings({ onClose }: { onClose: () => void }) {
  const q = useClinicalSettings(); const s = q.data?.settings as unknown as Values | undefined;
  return s ? <Editor values={{ carePlanReviewMonths: s.carePlanReviewMonths, carePlanReminderDays: s.carePlanReminderDays, carePlanRequiresAssessment: s.carePlanRequiresAssessment, carePlanLevels: s.carePlanLevels }} onClose={onClose} /> : <Modal open title="Care plan settings" footer={null} onCancel={onClose}>{q.error ? <Notice of={[{ tone: 'bad', title: errorText(q.error) }]} /> : <Skeleton active />}</Modal>;
}
