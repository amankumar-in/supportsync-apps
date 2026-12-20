// "Can we share this?": asks the server's sharing check and shows a plain yes or no for each kind of information.
import { CheckCircleFilled, CloseCircleFilled, SafetyCertificateOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Checkbox, Form, Input, Radio, Typography } from 'antd';
import { useState } from 'react';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DateInput, LookupInput, PicklistInput } from '../../../platform/FieldInput';
import { errorText, useToday } from '../api';
import { usePickLabel } from '../shared';
import { BASIS_LABEL, checkSharing, NEXT_LABEL, type ShareCheck } from './data';

/** The answer for each kind of information, with the reason, the basis and what to do next. */
export function ShareDecisions({ check, compact }: { check: ShareCheck; compact?: boolean }) {
  const label = usePickLabel();
  return (
    <div className="clc-decisions" role="status" aria-live="polite">
      {!compact && (
        <div className={`clc-verdict ${check.allowed ? 'clc-verdict-yes' : 'clc-verdict-no'}`}>
          {check.allowed ? <CheckCircleFilled aria-hidden /> : <CloseCircleFilled aria-hidden />}
          <span>{check.allowed ? 'Yes, this can be shared' : check.decisions.some((d) => d.allowed) ? 'Only part of this can be shared' : 'No, this cannot be shared'}</span>
        </div>
      )}
      <ul className="clc-decision-list">
        {check.decisions.map((d) => (
          <li key={d.category} className={`clc-decision ${d.allowed ? 'clc-decision-yes' : 'clc-decision-no'}`}>
            <span className="clc-decision-icon" aria-hidden>{d.allowed ? <CheckCircleFilled /> : <CloseCircleFilled />}</span>
            <div className="clc-decision-body">
              <div className="clc-decision-title"><strong>{label('disclosure_category', d.category)}</strong><span className="clc-decision-answer">{d.allowed ? 'Yes' : 'No'}</span></div>
              <div>{d.reason}</div>
              {d.allowed && d.basis !== 'none' && <div className="cl-muted cl-small">Basis: {BASIS_LABEL[d.basis] ?? d.basis}</div>}
              {!d.allowed && d.next && <div className="clc-decision-next">Next step: {NEXT_LABEL[d.next] ?? d.next}</div>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ShareCheckTool({ memberId, onLog }: { memberId: string; onLog?: (question: { recipientName: string; recipientOrganizationId: string | null; categories: string[]; purpose: string; outOfState: boolean }) => void }) {
  const { picklist, can } = useMeta();
  const today = useToday();
  const [recipientName, setRecipientName] = useState('');
  const [organizationId, setOrganizationId] = useState<string | null>(null);
  const [categories, setCategories] = useState<string[]>([]);
  const [purpose, setPurpose] = useState<string>('care_coordination');
  const [on, setOn] = useState<string>(today);
  const [outOfState, setOutOfState] = useState(false);
  const [result, setResult] = useState<ShareCheck | null>(null);
  const [asked, setAsked] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const options = picklist('disclosure_category')?.options ?? [];
  const clear = () => { setResult(null); setError(null); };

  const run = async () => {
    if (!categories.length) { setError('Choose at least one kind of information.'); return; }
    setBusy(true); setError(null);
    try {
      setResult(await checkSharing({ memberId, categories, recipientName: recipientName.trim() || null, recipientOrganizationId: organizationId, purpose, on, outOfState }));
      setAsked(`${recipientName.trim() || (organizationId ? 'the chosen organization' : 'any recipient')} on ${formatDate(on)}`);
    } catch (e) { setResult(null); setError(errorText(e)); }
    finally { setBusy(false); }
  };

  return (
    <Card className="cl-card" title={<span><SafetyCertificateOutlined /> Can we share this?</span>}>
      <Typography.Paragraph type="secondary">Check before you send anything about this member outside the agency. The answer uses the consents on file and the date of sharing. Checking changes nothing.</Typography.Paragraph>
      <Form layout="vertical" onFinish={() => void run()} className="clc-check-form">
        <div className="clc-form-grid">
          <Form.Item label="Who would receive it" htmlFor="clc-check-recipient">
            <Input id="clc-check-recipient" placeholder="Person or organization name" maxLength={250} value={recipientName} onChange={(e) => { setRecipientName(e.target.value); clear(); }} />
          </Form.Item>
          <Form.Item label="Organization on file (optional)" htmlFor="clc-check-org">
            <LookupInput id="clc-check-org" object="organization" value={organizationId ?? undefined} onChange={(v) => { setOrganizationId(v); clear(); }} />
          </Form.Item>
          <Form.Item label="Purpose" htmlFor="clc-check-purpose">
            <PicklistInput id="clc-check-purpose" picklist="disclosure_purpose" value={purpose} onChange={(v) => { setPurpose((v as string) ?? 'care_coordination'); clear(); }} />
          </Form.Item>
          <Form.Item label="Date of sharing" htmlFor="clc-check-on">
            <DateInput id="clc-check-on" value={on} onChange={(v) => { setOn(v ?? today); clear(); }} />
          </Form.Item>
        </div>
        <Form.Item label="Kinds of information" required>
          <Checkbox.Group className="clc-category-grid" value={categories} onChange={(v) => { setCategories(v as string[]); clear(); }} options={options.map((o) => ({ value: o.value, label: o.label }))} />
        </Form.Item>
        <Form.Item label="Where is the recipient?">
          <Radio.Group value={outOfState} onChange={(e) => { setOutOfState(e.target.value); clear(); }} options={[{ value: false, label: 'In California' }, { value: true, label: 'Outside California' }]} />
        </Form.Item>
        <Button type="primary" htmlType="submit" loading={busy} icon={<SafetyCertificateOutlined />}>Check</Button>
      </Form>
      {error && <Alert className="ss-gap-top" type="error" showIcon title={error} />}
      {result && (
        <div className="ss-gap-top">
          <Typography.Text type="secondary">Sharing with {asked}:</Typography.Text>
          <ShareDecisions check={result} />
          {onLog && can('disclosure.create') && result.decisions.some((d) => d.allowed) && (
            <Button className="ss-gap-top" onClick={() => onLog({ recipientName: recipientName.trim(), recipientOrganizationId: organizationId, categories: result.decisions.filter((d) => d.allowed).map((d) => d.category), purpose, outOfState })}>
              Log a disclosure of what can be shared
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}
