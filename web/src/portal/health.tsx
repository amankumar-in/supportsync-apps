// The member's Health page: medications with a refill request, shared test results, allergies and vaccines.
// Precedent: MyChart's Medications and Test Results.
import { useTyped } from '../lib/typed';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Input, Skeleton, Tag } from 'antd';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { acting, papi, type Health, type HealthMed, type HealthScore, type Me, type Prefs } from './api';
import { longDate, usePortal } from './context';
import { canKeep, forgetPlan, isKept, keepPlan } from './offline';
import { Card, Nones, Typed } from './parts';
import { say } from './say';
import { Chart } from '../ui/Chart';
import { Icon } from '../ui/Icon';
import { SharingCards } from './sharing';

/** Signed notes the care team wrote after a visit. A held one is named only to the member, who can ask for it to be reviewed. */
function Notes() {
  const { t, lang } = usePortal(); const { message } = App.useApp(); const navigate = useNavigate();
  const q = useQuery({ queryKey: ['portal-notes'], queryFn: () => papi<{ notes: Array<{ id: string; date: string; kind: string | null; by: string | null }>; held: Array<{ id: string; date: string }> }>('/api/portal/notes') });
  const [asked, setAsked] = useState<string[]>([]);
  if (!q.data || (!q.data.notes.length && !q.data.held.length)) return null;
  const fail = (e: unknown) => void message.error(say(e, t));
  return (
    <Card title={t.notes} mark="note">
      <ul className="pt-list">
        {q.data.notes.map((n) => <li key={n.id} className="pt-opens">
          <button type="button" className="pt-open-row" aria-label={`${t.noteRead}: ${[n.kind, longDate(n.date, lang)].filter(Boolean).join(', ')}`} onClick={() => void navigate(`/my/file/note/${n.id}`, { state: { title: [n.kind, longDate(n.date, lang)].filter(Boolean).join(', ') } })}>
            <span className="pt-list-main"><strong>{longDate(n.date, lang)}</strong><span className="pt-meta">{[n.kind, n.by ? t.with(n.by) : null].filter(Boolean).join(' · ')}</span></span><Icon name="right" size={20} />
          </button>
        </li>)}
        {q.data.held.map((n) => <li key={n.id}>
          <span className="pt-list-main"><strong>{longDate(n.date, lang)}</strong><span className="pt-meta">{t.noteHeld}</span></span>
          {asked.includes(n.id) ? <span className="pt-meta">{t.noteAsked}</span> : <Button size="large" onClick={() => void papi(`/api/portal/notes/${n.id}/review`, { json: {} }).then(() => setAsked((a) => [...a, n.id])).catch(fail)}>{t.noteAsk}</Button>}
        </li>)}
      </ul>
    </Card>
  );
}

/** The safety and crisis plans the member agreed to see here, with the two crisis numbers one press away (PORT-177). Kept on the phone only when the member chooses it. */
function Plans() {
  const { t, lang } = usePortal(); const { message, modal } = App.useApp(); const [kept, setKept] = useState(isKept);
  const me = useQuery({ queryKey: ['portal-me', acting.get()], queryFn: () => papi<Me>('/api/portal/me') });
  const q = useQuery({ queryKey: ['portal-shared'], queryFn: () => papi<{ plans: Array<{ id: string; name: string; date: string; text: string }> }>('/api/portal/shared'), gcTime: 0 });
  const words = { title: t.safetyPlan, offline: t.offlineNow, call988: t.call988, call911: t.call911 };
  // Own plan only: a helper's phone never holds it. The copy follows what is shared today, and goes when nothing is or the member turned discreet notices on.
  const own = me.data?.acting?.self === true; const prefs = useQuery({ queryKey: ['portal-prefs'], queryFn: () => papi<Prefs>('/api/portal/prefs'), enabled: own });
  const plans = q.data?.plans;
  useEffect(() => { if (own && kept && plans) void (plans.length ? keepPlan(plans, words, lang) : forgetPlan()); }, [own, kept, plans, lang]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!q.data?.plans.length) return null;
  const keep = async () => { if (await keepPlan(q.data!.plans, words, lang)) { setKept(true); void message.success(t.keptNow); } else void message.error(t.cannotKeep); };
  const ask = () => (prefs.data?.discreet ? modal.confirm({ title: t.keepSure, content: t.keepWhat, okText: t.keepOffline, cancelText: t.cancel, onOk: keep }) : void keep());
  return (
    <Card title={t.safetyPlan} mark="shield">
      {q.data.plans.map((p) => <div key={p.id}><strong>{p.name}</strong><span className="pt-meta"> · {longDate(p.date, lang)}</span><p className="pt-words">{p.text}</p></div>)}
      <div className="pt-actions"><Button type="primary" danger size="large" href="tel:988">{t.call988}</Button><Button danger size="large" href="tel:911">{t.call911}</Button></div>
      {own && canKeep() && <><p className="pt-meta">{kept ? t.keptNow : t.keepWhat}</p>
        <div className="pt-actions">{kept ? <Button size="large" onClick={() => void forgetPlan().then(() => setKept(false))}>{t.removeOffline}</Button> : <Button size="large" onClick={ask}>{t.keepOffline}</Button>}</div></>}
    </Card>
  );
}

