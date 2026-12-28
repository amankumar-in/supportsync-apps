// "May we share this?": asks the server's sharing check and shows a plain yes or no for each kind of information, with what to do about a no.
import { Button, Checkbox, Form, Input } from 'antd';
import { useState } from 'react';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DateInput, LookupInput, PicklistInput } from '../../../platform/FieldInput';
import { Rows } from '../../../ui/Cards';
import { Choose } from '../../../ui/Choose';
import { Notice, Status } from '../../../ui/Page';
import { errorText, useToday } from '../api';
import { usePickLabel } from '../shared';
import { BASIS_LABEL, checkSharing, NEXT_LABEL, type ShareCheck } from './data';

/** The answer for each kind of information, with the reason, the basis and what to do next. */
export function ShareDecisions({ check }: { check: ShareCheck }) {
  const label = usePickLabel(); const some = check.decisions.some((d) => d.allowed);
  return (
    <div role="status" aria-live="polite">
      {check.decisions.length > 1 && <p className="mpp-says"><strong>{check.allowed ? 'All of it may be shared.' : some ? 'Only part of it may be shared.' : 'None of it may be shared.'}</strong></p>}
      <Rows items={check.decisions.map((d) => ({
        key: d.category, icon: d.allowed ? 'ok' : 'failed', tone: d.allowed ? 'good' : 'warn', title: label('disclosure_category', d.category), end: <Status tone={d.allowed ? 'good' : 'bad'}>{d.allowed ? 'Allowed' : 'Not allowed'}</Status>,
        note: <>{d.reason}{d.allowed && d.basis !== 'none' && ` Basis: ${BASIS_LABEL[d.basis] ?? d.basis}.`}{!d.allowed && d.next && ` ${NEXT_LABEL[d.next] ?? d.next}`}</>,
      }))} />
    </div>
  );
}

export function ShareCheckTool({ memberId, onLog, onAsk }: { memberId: string; /** Asks the member for the consent that is missing. */ onAsk?: () => void; onLog?: (question: { recipientName: string; recipientOrganizationId: string | null; categories: string[]; purpose: string; outOfState: boolean }) => void }) {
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
    if (!categories.length) { setError('Information category is required.'); return; }
    setBusy(true); setError(null);
    try {
      setResult(await checkSharing({ memberId, categories, recipientName: recipientName.trim() || null, recipientOrganizationId: organizationId, purpose, on, outOfState }));
      setAsked(`${recipientName.trim() || (organizationId ? 'selected organization' : 'any recipient')} on ${formatDate(on)}`);
    } catch (e) { setResult(null); setError(errorText(e)); }
    finally { setBusy(false); }
  };

  return (
    <div className="mpp-stack">
      <Form layout="vertical" onFinish={() => void run()}>
        <div className="mpp-two">
          <Form.Item label="Recipient" htmlFor="clc-check-recipient">
            <Input id="clc-check-recipient" maxLength={250} value={recipientName} onChange={(e) => { setRecipientName(e.target.value); clear(); }} />
          </Form.Item>
          <Form.Item label="Organization" htmlFor="clc-check-org">
            <LookupInput id="clc-check-org" object="organization" value={organizationId ?? undefined} onChange={(v) => { setOrganizationId(v); clear(); }} />
          </Form.Item>
          <Form.Item required label="Purpose" htmlFor="clc-check-purpose">
            <PicklistInput id="clc-check-purpose" picklist="disclosure_purpose" value={purpose} onChange={(v) => { setPurpose((v as string) ?? 'care_coordination'); clear(); }} />
          </Form.Item>
          <Form.Item required label="Disclosure date" htmlFor="clc-check-on">
            <DateInput id="clc-check-on" value={on} onChange={(v) => { setOn(v ?? today); clear(); }} />
          </Form.Item>
        </div>
        <Form.Item label="Information categories" required>
          <Checkbox.Group className="mpp-ticks" value={categories} onChange={(v) => { setCategories(v as string[]); clear(); }} options={options.map((o) => ({ value: o.value, label: o.label }))} />
        </Form.Item>
        <Form.Item required label="Recipient location">
          <Choose label="Recipient location" value={outOfState ? 'out' : 'in'} onChange={(v) => { setOutOfState(v === 'out'); clear(); }} options={[{ value: 'in', label: 'In California' }, { value: 'out', label: 'Outside California' }]} />
        </Form.Item>
        <Button type={result ? 'default' : 'primary'} htmlType="submit" loading={busy}>Check</Button>
      </Form>
      <Notice of={[error && { tone: 'bad', title: error }]} />
      {result && (
        <div>
          <p className="l-quiet">For {asked}</p>
          <ShareDecisions check={result} />
          <div className="mpp-acts ss-gap-top">
            {onLog && can('disclosure.create') && result.decisions.some((d) => d.allowed) && <Button type="primary" onClick={() => onLog({ recipientName: recipientName.trim(), recipientOrganizationId: organizationId, categories: result.decisions.filter((d) => d.allowed).map((d) => d.category), purpose, outOfState })}>Log a disclosure</Button>}
            {onAsk && result.decisions.some((d) => !d.allowed && d.next === 'offer_consent') && <Button onClick={onAsk}>Ask for a consent</Button>}
          </div>
        </div>
      )}
    </div>
  );
}
