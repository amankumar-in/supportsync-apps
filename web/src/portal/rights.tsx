// The member's rights in the member website: see or copy records, ask for a review of what was left out, file a grievance
// and appeal its result. Precedent: MyChart's record request, and the grievance form on health plan member sites.
import { useTyped } from '../lib/typed';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Input, Radio, Select, Tag } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatPhone } from '../lib/format';
import { FormText } from '../platform/FormText';
import { acting, papi, type Grievance, type Me, type RecordsRequest } from './api';
import { longDate, usePortal } from './context';
import { Card, InEnglish } from './parts';
import { rightsWords } from './rights-words';
import { say } from './say';

/** The words of these two cards. Until somebody read the Spanish they stand in English, and a Spanish reader is told so. */
function useRights() {
  const { lang } = usePortal(); const me = useQuery({ queryKey: ['portal-me', acting.get()], queryFn: () => papi<Me>('/api/portal/me') }); const w = rightsWords(lang, me.data?.rights_spanish);
  return { t: w.t, lang: w.lang, note: w.inEnglish && me.data ? <InEnglish /> : null };
}

export function RecordsCard() {
  const { t, lang, note: english } = useRights(); const { message, modal } = App.useApp();
  const q = useQuery({ queryKey: ['portal-requests'], queryFn: () => papi<{ requests: RecordsRequest[]; inspect_days: number; copies_days: number }>('/api/portal/records-requests') });
  const [want, setWant] = useState<'inspect' | 'copies' | 'amendment' | 'limit'>('copies');
  /** These two are about words, not about files: the member has to say what, and nothing is copied. */ const says = want === 'amendment' || want === 'limit';
  const [format, setFormat] = useState<'electronic' | 'paper'>('electronic');
  const [claim, setClaim] = useState(false); const [note, setNote] = useState(''); useTyped('records-note', note, setNote); const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try { await papi('/api/portal/records-requests', { json: { want, format: want === 'copies' ? format : null, for_benefits_claim: !says && claim, note } }); void message.success(t.recordsSent); setNote(''); setClaim(false); await q.refetch(); } catch (e) { void message.error(say(e, t)); } finally { setBusy(false); }
  };
  const [disagreeing, setDisagreeing] = useState<string | null>(null); const [why, setWhy] = useState(''); useTyped('disagree', why, setWhy);
  const answer = async (r: RecordsRequest, words: string | null) => {
    setBusy(true); try { await papi(`/api/portal/records-requests/${r.id}/disagree`, { json: { words } }); setDisagreeing(null); void message.success(t.statementSent); await q.refetch(); } catch (e) { void message.error(say(e, t)); } finally { setBusy(false); }
  };
  const along = (r: RecordsRequest) => modal.confirm({ title: t.sendAlong, content: t.sendAlongSure, okText: t.send, cancelText: t.cancel, onOk: () => answer(r, null) });
  const review = (r: RecordsRequest) => modal.confirm({ title: t.secondReview, content: t.secondReviewSure, okText: t.send, cancelText: t.cancel, onOk: () => papi(`/api/portal/records-requests/${r.id}/second-review`, { json: {} }).then(() => q.refetch()).catch((e: unknown) => void message.error(say(e, t))) });
  const name = (r: RecordsRequest) => ({ inspect: t.look, copies: t.copies, accounting: t.recordsAccounting, amendment: t.recordsAmend, limit: t.recordsLimit } as Record<string, string>)[r.kind] ?? t.records;
  return (
    <Card title={t.recordsAsk}>
      {english}
      <fieldset className="pt-ask"><legend>{t.wantWhat}</legend><Radio.Group value={want} onChange={(e) => setWant(e.target.value as typeof want)} options={[{ value: 'copies', label: t.copies }, { value: 'inspect', label: t.look }, { value: 'amendment', label: t.recordsAmend }, { value: 'limit', label: t.recordsLimit }]} className="pt-choices" /></fieldset>
      {/* What happens next follows the choice: the days are those of copies and of a look, and nothing is promised for the others. */}
      {want === 'limit' ? <p className="pt-quiet">{t.limitNext}</p> : want !== 'amendment' && q.data && <p className="pt-quiet">{t.recordsClock(q.data.inspect_days, q.data.copies_days)}</p>}
      {want === 'copies' && <fieldset className="pt-ask"><legend>{t.wantHow}</legend><Radio.Group value={format} onChange={(e) => setFormat(e.target.value as 'electronic' | 'paper')} options={[{ value: 'electronic', label: t.electronic }, { value: 'paper', label: t.paper }]} className="pt-choices" /></fieldset>}
      {!says && <Checkbox checked={claim} onChange={(e) => setClaim(e.target.checked)}>{t.forClaim}</Checkbox>}
      <label className="pt-label" htmlFor="pt-records-note">{want === 'amendment' ? t.amendWhat : want === 'limit' ? t.limitWhat : t.noteOptional}</label>
      <Input.TextArea id="pt-records-note" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
      <Button type="primary" size="large" loading={busy} disabled={says && !note.trim()} onClick={() => void send()}>{t.askRecords}</Button>
      {(q.data?.requests.length ?? 0) > 0 && (
        <>
          <h3 className="pt-sub">{t.recordsPast}</h3>
          <ul className="pt-list">{q.data!.requests.map((r) => (
            <li key={r.id}>
              <span className="pt-list-main">
                <span className="pt-named"><strong>{name(r)}</strong><Tag variant="filled">{t.stages[r.stage] ?? r.stage}</Tag>{r.due_on && <span className="pt-meta">{t.answerBy(longDate(r.due_on, lang))}</span>}</span>
                <span className="pt-meta">{r.number} · {t.asOf(longDate(r.requested_on, lang))}</span>
                {r.some_withheld && <span>{t.someWithheld}</span>}
                {r.second_review === 'asked' && <span className="pt-meta">{t.secondReviewAsked}</span>}
                {r.second_review === 'decided' && <span className="pt-meta">{t.secondReviewDone}</span>}
                {r.in_documents && <Link to="/my/documents">{t.inDocuments}</Link>}
                {r.asked && <span>{r.asked}</span>}
                {r.limit && <span className="pt-meta">{{ agreed: t.limitAgreed, declined: t.limitDeclined, ended: t.limitEnded }[r.limit]}</span>}
                {r.correction === 'accepted' && <span>{t.correctionMade}</span>}
                {r.correction === 'answered' && <span className="pt-meta">{t.correctionGoesAlong}</span>}
                {r.correction === 'can_disagree' && (disagreeing === r.id ? (
                  <span className="pt-answer">
                    <label className="pt-label" htmlFor="pt-disagree">{t.whyDisagree}</label>
                    <Input.TextArea id="pt-disagree" rows={4} maxLength={5000} value={why} onChange={(e) => setWhy(e.target.value)} />
                    <span className="pt-meta">{t.disagreeKept}</span>
                    <span className="pt-row"><Button type="primary" loading={busy} disabled={why.trim().length < 3} onClick={() => void answer(r, why.trim())}>{t.sendStatement}</Button><Button onClick={() => setDisagreeing(null)}>{t.cancel}</Button></span>
                  </span>
                ) : <span className="pt-row"><Button onClick={() => { setWhy(''); setDisagreeing(r.id); }}>{t.iDisagree}</Button><Button type="link" onClick={() => along(r)}>{t.sendAlong}</Button></span>)}
                {r.second_review === 'can_ask' && <span><Button onClick={() => review(r)}>{t.secondReview}</Button></span>}
              </span>
            </li>
          ))}</ul>
        </>
      )}
    </Card>
  );
}