/** One row per test, newest first. A test taken more than once shows what came before, and a line over time when the values are numbers. */
function Results({ results }: { results: NonNullable<Health['results']> }) {
  const { t, lang } = usePortal();
  const tests = new Map<string, NonNullable<Health['results']>>();
  for (const r of results) tests.set(r.test.toLowerCase(), [...(tests.get(r.test.toLowerCase()) ?? []), r]);
  return (
    <ul className="pt-list">
      {[...tests.values()].map((all) => {
        const r = all[0]!;
        const points = all.filter((x) => x.day && x.unit === r.unit && x.value !== null && /^\s*-?\d+(\.\d+)?\s*$/.test(x.value)).map((x) => ({ x: longDate(x.day!, lang), y: Number(x.value), series: r.test })).reverse();
        const words = (n: number) => [n, r.unit].filter(Boolean).join(' ');
        return (
          <li key={r.id} className="pt-result">
            <div className="pt-result-head"><strong>{r.test}</strong><span>{r.is_new && <Tag variant="filled" color="blue">{t.docNew}</Tag>}{r.corrected && <Tag variant="filled">{t.corrected}</Tag>}{t.flags[r.flag] && <Tag variant="filled" color={r.flag === 'normal' ? 'green' : r.flag === 'critical' ? 'red' : 'gold'}>{t.flags[r.flag]}</Tag>}</span></div>
            <p className="pt-result-value"><b>{r.value}</b>{r.unit && <span>{r.unit}</span>}</p>
            <span className="pt-meta">{[r.day ? longDate(r.day, lang) : null, r.range ? t.normalRange(lang === 'es' ? r.range.replace(/(\d) to (\d)/g, '$1 a $2') : r.range) : null].filter(Boolean).join(' · ')}</span>
            {r.comment && <><p className="pt-result-note"><strong>{t.fromTeam}</strong><span>{r.comment}</span></p><Typed /></>}
            {all.length > 1 && (
              <details className="pt-history">
                <summary>{t.earlier(all.length - 1)}</summary>
                {points.length > 1 && <Chart kind="line" points={points} height={160} words={words} short={String} order={points.map((p) => p.x)} />}
                <ul>{all.slice(1).map((x) => <li key={x.id}>{x.day ? longDate(x.day, lang) : ''}: {[x.value, x.unit].filter(Boolean).join(' ')}</li>)}</ul>
              </details>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Totals of the questionnaires the agency chose to show, each with its own plain explanation and a line over time. */
function Scores({ scores }: { scores: HealthScore[] }) {
  const { t, lang } = usePortal();
  return (
    <ul className="pt-list">
      {scores.map((s) => {
        const last = s.history.at(-1)!;
        const points = s.history.map((x) => ({ x: longDate(x.day, lang), y: x.value, series: s.name }));
        return (
          <li key={s.form_id}>
            <span className="pt-list-main">
              <strong>{s.name}</strong>
              <span>{last.value}</span>
              <span className="pt-meta">{longDate(last.day, lang)}</span>
              <span>{s.explain}</span>
              {s.explain_in_english && <Typed />}
              {points.length > 1 && (
                <details className="pt-history">
                  <summary>{t.earlier(points.length - 1)}</summary>
                  <Chart kind="line" points={points} height={160} words={String} short={String} order={points.map((p) => p.x)} />
                  <ul>{s.history.slice(0, -1).reverse().map((x) => <li key={x.id}>{longDate(x.day, lang)}: {x.value}</li>)}</ul>
                </details>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** Records another organization sent, each with its source. Not there until such a connection exists (PORT-182). */
function Outside() {
  const { t, lang } = usePortal();
  const q = useQuery({ queryKey: ['portal-outside', acting.get()], queryFn: () => papi<{ connected: boolean; records: Array<{ id: string; title: string; from: string | null; date: string; groups: Array<{ kind: string; label: string; items: Array<{ name: string; detail: string; date: string | null }> }> }> }>('/api/portal/health/outside') });
  if (!q.data?.connected) return null;
  return (
    <Card title={t.outsideTitle} mark="record" none={!q.data.records.length}>
      {q.data.records.length ? <ul className="pt-list">{q.data.records.map((r) => <li key={r.id}><span className="pt-list-main">
        <strong>{r.from ? t.outsideFrom(r.from) : t.outsideUnknown}</strong><span>{r.title}</span><span className="pt-meta">{longDate(r.date, lang)}</span>
        {r.groups.map((g) => <details key={g.kind} className="pt-history"><summary>{g.label} ({g.items.length})</summary><ul>{g.items.map((x, i) => <li key={i}><strong>{x.name}</strong>{x.detail && <> · {x.detail}</>}{x.date && <> · {longDate(x.date, lang)}</>}</li>)}</ul></details>)}
        <Typed />
      </span></li>)}</ul> : <p className="pt-quiet">{t.outsideNone}</p>}
    </Card>
  );
}

function Medication({ med, refills, onDone }: { med: HealthMed; refills: boolean; onDone: () => void }) {
  const { t, lang } = usePortal(); const { message } = App.useApp();
  const [open, setOpen] = useState(false); const [left, setLeft] = useState(''); const [note, setNote] = useState(''); useTyped('refill', note, setNote); const [busy, setBusy] = useState(false);
  const send = async () => { setBusy(true); try { await papi(`/api/portal/health/medications/${med.id}/refill`, { json: { left, note } }); void message.success(t.refillSent); setOpen(false); onDone(); } catch (e) { void message.error(say(e, t)); } finally { setBusy(false); } };
  const how = [med.dose, med.route ? (med.own_words ? null : t.routes[med.route]) ?? med.how_taken : null, med.how_often, med.as_needed ? t.asNeeded : null].filter(Boolean).join(', ');
  return (
    <li>
      <span className="pt-list-main">
        <strong>{med.name}</strong>{how && <span>{how}</span>}
        <span className="pt-meta">{[med.why ? t.takenFor(med.why) : null, med.prescriber ? t.prescribedBy(med.prescriber) : null, med.pharmacy].filter(Boolean).join(' · ')}</span>
        {(med.dose || med.how_often || med.why) && <Typed />}
        {med.refill_asked_at ? <span className="pt-meta">{t.refillAsked(longDate(med.refill_asked_at, lang))}</span> : refills && !med.on_hold && !open && <span><Button className="pt-todo-do" onClick={() => setOpen(true)}>{t.askRefill}</Button></span>}
        {open && <span className="pt-ask">
          <label className="pt-label" htmlFor={`left-${med.id}`}>{t.refillLeft}</label><Input id={`left-${med.id}`} maxLength={100} value={left} onChange={(e) => setLeft(e.target.value)} />
          <label className="pt-label" htmlFor={`note-${med.id}`}>{t.noteOptional}</label><Input.TextArea id={`note-${med.id}`} rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
          <span className="pt-actions"><Button type="primary" size="large" loading={busy} onClick={() => void send()}>{t.refillSend}</Button><Button size="large" onClick={() => setOpen(false)}>{t.cancel}</Button></span>
        </span>}
      </span>
      {med.on_hold && <Tag variant="filled">{t.onHold}</Tag>}
    </li>
  );
}

export function HealthPage({ refills }: { refills: boolean }) {
  const { t, lang } = usePortal();
  const q = useQuery({ queryKey: ['portal-health'], queryFn: () => papi<Health>('/api/portal/health') }); const h = q.data;
  // The same question the sharing cards ask (one request): connected apps with none yet belong to what has nothing on file.
  const sharing = useQuery({ queryKey: ['portal-sharing', acting.get()], queryFn: () => papi<{ available: boolean; apps_on?: boolean; apps?: unknown[] } & { apps: unknown[] }>('/api/portal/health/sharing') });
  if (q.isLoading) return <Card><Skeleton active paragraph={{ rows: 5 }} title={false} /></Card>;
  if (q.error || !h) return <Card><p className="pt-quiet">{say(q.error, t)}</p><Button onClick={() => void q.refetch()}>{t.tryAgain}</Button></Card>;
  if (!h.available) return <div className="pt-page pt-health"><header className="pt-page-head l-flex l-mid l-g16"><h1 className="pt-hello">{t.health}</h1></header><Card><p className="pt-quiet">{t.healthOff}</p></Card></div>;
  const appsNone = sharing.data?.available && sharing.data.apps_on && sharing.data.apps.length === 0;
  const has = { meds: h.medications!.length > 0, results: h.results!.length > 0, conditions: Boolean(h.conditions?.length), allergies: h.allergies!.length > 0, vaccines: h.vaccines!.length > 0 };
  return (
    <div className="pt-page pt-health">
      <header className="pt-page-head l-flex l-mid l-g16"><h1 className="pt-hello">{t.health}</h1></header>
      <Plans />
      {has.meds && <Card title={t.meds} mark="pill">
        <ul className="pt-list">{h.medications!.map((m) => <Medication refills={refills} key={m.id} med={m} onDone={() => void q.refetch()} />)}</ul><p className="pt-quiet">{t.medWrong}</p>
      </Card>}
      <Notes />
      {has.results && <Card title={t.results} mark="vitals"><Results results={h.results!} /></Card>}
      {Boolean(h.scores?.length) && <Card title={t.scores} mark="assessment"><Scores scores={h.scores!} /></Card>}
      {has.conditions && <Card title={t.conditions} mark="clinical" small>
        <ul className="pt-list">{h.conditions!.map((c) => <li key={c.id}><span className="pt-list-main"><strong>{c.name}</strong></span></li>)}</ul>
      </Card>}
      {has.allergies && <Card title={t.allergies} mark="warning" small>
        <ul className="pt-list">{h.allergies!.map((a) => <li key={a.id}><span className="pt-list-main"><strong>{a.name}</strong>{a.reaction && <><span className="pt-meta">{a.reaction}</span><Typed /></>}</span></li>)}</ul>
      </Card>}
      {has.vaccines && <Card title={t.vaccines} mark="vaccine" small>
        <ul className="pt-list">{h.vaccines!.map((v) => <li key={v.id}><span className="pt-list-main"><strong>{v.vaccine}</strong><span className="pt-meta">{[v.given_on ? longDate(v.given_on, lang) : null, v.next_due ? t.nextDue(longDate(v.next_due, lang)) : null].filter(Boolean).join(' · ')}</span></span></li>)}</ul>
      </Card>}
      {/* What has nothing on file is said together, once each: a row of empty boxes looked unfinished. */}
      <Nones items={[
        !has.meds && { mark: 'pill', title: t.meds, text: t.medsNone },
        !has.results && { mark: 'vitals', title: t.results, text: t.resultsNone },
        h.conditions && !has.conditions && { mark: 'clinical', title: t.conditions, text: t.conditionsNone },
        !has.allergies && { mark: 'warning', title: t.allergies, text: h.no_known_allergies ? t.noKnownAllergies : t.allergiesNone },
        !has.vaccines && { mark: 'vaccine', title: t.vaccines, text: t.vaccinesNone },
        appsNone && { mark: 'plugs', title: t.connectedApps, text: t.appsNone },
      ]} />
      <Outside />
      <SharingCards quietApps />
    </div>
  );
}
