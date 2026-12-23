import { App, Button, Card, Checkbox, Col, ColorPicker, Form, Input, Row, Select, Typography } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { DEFAULT_BRAND } from '../../theme';

const ZONES = ['America/Los_Angeles', 'America/Denver', 'America/Phoenix', 'America/Chicago', 'America/New_York', 'America/Anchorage', 'Pacific/Honolulu'];

export function AgencySetup() {
  const { meta, refresh } = useMeta();
  const { message } = App.useApp();
  const [busy, setBusy] = useState(false);
  const a = meta.agency;
  const submit = async (values: Record<string, string | undefined>) => {
    setBusy(true);
    try {
      await api('/api/setup/agency', {
        method: 'PATCH',
        json: {
          name: values.name, legalName: values.legalName || null, npi: values.npi || null, taxId: values.taxId || null, timezone: values.timezone, phone: values.phone || null,
          address: { street: values.street ?? '', city: values.city ?? '', state: values.state ?? '', zip: values.zip ?? '' },
          branding: { primaryColor: values.primaryColor || DEFAULT_BRAND, appName: values.appName ?? '', logoUrl: values.logoUrl ?? '', printLogo: Boolean(values.printLogo), printHeader: values.printHeader ?? '', printFooter: values.printFooter ?? '' },
        },
      });
      await refresh();
      message.success('Agency profile saved');
    } catch (e) { message.error(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); }
  };
  return (
    <div className="ss-page">
      <header className="ss-page-head"><div><Typography.Title level={3} className="ss-page-title">Agency profile</Typography.Title></div></header>
      <Form layout="vertical" onFinish={submit} initialValues={{ name: a.name, legalName: a.legal_name, npi: a.npi, taxId: a.tax_id, timezone: a.timezone, phone: a.phone, ...(a.address ?? {}), primaryColor: a.branding.primaryColor ?? DEFAULT_BRAND, appName: a.branding.appName, logoUrl: a.branding.logoUrl, printLogo: a.branding.printLogo ?? false, printHeader: a.branding.printHeader, printFooter: a.branding.printFooter }}>
        <Row gutter={[16, 16]}>
          <Col xs={24} xl={14}>
            <Card title="Organization">
              <Row gutter={16}>
                <Col xs={24} md={12}><Form.Item name="name" label="Agency name" rules={[{ required: true, message: 'Agency name is required.' }]}><Input maxLength={120} /></Form.Item></Col>
                <Col xs={24} md={12}><Form.Item name="legalName" label="Legal name"><Input maxLength={200} /></Form.Item></Col>
                <Col xs={24} md={8}><Form.Item name="npi" label="Organization NPI" rules={[{ pattern: /^\d{10}$/, message: 'Enter a valid 10-digit NPI.' }]}><Input maxLength={10} inputMode="numeric" /></Form.Item></Col>
                <Col xs={24} md={8}><Form.Item name="taxId" label="Tax ID (EIN)" normalize={(v: string) => v?.replace(/[\s-]/g, '')} rules={[{ pattern: /^\d{9}$/, message: 'Enter a valid 9-digit tax ID.' }]}><Input maxLength={11} inputMode="numeric" /></Form.Item></Col>
                <Col xs={24} md={8}><Form.Item name="phone" label="Phone"><Input maxLength={30} inputMode="tel" /></Form.Item></Col>
                <Col xs={24}><Form.Item name="street" label="Street address"><Input maxLength={200} /></Form.Item></Col>
                <Col xs={24} md={10}><Form.Item name="city" label="City"><Input maxLength={80} /></Form.Item></Col>
                <Col xs={12} md={6}><Form.Item name="state" label="State"><Input maxLength={2} /></Form.Item></Col>
                <Col xs={12} md={8}><Form.Item name="zip" label="ZIP code"><Input maxLength={10} /></Form.Item></Col>
                <Col xs={24} md={12}><Form.Item name="timezone" label="Time zone" rules={[{ required: true, message: 'Time zone is required.' }]}><Select showSearch options={ZONES.map((z) => ({ value: z, label: z.replace('_', ' ') }))} /></Form.Item></Col>
              </Row>
            </Card>
          </Col>
          <Col xs={24} xl={10}>
            <Card title="Branding">
              <Form.Item name="appName" label="App name"><Input maxLength={40} /></Form.Item>
              <Form.Item name="logoUrl" label="Logo URL"><Input maxLength={500} placeholder="https://" /></Form.Item>
              <Form.Item name="primaryColor" label="Brand color" getValueFromEvent={(color: { toHexString: () => string }) => color.toHexString()}><ColorPicker showText disabledAlpha presets={[{ label: 'Suggested', colors: [DEFAULT_BRAND, '#1d4ed8', '#0369a1', '#15803d', '#b45309', '#be123c', '#334155'] }]} /></Form.Item>
            </Card>
            <Card title="Printed pages" className="ss-gap-top">
              <Form.Item name="printLogo" valuePropName="checked"><Checkbox>Print the logo</Checkbox></Form.Item>
              <Form.Item name="printHeader" label="Line under the agency name"><Input maxLength={200} placeholder="Address, phone, fax" /></Form.Item>
              <Form.Item name="printFooter" label="Footer"><Input.TextArea rows={2} maxLength={300} /></Form.Item>
            </Card>
          </Col>
        </Row>
        <div className="ss-modal-actions"><Button type="primary" htmlType="submit" loading={busy}>Save</Button></div>
      </Form>
    </div>
  );
}
