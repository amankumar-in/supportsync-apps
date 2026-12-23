// How a visit ended, chosen by a person: the product never decides it, also not when nobody came. A completed or interrupted visit needs the member's
// consent to telehealth, so a missing one is asked for here. Precedent: SimplePractice appointment outcome. Requirements: TELE-022, 043, 051.
import { Form, Input } from 'antd';
import { Choose } from '../../ui/Choose';
import { Ask, needed, neededText } from './Ask';
import { isConsentStop, OUTCOMES, setOutcome } from './api';
import type { Tools } from './tools';

export function Outcome({ v, set, onClose, onConsent }: Pick<Tools, 'v' | 'set'> & { onClose: () => void; onConsent: () => void }) {
  const place = v.place === 'in_person'; const list = OUTCOMES.filter((o) => !(place && o.value === 'technical_failure'));
  return (
    <Ask title={v.outcome ? 'Change outcome' : 'Set outcome'} ok={v.outcome ? 'Change outcome' : 'Set outcome'} start={{ outcome: v.outcome?.value }} onClose={onClose}
      onOk={async (x: { outcome?: string; note?: string }) => { try { set(await setOutcome(v.id, x.outcome!, x.note?.trim() || null)); } catch (e) { if (isConsentStop(e) && v.checks.consent.missing.length) { window.setTimeout(onConsent, 0); return; } throw e; } }}>
      <Form.Item name="outcome" rules={needed('Outcome')}><Choose label="Outcome" options={list.map((o) => ({ value: o.value, label: o.label, note: (v.place === 'phone' && o.phone) || o.help }))} /></Form.Item>
      <Form.Item name="note" label={v.outcome ? 'Reason for the change' : 'Comments (optional)'} rules={v.outcome ? neededText('Reason for the change') : []}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={1000} /></Form.Item>
    </Ask>
  );
}
