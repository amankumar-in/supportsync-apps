// What a member or helper agreed to by text and email: one line for each number, what it covers, the proof, and everything before it.
// Precedent: the contact permissions panel of care CRMs (one row per channel and number) and the consent ledger of texting platforms (basis, date, proof, history).
import { App, Button, Checkbox, Form, Input, Modal } from 'antd';
import { Notice, Status } from '../../ui/Page';
import { useState } from 'react';
import { agencyToday, formatDate, formatDateTime, formatPhone } from '../../lib/format';
import { DateInput } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import { act } from '../cards/data';
import { FileField, ProofLink, type ProofFile } from '../planforms/ProofFields';
import type { CommunicationLog } from './Permissions';
import { errorText } from './data';

/** Read to the person before their address is used. */
const READ_ALOUD = { en: 'Email is not encrypted. Other people who use your email account or your devices may read it. Do you still want our messages and files by email?', es: 'El correo electrónico no está cifrado. Otras personas que usan su cuenta o sus aparatos pueden leerlo. ¿Todavía quiere recibir nuestros mensajes y archivos por correo?' };
export interface Agreement {
  id: string; channel: 'sms' | 'email'; address: string; basis: 'number_given' | 'written'; topics: string[]; how: string; document_id: string | null; consent_id: string | null; note: string | null; agreed_on: string;
  by_name: string | null; created_at: string; ended_at: string | null; ended_why: string | null; ended_by_name: string | null;
}
const HOW: Record<string, string> = { record: 'Recorded on the member', told: 'Told staff verbally', paper: 'Signed on paper', consent_form: 'Signed form', website: 'Chosen on the member website' };
export const shownAddress = (channel: string, address: string) => (channel === 'sms' ? formatPhone(address) : address);
const names = (log: CommunicationLog, keys: string[]) => log.topics.filter((t) => keys.includes(t.value)).map((t) => t.label).join(', ');
/** What texts may be about today for this entry: its own topics, and those the agency allows without a written agreement. */
const covers = (log: CommunicationLog, a: Pick<Agreement, 'basis' | 'topics'>) => names(log, [...(a.basis === 'written' ? a.topics : []), ...log.given_topics.filter((t) => !log.topics.find((x) => x.value === t)?.always_written)]);

export function AgreementLines({ log, channel, canEdit, who, onChanged }: { log: CommunicationLog; channel: 'sms' | 'email'; canEdit: boolean; who: { object: string; id: string }; onChanged: () => Promise<void> }) {
  const [ending, setEnding] = useState<Agreement | null>(null); const [recording, setRecording] = useState(false); const [history, setHistory] = useState(false);
  const mine = log.agreements.filter((a) => a.channel === channel); const open = mine.filter((a) => !a.ended_at); const past = mine.filter((a) => a.ended_at); const numbers = log.numbers.filter((n) => n.channel === channel);
  return (
    <>
      {open.map((a) => {
        const number = numbers.find((n) => n.address === a.address);
        return (
          <div key={a.id} className="msg-agreement">
            <div><strong>{a.basis === 'written' ? 'Written agreement' : 'No written agreement'}</strong> <span className="msg-quiet">{shownAddress(channel, a.address)}{number ? ` · ${number.label}` : ''}</span>{!number && <Status tone="warn">No longer on file</Status>}</div>
            {channel === 'sms' && <div>Texts allowed: {covers(log, a) || 'None'}</div>}
            <div className="msg-quiet">{[HOW[a.how] ?? null, formatDate(a.agreed_on), a.by_name, a.note].filter(Boolean).join(' · ')}{a.document_id && <ProofLink id={a.document_id} label="Signed agreement" />}</div>
            {canEdit && <Button size="small" type="link" onClick={() => setEnding(a)}>End agreement</Button>}
          </div>
        );
      })}
      {(canEdit && numbers.length > 0 || past.length > 0) && <div className="msg-agreement-actions">
        {canEdit && numbers.length > 0 && <Button data-saves size="small" onClick={() => setRecording(true)}>Record agreement</Button>}
        {past.length > 0 && <Button size="small" type="link" aria-expanded={history} onClick={() => setHistory(!history)}>{history ? 'Hide earlier agreements' : `Earlier agreements (${past.length})`}</Button>}
      </div>}
      {history && <ul className="msg-agreement-past">{past.map((a) => <li key={a.id}><span>{a.basis === 'written' ? `Written: ${names(log, a.topics)}` : 'No written agreement'} · {shownAddress(channel, a.address)}</span><span className="msg-quiet">{formatDate(a.agreed_on)} to {formatDateTime(a.ended_at!)} · {[a.ended_why, a.ended_by_name].filter(Boolean).join(' · ')}</span></li>)}</ul>}
      {recording && <RecordAgreement log={log} channel={channel} who={who} onClose={() => setRecording(false)} onDone={onChanged} />}
      {ending && <EndAgreement agreement={ending} who={who} onClose={() => setEnding(null)} onDone={onChanged} />}
    </>
  );
}

