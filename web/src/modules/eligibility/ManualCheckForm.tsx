// For payers that are looked up by hand: staff record what the payer's portal (or phone line) showed,
// with a required note saying what they looked at.
import { ExportOutlined } from '@ant-design/icons';
import { Alert, App, Col, Form, Input, InputNumber, Modal, Radio, Row, Select, Switch } from 'antd';
import { useState } from 'react';
import { api, ApiError } from '../../lib/api';
import { DateInput } from '../../platform/FieldInput';
import { useEligibilityRefresh } from './data';
import { errorText } from './shared';
import type { CheckResult, PayerOption } from './types';

interface Props {
  open: boolean;
  onClose: () => void;
  memberId: string;
  memberName?: string;
  coverageId?: string | null;
  payer?: PayerOption | null;
  serviceDate?: string | null;
  onSaved: (result: CheckResult) => void;
}

export function ManualCheckForm({ open, onClose, memberId, memberName, coverageId, payer, serviceDate, onSaved }: Props) {
  const { message } = App.useApp();
  const refresh = useEligibilityRefresh();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const result = Form.useWatch('result', form) as string | undefined;

  const submit = async (values: Record<string, unknown>) => {
    setBusy(true);
    try {
      const clean = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined && v !== null && v !== ''));
      const saved = await api<CheckResult>('/api/eligibility/manual', { json: { ...clean, memberId, coverageId: coverageId ?? undefined, payerId: payer?.id ?? undefined } });
      refresh();
      message.success('Manual check recorded');
      onSaved(saved);
      onClose();
    } catch (error) {
      if (error instanceof ApiError && error.fields.length) form.setFields(error.fields.map((f) => ({ name: f.path, errors: [f.message] })));
      message.error(errorText(error, 'Could not record manual check.'));
    } finally { setBusy(false); }
  };

  return (
    <Modal
      title={`Record manual check${memberName ? `: ${memberName}` : ''}`} open={open} onCancel={onClose} width={720} destroyOnHidden
      okText="Record check" okButtonProps={{ loading: busy }} onOk={() => form.submit()}
    >
      <Alert
        type="info" showIcon className="ss-gap-bottom"
        title={payer ? `${payer.name} requires a manual check` : 'Manual check required'}
        description={
          <span>
            {payer?.portalUrl && /^https?:\/\//.test(payer.portalUrl) ? <a href={payer.portalUrl} target="_blank" rel="noreferrer noopener">Open payer portal <ExportOutlined /></a> : 'No portal address on the payer record'}
          </span>
        }
      />
      <Form form={form} layout="vertical" requiredMark="optional" onFinish={(v) => void submit(v)} initialValues={{ serviceDate: serviceDate ?? undefined, source: 'portal', medicare: false }}>
        <Form.Item name="result" label="Result" rules={[{ required: true, message: 'Result is required.' }]}>
          <Radio.Group
            options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }, { value: 'not_found', label: 'Member not found' }]}
          />
        </Form.Item>
        <Row gutter={16}>
          <Col xs={24} sm={12}><Form.Item name="serviceDate" label="Date of service"><DateInput /></Form.Item></Col>
          <Col xs={24} sm={12}>
            <Form.Item name="source" label="Source">
              <Select options={[{ value: 'portal', label: 'Payer portal' }, { value: 'phone', label: 'Phone' }, { value: 'letter', label: 'Letter' }, { value: 'other', label: 'Other' }]} />
            </Form.Item>
          </Col>
        </Row>
        {result === 'active' && (
          <Row gutter={16}>
            <Col xs={24} sm={12}><Form.Item name="planName" label="Plan"><Input maxLength={200} autoComplete="off" /></Form.Item></Col>
            <Col xs={24} sm={12}><Form.Item name="managedCarePlan" label="Managed care plan"><Input maxLength={200} autoComplete="off" /></Form.Item></Col>
            <Col xs={24} sm={12}><Form.Item name="coverageStart" label="Coverage start date"><DateInput /></Form.Item></Col>
            <Col xs={24} sm={12}><Form.Item name="coverageEnd" label="Coverage end date"><DateInput /></Form.Item></Col>
            <Col xs={12} sm={6}><Form.Item name="aidCode" label="Medi-Cal aid code"><Input maxLength={4} autoComplete="off" /></Form.Item></Col>
            <Col xs={12} sm={6}><Form.Item name="countyCode" label="County code"><Input maxLength={4} autoComplete="off" /></Form.Item></Col>
            <Col xs={24} sm={12}><Form.Item name="shareOfCost" label="Monthly share of cost"><InputNumber className="ss-full" prefix="$" min={0} max={100000} precision={2} /></Form.Item></Col>
            <Col xs={24} sm={12}><Form.Item name="primaryCareProvider" label="Primary care provider"><Input maxLength={200} autoComplete="off" /></Form.Item></Col>
            <Col xs={24} sm={12}><Form.Item name="otherCoverage" label="Other health coverage" extra="Separate multiple entries with semicolons."><Input maxLength={500} autoComplete="off" /></Form.Item></Col>
            <Col xs={24}><Form.Item name="medicare" label="Medicare" valuePropName="checked"><Switch checkedChildren="Yes" unCheckedChildren="No" /></Form.Item></Col>
          </Row>
        )}
        {result === 'inactive' && <Form.Item name="coverageEnd" label="Coverage end date"><DateInput /></Form.Item>}
        <Form.Item
          name="evidenceNote" label="Evidence"
          rules={[{ required: true, whitespace: true, message: 'Evidence is required.' }, { min: 3, message: 'Evidence is required.' }]}
        >
          <Input.TextArea autoSize={{ minRows: 3, maxRows: 8 }} maxLength={4000} showCount placeholder="Member ID and date of birth searched on payer portal; active coverage shown" />
        </Form.Item>
        <Form.Item name="evidenceReference" label="Evidence reference" extra="Document number or link">
          <Input maxLength={500} autoComplete="off" />
        </Form.Item>
      </Form>
    </Modal>
  );
}
