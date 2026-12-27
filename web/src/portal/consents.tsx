// The member's consents, a part of Documents: what they agreed to, until when, the signed copy, taking it back, and whether documents come
// here or on paper. Precedent: MyChart (Documents, Communication Preferences: paperless) and the state's own revocation form.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Form, Input, Modal, Tag } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { Icon } from '../ui/Icon';
import { FormText } from '../platform/FormText';
import { ReadAloud } from '../platform/ReadAloud';
import { papi, type MyConsent, type MyConsents } from './api';
import { longDate, usePortal } from './context';
import { Loading, Trouble } from './pages';
import { Card } from './parts';
import { say } from './say';
import { useSaveCopy } from './file-view';

function ConsentCard({ consent: c, onDone }: { consent: MyConsent; onDone: () => void }) {
  const { t, lang } = usePortal(); const { message, modal } = App.useApp(); const navigate = useNavigate(); const save = useSaveCopy(); const [busy, setBusy] = useState<'copy' | 'stop' | null>(null);
  const active = c.status === 'active';
  const stop = async () => {
    setBusy('stop');
    try {
      const r = await papi<{ stopped: boolean; path: string | null }>(`/api/portal/consents/${c.id}/stop`, { json: { language: lang } });
      if (r.path) { void navigate(r.path, { state: { lang, back: '/my/documents#consents' } }); return; }
      void message.success(t.stopped); onDone();
    } catch (e) { void message.error(say(e, t)); } finally { setBusy(null); }
  };
  const copy = () => save(`/api/portal/documents/${c.copy_id}/download`);
  const ask = () => modal.confirm({ title: t.stopConsentSure(c.name), content: c.can_stop === 'sign' ? t.stopConsentSign : t.stopConsentNow, okText: c.can_stop === 'sign' ? t.readForm : t.stopConsent, okButtonProps: { danger: c.can_stop === 'now' }, cancelText: t.cancel, onOk: stop });
  return (
    <Card title={c.name} mark="shield">
      <span>
        <Tag color={active ? 'green' : 'default'} variant="filled">{t.consentStates[c.status] ?? t.consentStates.ended}</Tag>{!c.translated && <Tag variant="filled">{t.inEnglish}</Tag>}
      </span>
      <p className="pt-quiet">{[c.signed_on ? t.signedOn(longDate(c.signed_on, lang)) : null, active ? (c.ends_on ? t.endsOn(longDate(c.ends_on, lang)) : t.noEnd) : c.ended_on ?? c.ends_on ? t.endedOn(longDate(c.ended_on ?? c.ends_on, lang)) : null].filter(Boolean).join(' · ')}</p>
      {(c.signed_by || c.recipient) && <p className="pt-quiet">{[c.signed_by ? t.signedByName(c.signed_by) : null, c.recipient ? t.sharedWith(c.recipient) : null].filter(Boolean).join(' · ')}</p>}
      {c.answers.length > 0 && <details className="pt-more"><summary>{t.yourAnswers}</summary><dl className="pt-answers">{c.answers.map((a) => <div key={a.question}><dt>{a.question}</dt><dd>{a.answer}</dd></div>)}</dl></details>}
      {c.revocation_waiting && <p>{t.stopStarted}</p>}
      {(c.copy_id || c.can_stop) && (
        <div className="pt-actions">
          {c.revocation_waiting && <Button type="primary" size="large" loading={busy === 'stop'} onClick={() => void stop()}>{t.finishStopping}</Button>}
          {c.copy_id && <Button size="large" icon={<Icon name="download" />} loading={busy === 'copy'} onClick={() => void copy()}>{t.signedCopy}</Button>}
          {c.can_stop && !c.revocation_waiting && <Button size="large" danger loading={busy === 'stop'} onClick={ask}>{t.stopConsent}</Button>}
        </div>
      )}
    </Card>
  );
}

