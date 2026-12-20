import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Checkbox, ConfigProvider, Form, Input, Result, Select, Spin, Typography } from 'antd';
import { useState } from 'react';
import { useParams } from 'react-router';
import { api, ApiError } from '../lib/api';
import { DateInput } from '../platform/FieldInput';
import { buildTheme } from '../theme';

interface Option { value: string; label: string }
interface PublicForm { name: string; agency: string; primaryColor: string | null; config: { heading?: string; intro?: string; thanks?: string; fields?: string[]; consentText?: string }; options: { interests: Option[]; language: Option[]; preferred_contact: Option[]; county: Option[] } }

/** The public form an agency links from its website. No sign-in; nothing about the agency's records is exposed. */
export function PublicLeadFormPage() {
  const { token } = useParams();
  const { data, isLoading, error } = useQuery({ queryKey: ['public-form', token], queryFn: () => api<PublicForm>(`/api/public/lead-forms/${token}`), retry: false });
  const [done, setDone] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (isLoading) return <div className="ss-center-screen"><Spin size="large" /></div>;
  if (error || !data) return <div className="ss-center-screen"><Result status="warning" title="This form is not available" subTitle="It may have been closed. Please contact the organization directly." /></div>;
  const has = (key: string) => data.config.fields?.includes(key);
  const submit = async (values: Record<string, unknown>) => {
    setBusy(true);
    setProblem(null);
    try { await api(`/api/public/lead-forms/${token}`, { json: values }); setDone(true); }
    catch (e) { setProblem(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.'); } finally { setBusy(false); }
  };
  return (
    <ConfigProvider theme={buildTheme(data.primaryColor ?? undefined, false, false)}>
      <div className="ss-auth">
        <Card className="ss-public-card">
          {done ? <Result status="success" title={data.config.thanks || 'Thank you. We will contact you soon.'} subTitle={data.agency} /> : (
            <>
              <Typography.Text type="secondary">{data.agency}</Typography.Text>
              <Typography.Title level={3}>{data.config.heading || 'Contact us'}</Typography.Title>
              {data.config.intro && <Typography.Paragraph>{data.config.intro}</Typography.Paragraph>}
              {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
              <Form layout="vertical" onFinish={(v) => void submit(v)} requiredMark="optional">
                <Form.Item name="first_name" label="First name" rules={[{ required: true, message: 'Enter your first name.' }]}><Input maxLength={100} autoComplete="given-name" /></Form.Item>
                {has('last_name') && <Form.Item name="last_name" label="Last name"><Input maxLength={100} autoComplete="family-name" /></Form.Item>}
                {has('company') && <Form.Item name="company" label="Organization"><Input maxLength={200} autoComplete="organization" /></Form.Item>}
                {(has('phone') || !has('email')) && <Form.Item name="phone" label="Phone"><Input maxLength={30} inputMode="tel" autoComplete="tel" /></Form.Item>}
                {has('email') && <Form.Item name="email" label="Email" rules={[{ type: 'email', message: 'Enter a valid email address.' }]}><Input maxLength={200} inputMode="email" autoComplete="email" /></Form.Item>}
                {has('preferred_contact') && <Form.Item name="preferred_contact" label="How should we contact you?"><Select allowClear options={data.options.preferred_contact} /></Form.Item>}
                {has('best_time') && <Form.Item name="best_time" label="Best time to reach you"><Input maxLength={100} /></Form.Item>}
                {has('language') && <Form.Item name="language" label="Language you prefer"><Select allowClear showSearch={{ optionFilterProp: 'label' }} options={data.options.language} /></Form.Item>}
                {has('date_of_birth') && <Form.Item name="date_of_birth" label="Date of birth"><DateInput /></Form.Item>}
                {has('zip') && <Form.Item name="zip" label="ZIP code"><Input maxLength={10} inputMode="numeric" autoComplete="postal-code" /></Form.Item>}
                {has('county') && <Form.Item name="county" label="County"><Select allowClear options={data.options.county} /></Form.Item>}
                {has('interests') && <Form.Item name="interests" label="What are you interested in?"><Checkbox.Group options={data.options.interests} className="ss-check-column" /></Form.Item>}
                {has('need') && <Form.Item name="need" label="How can we help?"><Input.TextArea autoSize={{ minRows: 3, maxRows: 8 }} maxLength={4000} /></Form.Item>}
                <Form.Item name="website" className="ss-honeypot" aria-hidden><Input tabIndex={-1} autoComplete="off" /></Form.Item>
                <Form.Item name="consent" valuePropName="checked" rules={[{ validator: (_, v) => (v ? Promise.resolve() : Promise.reject(new Error('Please tick this box so we may contact you.'))) }]}>
                  <Checkbox>{data.config.consentText || 'I agree to be contacted.'}</Checkbox>
                </Form.Item>
                <Typography.Paragraph type="secondary">Do not include medical details here. If this is an emergency, call 911.</Typography.Paragraph>
                <Button type="primary" htmlType="submit" block size="large" loading={busy}>Send</Button>
              </Form>
            </>
          )}
        </Card>
      </div>
    </ConfigProvider>
  );
}
