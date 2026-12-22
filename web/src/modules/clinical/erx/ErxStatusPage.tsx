// E-prescribing: an honest status page. SupportSync does not send prescriptions today.
import { CheckCircleOutlined, CloseCircleOutlined, DisconnectOutlined } from '@ant-design/icons';
import { Card, Tag, Typography } from 'antd';
import { useClinical } from '../api';
import { Loadable, PageHead } from '../shared';

interface ErxStatus { provider: string; connected: boolean; message: string; capabilities: Record<string, boolean> }
const CAPABILITIES: Array<{ key: string; label: string; detail: string }> = [
  { key: 'sendPrescriptions', label: 'Send prescriptions (eRx)', detail: '' },
  { key: 'medicationHistory', label: 'Medication history', detail: '' },
  { key: 'controlledSubstances', label: 'Controlled substances (EPCS)', detail: '' },
];
const NEEDED = [
  'Signed contract and business associate agreement with the e-prescribing vendor',
  'Vendor credentials entered by an administrator',
  'Identity proofing for each prescriber (EPCS also requires two-factor authentication)',
  'DEA number and state license on each prescriber’s staff record',
];

export function ErxStatusPage() {
  const query = useClinical<ErxStatus>(['erx-status'], '/erx/status');
  return (
    <div className="ss-page cls-erx">
      <PageHead title="E-prescribing" />
      <Loadable query={query}>
        {(status) => (
          <div className="cl-stack">
            <div className={`cls-erx-hero ${status.connected ? 'cls-erx-on' : 'cls-erx-off'}`} role="status">
              <span className="cls-erx-icon" aria-hidden>{status.connected ? <CheckCircleOutlined /> : <DisconnectOutlined />}</span>
              <div>
                <Typography.Title level={3} className="cls-erx-title">{status.connected ? 'Connected' : 'Not connected'}</Typography.Title>
                <Typography.Paragraph className="cls-erx-text">{status.message}</Typography.Paragraph>
                <Typography.Text type="secondary">Vendor: {status.provider}</Typography.Text>
              </div>
            </div>
            <div className="cls-erx-grid">
              <Card size="small" title="Capabilities" className="cl-card">
                <ul className="cls-erx-list">
                  {CAPABILITIES.map((c) => {
                    const on = status.capabilities[c.key] === true;
                    return (
                      <li key={c.key}>
                        <span className={on ? 'cls-good' : 'cl-muted'} aria-hidden>{on ? <CheckCircleOutlined /> : <CloseCircleOutlined />}</span>
                        <div><Typography.Text strong>{c.label}</Typography.Text> <Tag color={on ? 'green' : undefined} variant="outlined">{on ? 'Available' : 'Not available'}</Tag></div>
                      </li>
                    );
                  })}
                </ul>
              </Card>
              <Card size="small" title="Requirements" className="cl-card">
                <ol className="cls-erx-steps">{NEEDED.map((n) => <li key={n}>{n}</li>)}</ol>
              </Card>
            </div>
          </div>
        )}
      </Loadable>
    </div>
  );
}