export function GrievanceCard({ helper }: { helper?: boolean }) {
  const { t, lang, note: english } = useRights(); const { message, modal } = App.useApp();
  const q = useQuery({ queryKey: ['portal-grievances'], queryFn: () => papi<{ available: boolean; topics?: string[]; grievances: Grievance[] }>('/api/portal/grievances') });
  const [topic, setTopic] = useState<string>(); const [words, setWords] = useState(''); useTyped('grievance', words, setWords); const [wanted, setWanted] = useState(''); useTyped('wanted', wanted, setWanted); const [urgent, setUrgent] = useState(false);
  const [appealing, setAppealing] = useState<string | null>(null); const [why, setWhy] = useState(''); useTyped('appeal', why, setWhy); const [busy, setBusy] = useState(false);
  const send = async (path: string, json: Record<string, unknown>, done: () => void) => {
    setBusy(true);
    try { const made = await papi<{ number: string }>(path, { json }); done(); await q.refetch(); modal.success({ title: t.grievanceSent(made.number), okText: t.close }); } catch (e) { void message.error(say(e, t)); } finally { setBusy(false); }
  };
  const file = () => {
    if (!topic) return void message.error(t.chooseTopic);
    if (words.trim().length < 3) return void message.error(t.sayWhat);
    void send('/api/portal/grievances', { topic, words, wanted: wanted || null, urgent }, () => { setTopic(undefined); setWords(''); setWanted(''); setUrgent(false); });
  };
  const appeal = (g: Grievance) => { if (why.trim().length < 3) return void message.error(t.sayWhat); void send(`/api/portal/grievances/${g.id}/appeal`, { words: why }, () => { setAppealing(null); setWhy(''); }); };
  return (
    <Card title={t.grievances}>
      {english}
      <p className="pt-quiet">{t.grievanceIntro}{helper ? ` ${t.helperGrievance}` : ''}</p>
      <label className="pt-label" htmlFor="pt-topic">{t.topic}</label>
      <Select id="pt-topic" size="large" className="pt-wide" value={topic} onChange={setTopic} options={(q.data?.topics ?? []).map((x) => ({ value: x, label: t.topics[x] ?? x }))} />
      <label className="pt-label" htmlFor="pt-words">{t.whatHappened}</label>
      <Input.TextArea id="pt-words" rows={4} maxLength={5000} value={words} onChange={(e) => setWords(e.target.value)} />
      <label className="pt-label" htmlFor="pt-wanted">{t.whatWanted}</label>
      <Input.TextArea id="pt-wanted" rows={2} maxLength={2000} value={wanted} onChange={(e) => setWanted(e.target.value)} />
      <Checkbox checked={urgent} onChange={(e) => setUrgent(e.target.checked)}>{t.urgentGrievance}</Checkbox>
      <Button type="primary" size="large" loading={busy && !appealing} onClick={file}>{t.sendGrievance}</Button>
      {(q.data?.grievances.length ?? 0) > 0 && (
        <>
          <h3 className="pt-sub">{t.grievancesPast}</h3>
          <ul className="pt-list">{q.data!.grievances.map((g) => (
            <li key={g.id}>
              <span className="pt-list-main">
                <span className="pt-named"><strong>{g.appeal ? `${t.appealWord} ${g.number}` : g.number}</strong><Tag variant="filled">{t.stages[g.stage] ?? g.stage}</Tag></span>
                <span className="pt-meta">{t.asOf(longDate(g.filed_on, lang))}</span>
                <span className="pt-words">{g.words}</span>
                {g.plan && <span className="pt-meta">{t.planDecides(g.plan.name)}{g.plan.sent_on ? ` ${t.planSent(longDate(g.plan.sent_on, lang))}.` : ''}</span>}
                {g.plan?.phone && g.stage !== 'withdrawn' && <a className="pt-link" href={`tel:${g.plan.phone}`}>{t.callPlan(formatPhone(g.plan.phone))}</a>}
                {g.answer && <><strong>{g.plan ? t.planAnswer : t.ourAnswer}</strong><span className="pt-words">{g.answer}</span></>}
                {g.hearing_by && <span className="pt-words">{t.hearingBy(longDate(g.hearing_by, lang))}</span>}
                {g.letters.map((l) => <span key={`${l.on}${l.title}`}><Button type="link" className="pt-link" onClick={() => modal.info({ title: longDate(l.on, lang), icon: null, width: 640, okText: t.close, content: <FormText text={l.body} className="pt-terms" /> })}>{t.readLetter} ({longDate(l.on, lang)})</Button></span>)}
                {g.can_appeal && appealing !== g.id && <span><Button onClick={() => { setAppealing(g.id); setWhy(''); }}>{t.appeal}</Button></span>}
                {appealing === g.id && (
                  <>
                    <label className="pt-label" htmlFor="pt-why">{t.appealWhy}</label>
                    <Input.TextArea id="pt-why" rows={3} maxLength={5000} value={why} onChange={(e) => setWhy(e.target.value)} />
                    <span className="pt-row"><Button type="primary" loading={busy} onClick={() => appeal(g)}>{t.sendAppeal}</Button><Button onClick={() => setAppealing(null)}>{t.cancel}</Button></span>
                  </>
                )}
              </span>
            </li>
          ))}</ul>
        </>
      )}
    </Card>
  );
}
