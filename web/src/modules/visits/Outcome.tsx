// How a visit ended, chosen by a person: the product never decides it, also not when nobody came. A completed or interrupted visit needs the member's
// consent to telehealth, so a missing one is asked for here. Precedent: SimplePractice appointment outcome. Requirements: TELE-022, 043, 051.
import { Form, Input } from 'antd';
import { Choose } from '../../ui/Choose';
import { Ask, needed, neededText } from './Ask';
import { isConsentStop, OUTCOMES, setOutcome } from './api';
import type { Tools } from './tools';

export function Outcome({ v, set, onClose, onConsent }: Pick<Tools, 'v' | 'set'> & { onClose: () => void; /** The consent is asked for first; the outcome chosen here is then set by itself. */ onConsent: (outcome: { value: string; label: string; note: string | null }) => void }) {
  /** Who came without having agreed, while others did: the group is completed for those. */ const came = (v.group?.members ?? []).filter((m) => m.came); const without = came.filter((m) => m.consent === 'missing').map((m) => m.name); const open = without.length < came.length ? without : []; const place = v.place === 'in_person'; const list = OUTCOMES.filter((o) => !(place && o.value === 'technical_failure'));
  return (
    <Ask title={v.outcome ? 'Change outcome' : 'Set outcome'} ok={v.outcome ? 'Change outcome' : 'Set outcome'} start={{ outcome: v.outcome?.value }} onClose={onClose}
      onOk={async (x: { outcome?: string; note?: string }) => { try { set(await setOutcome(v.id, x.outcome!, x.note?.trim() || null)); } catch (e) { if (isConsentStop(e) && v.checks.consent.missing.length) { window.setTimeout(() => onConsent({ value: x.outcome!, label: list.find((o) => o.value === x.outcome)?.label ?? '', note: x.note?.trim() || null }), 0); return; } throw e; } }}>
      {open.length > 0 && <p>{open.join(', ')} {open.length === 1 ? 'has' : 'have'} no consent on file. The visit can be completed for the others. {open.length === 1 ? 'Their' : 'Each'} note waits until the consent is recorded under Members.</p>}
      <Form.Item name="outcome" rules={needed('Outcome')}><Choose label="Outcome" options={list.map((o) => ({ value: o.value, label: o.label, note: (v.place === 'phone' && o.phone) || o.help }))} /></Form.Item>
      <Form.Item name="note" label={v.outcome ? 'Reason for the change' : 'Comments'} rules={v.outcome ? neededText('Reason for the change') : []}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={1000} /></Form.Item>
    </Ask>
  );
}