function RecordAgreement({ log, channel, who, onClose, onDone }: { log: CommunicationLog; channel: 'sms' | 'email'; who: { object: string; id: string }; onClose: () => void; onDone: () => Promise<void> }) {
  const { message } = App.useApp(); const [form] = Form.useForm<{ address: string; how: 'told' | 'paper'; topics?: string[]; proof?: ProofFile; agreed_on: string; note?: string }>(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const how = Form.useWatch('how', form); const numbers = log.numbers.filter((n) => n.channel === channel); const member = log.person?.memberId;
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); setProblem(null);
    try { await act('record_message_agreement', { ...who, channel, address: v.address, written: v.how === 'paper', topics: v.how === 'paper' ? v.topics : [], document_id: v.how === 'paper' ? v.proof?.id : null, agreed_on: v.agreed_on, note: v.note?.trim() || null }); message.success('Agreement recorded'); await onDone(); onClose(); }
    catch (e) { setProblem(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open title="Record agreement" okText="Record agreement" confirmLoading={busy} onOk={() => void save()} onCancel={onClose} destroyOnHidden width={640}>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      {channel === 'email' && <Notice of={[{ tone: 'warn', title: 'Read this to the person first', why: `“${READ_ALOUD.en}” «${READ_ALOUD.es}»` }]} />}
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ address: numbers.length === 1 ? numbers[0]!.address : undefined, agreed_on: agencyToday() }}>
        <Form.Item name="address" label={channel === 'sms' ? 'Phone number' : 'Email address'} rules={[{ required: true, message: channel === 'sms' ? 'Phone number is required.' : 'Email address is required.' }]}><Choose options={numbers.map((n) => ({ value: n.address, label: `${shownAddress(channel, n.address)} (${n.label.toLowerCase()})` }))} /></Form.Item>
        <Form.Item name="how" label="How the person agreed" rules={[{ required: true, message: 'Choose how the person agreed.' }]}><Choose options={[{ value: 'told', label: 'Told staff verbally' }, { value: 'paper', label: 'Signed on paper' }]} /></Form.Item>
        {how === 'paper' && <>
          <Form.Item name="topics" label="What the signed agreement covers" rules={[{ required: true, message: 'Choose what the agreement covers.' }]}><Checkbox.Group className="l-grid l-g8" options={log.topics.map((t) => ({ value: t.value, label: t.label }))} /></Form.Item>
          <Form.Item name="proof" label="Signed agreement" rules={[{ required: true, message: 'Signed agreement is required.' }]}>{member ? <FileField object="member" record={member} label="Select file" /> : <span />}</Form.Item>
        </>}
        <Form.Item name="agreed_on" label="Date agreed" rules={[{ required: true, message: 'Date agreed is required.' }]}><DateInput what="Date agreed" max="today" /></Form.Item>
        <Form.Item name="note" label="Note"><Input maxLength={500} /></Form.Item>
      </Form>
    </Modal>
  );
}

function EndAgreement({ agreement: a, who, onClose, onDone }: { agreement: Agreement; who: { object: string; id: string }; onClose: () => void; onDone: () => Promise<void> }) {
  const { message } = App.useApp(); const [why, setWhy] = useState(''); const [missing, setMissing] = useState(false); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const end = async () => { if (!why.trim()) { setMissing(true); return; } setBusy(true); setProblem(null); try { await act('end_message_agreement', { ...who, agreement_id: a.id, why }); message.success('Agreement ended'); await onDone(); onClose(); } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); } };
  return (
    <Modal open title="End agreement" okText="End agreement" okButtonProps={{ danger: true }} confirmLoading={busy} onOk={() => void end()} onCancel={onClose} destroyOnHidden width={480}>
      <p>{a.channel === 'sms' ? 'Texts' : 'Emails'} to {shownAddress(a.channel, a.address)} stop. The agreement stays in the history.</p>
      <Form layout="vertical"><Form.Item required label="Reason" validateStatus={missing && !why.trim() ? 'error' : undefined} help={missing && !why.trim() ? 'Reason is required.' : problem ?? undefined}><Input value={why} maxLength={300} onChange={(e) => setWhy(e.target.value)} /></Form.Item></Form>
    </Modal>
  );
}