function Electronic({ electronic: e, onDone }: { electronic: MyConsents['electronic']; onDone: () => void }) {
  const { t, lang } = usePortal(); const { message } = App.useApp(); const [reading, setReading] = useState(false); const [agreed, setAgreed] = useState(false); const [busy, setBusy] = useState(false);
  // Switching to paper asks for the password again.
  const [leaving, setLeaving] = useState(false); const [password, setPassword] = useState(''); const [problem, setProblem] = useState<string | null>(null);
  const leave = async () => {
    if (!password) { setProblem(t.passwordToLeave); return; }
    setBusy(true); setProblem(null);
    try { await papi('/api/portal/electronic-documents', { json: { on: false, language: lang, password } }); setLeaving(false); setReading(false); onDone(); } catch (x) { setProblem(say(x, t)); } finally { setBusy(false); }
  };
  const set = async (on: boolean) => { setBusy(true); try { await papi('/api/portal/electronic-documents', { json: { on, language: lang } }); setReading(false); setAgreed(false); onDone(); } catch (x) { void message.error(say(x, t)); } finally { setBusy(false); } };
  const [asked, setAsked] = useState(false);
  const callMe = async () => { setBusy(true); try { await papi('/api/portal/electronic-documents/call', { json: {} }); setAsked(true); } catch (x) { void message.error(say(x, t)); } finally { setBusy(false); } };
  // A device with no voice for this language offers a call in that language instead.
  const call = asked ? <p className="pt-ok">{t.callAsked}</p> : <Button size="large" loading={busy} onClick={() => void callMe()}>{t.callMyLanguage}</Button>;
  const terms = reading && e.terms && <><FormText text={e.terms.body} className="pt-terms" /><ReadAloud text={e.terms.body} language={lang} start={t.readAloud} stop={t.stopReading} fallback={call} /></>;
  return (
    <Card title={t.electronicDocs} mark="file">
      <p>{e.on ? t.electronicOn(longDate(e.since, lang)) : t.electronicOff}</p>
      {terms}
      {e.on ? (
        <div className="pt-actions">
          {e.terms && <Button size="large" onClick={() => setReading(!reading)}>{reading ? t.close : t.readTerms}</Button>}
          <Button size="large" onClick={() => { setPassword(''); setProblem(null); setLeaving(true); }}>{t.electronicTurnOff}</Button>
        </div>
      ) : e.terms && (reading ? (
        <>
          <Checkbox checked={agreed} onChange={(x) => setAgreed(x.target.checked)}>{t.electronicAgree}</Checkbox>
          <div className="pt-actions"><Button type="primary" size="large" disabled={!agreed} loading={busy} onClick={() => void set(true)}>{t.agree}</Button><Button size="large" onClick={() => { setReading(false); setAgreed(false); }}>{t.cancel}</Button></div>
        </>
      ) : <Button size="large" onClick={() => setReading(true)}>{t.electronicTurnOn}</Button>)}
      <Modal open={leaving} title={t.electronicOffSure} okText={t.electronicTurnOff} cancelText={t.cancel} confirmLoading={busy} onCancel={() => setLeaving(false)} onOk={() => void leave()} destroyOnHidden>
        <p>{t.electronicOffNote}</p>
        <Form layout="vertical" component={false}><Form.Item label={t.password} required {...(problem ? { validateStatus: 'error' as const, help: problem } : {})}><Input.Password size="large" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} onPressEnter={() => void leave()} /></Form.Item></Form>
      </Modal>
    </Card>
  );
}

/** What the member agreed to: a part of Documents, where the papers are. `/my/consents` leads here. */
export function Consents() {
  const { t, lang } = usePortal(); const queries = useQueryClient(); const { hash } = useLocation(); const head = useRef<HTMLHeadingElement | null>(null);
  const q = useQuery({ queryKey: ['portal-consents', lang], queryFn: () => papi<MyConsents>(`/api/portal/consents?language=${lang}`) });
  const ready = Boolean(q.data); useEffect(() => { if (ready && hash === '#consents') head.current?.scrollIntoView(); }, [ready, hash]);
  const done = () => { void q.refetch(); void queries.invalidateQueries({ queryKey: ['portal-home'] }); };
  return (
    <>
      <h2 className={q.data && q.data.consents.length === 0 ? 'ss-sr-only' : 'pt-section'} id="consents" ref={head}>{t.consents}</h2>
      {q.isLoading ? <Loading /> : q.error || !q.data ? <Trouble error={q.error} retry={() => void q.refetch()} /> : (
        <>
          {q.data.consents.length === 0 ? <Card mark="shield" title={t.consentsNone} none>{null}</Card> : q.data.consents.map((c) => <ConsentCard key={c.id} consent={c} onDone={done} />)}
          {(q.data.electronic.on || q.data.electronic.terms) && <Electronic electronic={q.data.electronic} onDone={done} />}
          {q.data.language_help && <p className="pt-quiet pt-lines">{q.data.language_help}</p>}
        </>
      )}
    </>
  );
}
