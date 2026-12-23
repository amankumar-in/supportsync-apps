// A raw message from a payer's portal (271, 999 or TA1), read in plain words. Nothing is saved.
import { Button, Drawer, Form, Input } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { Facts, Lead, Notice, Section } from '../../ui/Page';
import { ResultCard } from './ResultCard';
import { errorText } from './shared';
import type { ParseResult } from './types';

export function ParseTool({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [text, setText] = useState(''); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [result, setResult] = useState<ParseResult | null>(null); const parsed = result?.parsed;
  const read = async () => {
    setProblem(null); if (text.trim().length < 20) { setProblem('Message is required. It starts with ISA.'); return; } setBusy(true);
    try { setResult(await api<ParseResult>('/api/eligibility/parse', { json: { x12: text.trim() } })); } catch (error) { setResult(null); setProblem(errorText(error, 'The message could not be read.')); } finally { setBusy(false); }
  };
  const close = () => { setText(''); setResult(null); setProblem(null); onClose(); };
  return (
    <Drawer open={open} onClose={close} size={960} destroyOnHidden title="Read a payer message" footer={<div className="ss-drawer-footer"><Button onClick={close}>Close</Button><Button type="primary" loading={busy} onClick={() => void read()}>Read message</Button></div>}>
      <Form layout="vertical"><Form.Item required label="Message" htmlFor="elig-paste" validateStatus={problem ? 'error' : undefined} help={problem ?? undefined}>
        <Input.TextArea id="elig-paste" className="elig-paste" autoSize={{ minRows: 5, maxRows: 14 }} maxLength={500000} spellCheck={false} placeholder="ISA*00*" value={text} onChange={(e) => { setText(e.target.value); setProblem(null); }} />
      </Form.Item></Form>
      {result && parsed && <>
        {result.kind === '271' ? result.summary && <ResultCard named data={{ check: null, summary: result.summary }} /> : <Lead icon={parsed.accepted ? 'ok' : 'error'} tone={parsed.accepted ? 'good' : 'bad'} title={parsed.accepted ? 'The payer accepted the file' : 'The payer did not accept the file'}>{result.kind === 'TA1' ? parsed.note : 'This message says nothing about coverage.'}</Lead>}
        <Notice of={[(parsed.structureIssues?.length ?? 0) > 0 && { tone: 'warn', title: 'Parts of this message do not add up', why: parsed.structureIssues!.join(' ') }]} />
        {(parsed.problems?.length ?? 0) > 0 && <Section title="Errors"><ul className="elig-list">{parsed.problems!.map((p, i) => <li key={i}>{p}</li>)}</ul></Section>}
        <Section title="About this message"><Facts items={[
          ['Kind', result.kind === '271' ? 'Answer (271)' : result.kind === '999' ? 'Acknowledgment (999)' : 'Acknowledgment (TA1)'], result.kind === '999' && ['Messages accepted', `${parsed.group?.accepted ?? 0} of ${parsed.group?.received ?? parsed.group?.included ?? 0}`], result.kind === 'TA1' && ['Control number', parsed.controlNumber || 'Not stated'],
          parsed.envelope && ['Sender', parsed.envelope.senderId || 'Not stated'], parsed.envelope && ['Receiver', parsed.envelope.receiverId || 'Not stated'], parsed.envelope && ['Date', formatDate(parsed.envelope.date) || 'Not stated'], parsed.envelope && ['Mode', parsed.envelope.usage === 'T' ? 'Test' : parsed.envelope.usage === 'P' ? 'Production' : 'Not stated'],
        ]} /></Section>
      </>}
    </Drawer>
  );
}
