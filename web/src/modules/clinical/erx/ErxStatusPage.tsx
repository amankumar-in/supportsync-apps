// E-prescribing: an honest status page. SupportSync does not send prescriptions today.
import { CheckCircleOutlined, CloseCircleOutlined, DisconnectOutlined } from '@ant-design/icons';
import { Card, Tag, Typography } from 'antd';
import { Link } from 'react-router';
import { useClinical } from '../api';
import { Loadable, PageHead } from '../shared';

interface ErxStatus { provider: string; connected: boolean; message: string; capabilities: Record<string, boolean> }
const CAPABILITIES: Array<{ key: string; label: string; detail: string }> = [
  { key: 'sendPrescriptions', label: 'Send prescriptions to a pharmacy', detail: 'New prescriptions, renewals, changes and cancellations.' },
  { key: 'medicationHistory', label: 'Medication history from pharmacies', detail: 'What pharmacies and benefit managers have on file, pulled with the member’s consent.' },
  { key: 'controlledSubstances', label: 'Controlled substances', detail: 'Needs identity proofing and two-factor sign-in for each prescriber.' },
];
const NEEDED = [
  'A signed contract and business associate agreement with the e-prescribing vendor.',
  'The clinic’s keys from the vendor, entered by an administrator.',
  'Identity proofing for each prescriber, done with the vendor. Controlled substances also need two-factor sign-in set up by two different people.',
  'Each prescriber’s DEA number and state licence on their staff record.',
];

export function ErxStatusPage() {
  const query = useClinical<ErxStatus>(['erx-status'], '/erx/status');
  return (
    <div className="ss-page cls-erx">
      <PageHead title="E-prescribing" sub="Whether SupportSync can send prescriptions for this agency." />
      <Loadable query={query}>
        {(status) => (
          <div className="cl-stack">
            <div className={`cls-erx-hero ${status.connected ? 'cls-erx-on' : 'cls-erx-off'}`} role="status">
              <span className="cls-erx-icon" aria-hidden>{status.connected ? <CheckCircleOutlined /> : <DisconnectOutlined />}</span>
              <div>
                <Typography.Title level={3} className="cls-erx-title">{status.connected ? 'Connected' : 'Not connected'}</Typography.Title>
                <Typography.Paragraph className="cls-erx-text">{status.message}</Typography.Paragraph>
                <Typography.Text type="secondary">E-prescribing vendor planned: {status.provider}</Typography.Text>
              </div>
            </div>
            <div className="cls-erx-grid">
              <Card size="small" title="What e-prescribing would do" className="cl-card">
                <ul className="cls-erx-list">
                  {CAPABILITIES.map((c) => {
                    const on = status.capabilities[c.key] === true;
                    return (
                      <li key={c.key}>
                        <span className={on ? 'cls-good' : 'cl-muted'} aria-hidden>{on ? <CheckCircleOutlined /> : <CloseCircleOutlined />}</span>
                        <div><div><Typography.Text strong>{c.label}</Typography.Text> <Tag color={on ? 'green' : undefined} variant="outlined">{on ? 'Available' : 'Not available'}</Tag></div><Typography.Text type="secondary">{c.detail}</Typography.Text></div>
                      </li>
                    );
                  })}
                </ul>
              </Card>
              <Card size="small" title="What is needed to connect" className="cl-card">
                <ol className="cls-erx-steps">{NEEDED.map((n) => <li key={n}>{n}</li>)}</ol>
                <Typography.Text type="secondary">There is nothing to switch on from this page yet. When the connection is built, an administrator will finish it here.</Typography.Text>
              </Card>
              <Card size="small" title="What works today without it" className="cl-card">
                <ul className="cls-erx-list">
                  <li><span className="cls-good" aria-hidden><CheckCircleOutlined /></span><div><Typography.Text strong>Medication list</Typography.Text><div><Typography.Text type="secondary">A record of what each member takes, who prescribed it and where the information came from. Open a member and go to Health record.</Typography.Text></div></div></li>
                  <li><span className="cls-good" aria-hidden><CheckCircleOutlined /></span><div><Typography.Text strong>Allergies</Typography.Text><div><Typography.Text type="secondary">Allergies and reactions, including “no known allergies”.</Typography.Text></div></div></li>
                  <li><span className="cls-good" aria-hidden><CheckCircleOutlined /></span><div><Typography.Text strong>Medication reviews</Typography.Text><div><Typography.Text type="secondary">Checking the whole list after a hospital stay, with continue, change or stop for each medication.</Typography.Text></div></div></li>
                </ul>
                <div className="cl-row"><Link to="/o/member">Find a member</Link><Link to="/clinical/hospital-follow-ups">Hospital follow-ups</Link></div>
              </Card>
            </div>
          </div>
        )}
      </Loadable>
    </div>
  );
}
