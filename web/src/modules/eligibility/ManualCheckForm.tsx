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
      message.success('Check recorded');
      onSaved(saved);
      onClose();
    } catch (error) {
      if (error instanceof ApiError && error.fields.length) form.setFields(error.fields.map((f) => ({ name: f.path, errors: [f.message] })));
      message.error(errorText(error, 'Could not record the check.'));
    } finally { setBusy(false); }
  };

  return (
    <Modal
      title={`Record a check made by hand${memberName ? ` for ${memberName}` : ''}`} open={open} onCancel={onClose} width={720} destroyOnHidden
      okText="Record check" okButtonProps={{ loading: busy }} onOk={() => form.submit()}
    >
      <Alert
        type="info" showIcon className="ss-gap-bottom"
        title={payer ? `${payer.name} is checked by hand` : 'This payer is checked by hand'}
        description={
          <span>
            Look the member up with the payer, then write down what you saw.{' '}
            {payer?.portalUrl && /^https?:\/\//.test(payer.portalUrl) ? <a href={payer.portalUrl} target="_blank" rel="noreferrer noopener">Open the payer’s portal <ExportOutlined /></a> : 'No portal address is saved for this payer. An administrator can add it on the payer’s record.'}
          </span>
        }
      />
      <Form form={form} layout="vertical" requiredMark="optional" onFinish={(v) => void submit(v)} initialValues={{ serviceDate: serviceDate ?? undefined, source: 'portal', medicare: false }}>
        <Form.Item name="result" label="What did the payer show?" rules={[{ required: true, message: 'Choose what the payer showed.' }]}>
          <Radio.Group
            options={[{ value: 'active', label: 'Coverage is active' }, { value: 'inactive', label: 'Coverage is not active' }, { value: 'not_found', label: 'The payer could not find the member' }]}
          />
        </Form.Item>
        <Row gutter={16}>
          <Col xs={24} sm={12}><Form.Item name="serviceDate" label="Date of service you asked about"><DateInput /></Form.Item></Col>
          <Col xs={24} sm={12}>
            <Form.Item name="source" label="Where you looked">
              <Select options={[{ value: 'portal', label: 'The payer’s portal' }, { value: 'phone', label: 'By phone' }, { value: 'letter', label: 'A letter or notice' }, { value: 'other', label: 'Somewhere else' }]} />
            </Form.Item>
          </Col>
        </Row>
        {result === 'active' && (
          <Row gutter={16}>
            <Col xs={24} sm={12}><Form.Item name="planName" label="Plan"><Input maxLength={200} autoComplete="off" /></Form.Item></Col>
            <Col xs={24} sm={12}><Form.Item name="managedCarePlan" label="Managed care plan"><Input maxLength={200} autoComplete="off" /></Form.Item></Col>
            <Col xs={24} sm={12}><Form.Item name="coverageStart" label="Coverage starts"><DateInput /></Form.Item></Col>
            <Col xs={24} sm={12}><Form.Item name="coverageEnd" label="Coverage ends"><DateInput /></Form.Item></Col>
            <Col xs={12} sm={6}><Form.Item name="aidCode" label="Medi-Cal aid code"><Input maxLength={4} autoComplete="off" /></Form.Item></Col>
            <Col xs={12} sm={6}><Form.Item name="countyCode" label="County code"><Input maxLength={4} autoComplete="off" /></Form.Item></Col>
            <Col xs={24} sm={12}><Form.Item name="shareOfCost" label="Share of cost each month" extra="Enter 0 when the payer shows none."><InputNumber className="ss-full" prefix="$" min={0} max={100000} precision={2} /></Form.Item></Col>
            <Col xs={24} sm={12}><Form.Item name="primaryCareProvider" label="Primary care provider"><Input maxLength={200} autoComplete="off" /></Form.Item></Col>
            <Col xs={24} sm={12}><Form.Item name="otherCoverage" label="Other health coverage" extra="Separate more than one with a semicolon."><Input maxLength={500} autoComplete="off" /></Form.Item></Col>
            <Col xs={24}><Form.Item name="medicare" label="Also has Medicare" valuePropName="checked"><Switch checkedChildren="Yes" unCheckedChildren="No" /></Form.Item></Col>
          </Row>
        )}
        {result === 'inactive' && <Form.Item name="coverageEnd" label="Date coverage ended (if shown)"><DateInput /></Form.Item>}
        <Form.Item
          name="evidenceNote" label="What you looked at and what it showed"
          rules={[{ required: true, whitespace: true, message: 'Describe what you looked at and what it showed.' }, { min: 3, message: 'Describe what you looked at and what it showed.' }]}
        >
          <Input.TextArea autoSize={{ minRows: 3, maxRows: 8 }} maxLength={4000} showCount placeholder="For example: Looked the member up on the payer’s portal by member ID and date of birth. The eligibility page showed active coverage for this month." />
        </Form.Item>
        <Form.Item name="evidenceReference" label="Where the screenshot or saved page is kept" extra="A document number or a link. Do not paste the screenshot’s contents here.">
          <Input maxLength={500} autoComplete="off" />
        </Form.Item>
      </Form>
    </Modal>
  );
}
