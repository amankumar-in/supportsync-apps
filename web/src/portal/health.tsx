// The member's Health page: medications with a refill request, shared test results, allergies and vaccines.
// Precedents: MyChart (what stands here), WHOOP Test results (each value on its range, the tests of one day together).
import { useTyped } from '../lib/typed';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Input, Skeleton, Tag } from 'antd';
import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { acting, papi, type Health, type HealthMed, type HealthScore, type Me, type Prefs } from './api';
import { longDate, shortDate, usePortal } from './context';
import { canKeep, forgetPlan, isKept, keepPlan } from './offline';
import { Card, Drawn, Split, Typed } from './parts';
import { say } from './say';
import { Chart } from '../ui/Chart';
import { Icon, type IconName } from '../ui/Icon';
import { SharingCards } from './sharing';

type NoteList = { notes: Array<{ id: string; date: string; /** When it began, as written on the note. */ at?: string | null; kind: string | null; by: string | null }>; held: Array<{ id: string; date: string }> };
const useNotes = () => useQuery({ queryKey: ['portal-notes'], queryFn: () => papi<NoteList>('/api/portal/notes') });
const FIRST_NOTES = 3;

/** Signed notes the care team wrote after a visit, the newest first. A held one is named only to the member, who can ask for it to be reviewed. */
function Notes() {
  const { t, lang } = usePortal(); const { message } = App.useApp(); const navigate = useNavigate();
  const q = useNotes();
  const [asked, setAsked] = useState<string[]>([]); const [all, setAll] = useState(false);
  if (!q.data || (!q.data.notes.length && !q.data.held.length)) return null;
  const fail = (e: unknown) => void message.error(say(e, t));
  const notes = all ? q.data.notes : q.data.notes.slice(0, FIRST_NOTES);
  // Two notes of one day are told apart by the hour.
  const day = (n: NoteList['notes'][number]) => { const hour = n.at && q.data.notes.filter((x) => x.date === n.date).length > 1 ? new Date(`2000-01-01T${n.at}:00`).toLocaleTimeString(lang === 'es' ? 'es-US' : 'en-US', { hour: 'numeric', minute: '2-digit' }) : null; return [longDate(n.date, lang), hour].filter(Boolean).join(', '); };
  return (
    <Card title={t.notes} mark="note">
      <ul className="pt-facts">
        {notes.map((n) => <li key={n.id}>
          <button type="button" className="pt-fact-open" aria-label={`${t.noteRead}: ${[n.kind, day(n)].filter(Boolean).join(', ')}`} onClick={() => void navigate(`/my/file/note/${n.id}`, { state: { title: [n.kind, day(n)].filter(Boolean).join(', ') } })}>
            <span className="pt-fact-words"><strong>{n.kind ?? day(n)}</strong><span>{[n.kind ? day(n) : null, n.by ? t.with(n.by) : null].filter(Boolean).join(' · ')}</span></span><Icon name="right" size={20} />
          </button>
        </li>)}
        {/* What is held back is never behind "Show all". */}
        {q.data.held.map((n) => <li key={n.id} className="pt-fact">
          <span className="pt-fact-words"><strong>{longDate(n.date, lang)}</strong><span>{t.noteHeld}</span></span>
          {asked.includes(n.id) ? <span className="pt-meta">{t.noteAsked}</span> : <Button className="pt-soft" onClick={() => void papi(`/api/portal/notes/${n.id}/review`, { json: {} }).then(() => setAsked((a) => [...a, n.id])).catch(fail)}>{t.noteAsk}</Button>}
        </li>)}
      </ul>
      {!all && q.data.notes.length > FIRST_NOTES && <Button type="link" className="pt-link" onClick={() => setAll(true)}>{t.showAllNotes(q.data.notes.length)}</Button>}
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

const NUMBER = /^\s*-?\d+(\.\d+)?\s*$/;
type Result = NonNullable<Health['results']>[number];

/** Where a value stands on its reference range: the middle half of the line is the range. Only for a number with both ends of its range on file. Decoration beside the words. */
function OnRange({ r }: { r: Result }) {
  const ends = r.range?.match(/^\s*(-?\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(-?\d+(?:\.\d+)?)/); if (!ends || !NUMBER.test(r.value)) return null;
  const [low, high] = [Number(ends[1]), Number(ends[2])]; if (!(high > low)) return null;
  const at = Math.min(196, Math.max(4, 50 + ((Number(r.value) - low) / (high - low)) * 100));
  return <svg className="pt-range" viewBox="0 0 200 12" aria-hidden focusable="false"><rect className="is-line" x="0" y="4" width="200" height="4" rx="2" /><rect className="is-in" x="50" y="4" width="100" height="4" rx="2" /><circle className={`is-at is-${r.flag}`} cx={at} cy="6" r="5" /></svg>;
}

/** The tests of one day together, the newest day first, each with its value on its range. A test taken more than once opens to what came before.
 *  What the care team wrote stands once when it is the same for the whole day. */
function Results({ results }: { results: NonNullable<Health['results']> }) {
  const { t, lang } = usePortal();
  const tests = new Map<string, Result[]>();
  for (const r of results) tests.set(r.test.toLowerCase(), [...(tests.get(r.test.toLowerCase()) ?? []), r]);
  const days = new Map<string, Result[][]>();
  for (const all of tests.values()) { const day = all[0]!.day?.slice(0, 10) ?? ''; days.set(day, [...(days.get(day) ?? []), all]); }
  return [...days].map(([day, list]) => {
    const said = list[0]![0]!.comment; const once = Boolean(said) && list.length > 1 && list.every((x) => x[0]!.comment === said);
    const note = (words: string) => <p className="pt-said"><strong>{t.fromTeam}</strong><span>{words}</span><Typed /></p>;
    return (
      <div key={day} className="pt-lab-day">
        {day && <h3>{longDate(day, lang)}</h3>}
        {once && note(said!)}
        <ul className="pt-facts">
          {list.map((all) => {
            const r = all[0]!; const flag = t.flags[r.flag];
            const points = all.filter((x) => x.day && x.unit === r.unit && x.value !== null && NUMBER.test(x.value)).map((x) => ({ x: shortDate(x.day!, lang), y: Number(x.value), series: r.test })).reverse();
            const words = (n: number) => [n, r.unit].filter(Boolean).join(' ');
            const row = <>
              <span className="pt-fact-words"><strong>{r.test}</strong>{r.range && <span>{t.normalRange(lang === 'es' ? r.range.replace(/(\d) to (\d)/g, '$1 a $2') : r.range)}</span>}</span>
              <OnRange r={r} />
              <span className="pt-lab-value"><span><b>{r.value}</b> {r.unit}</span><span className="pt-lab-flags">{r.is_new && <Tag variant="filled" color="blue">{t.docNew}</Tag>}{r.corrected && <Tag variant="filled">{t.corrected}</Tag>}{flag && <span className={`pt-flag is-${r.flag}`}>{flag}</span>}</span></span>
            </>;
            return (
              <li key={r.id}>
                {all.length > 1 ? (
                  <details className="pt-lab-more">
                    <summary className="pt-lab" aria-label={[r.test, [r.value, r.unit].filter(Boolean).join(' '), r.range && t.normalRange(r.range), r.is_new && t.docNew, r.corrected && t.corrected, flag, t.earlier(all.length - 1)].filter(Boolean).join(', ')}>{row}<Icon name="down" size={20} /></summary>
                    <div>
                      <strong>{t.earlier(all.length - 1)}</strong>
                      {points.length > 1 && <Chart kind="line" points={points} height={160} words={words} short={String} order={points.map((p) => p.x)} />}
                      <ul className="l-list">{all.slice(1).map((x) => <li key={x.id}><span>{x.day ? longDate(x.day, lang) : ''}</span><span>{[x.value, x.unit].filter(Boolean).join(' ')}</span></li>)}</ul>
                    </div>
                  </details>
                ) : <div className="pt-lab">{row}</div>}
                {!once && r.comment && note(r.comment)}
              </li>
            );
          })}
        </ul>
      </div>
    );
  });
}

/** Totals of the questionnaires the agency chose to show, each with its own plain explanation and a line over time. */
function Scores({ scores }: { scores: HealthScore[] }) {
  const { t, lang } = usePortal();
  return (
    <ul className="pt-list">
      {scores.map((s) => {
        const last = s.history.at(-1)!;
        const points = s.history.map((x) => ({ x: shortDate(x.day, lang), y: x.value, series: s.name }));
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
    <Card title={t.outsideTitle} mark="record">
      {q.data.records.length ? <ul className="pt-list">{q.data.records.map((r) => <li key={r.id}><span className="pt-list-main">
        <strong>{r.from ? t.outsideFrom(r.from) : t.outsideUnknown}</strong><span>{r.title}</span><span className="pt-meta">{longDate(r.date, lang)}</span>
        {r.groups.map((g) => <details key={g.kind} className="pt-history"><summary>{g.label} ({g.items.length})</summary><ul>{g.items.map((x, i) => <li key={i}><strong>{x.name}</strong>{x.detail && <> · {x.detail}</>}{x.date && <> · {longDate(x.date, lang)}</>}</li>)}</ul></details>)}
        <Typed />
      </span></li>)}</ul> : <p className="pt-quiet">{t.outsideNone}</p>}
    </Card>
  );
}

function Medication({ med, refills, from, onDone }: { med: HealthMed; refills: boolean; /** Who prescribed it and the pharmacy stand on the row; false when the card says them once for all. */ from: boolean; onDone: () => void }) {
  const { t, lang } = usePortal(); const { message } = App.useApp();
  const [open, setOpen] = useState(false); const [left, setLeft] = useState(''); const [note, setNote] = useState(''); useTyped('refill', note, setNote); const [busy, setBusy] = useState(false);
  const send = async () => { setBusy(true); try { await papi(`/api/portal/health/medications/${med.id}/refill`, { json: { left, note } }); void message.success(t.refillSent); setOpen(false); onDone(); } catch (e) { void message.error(say(e, t)); } finally { setBusy(false); } };
  const later = (words: string, n: number) => (n > 0 && /^\p{Lu}\p{Ll}/u.test(words) ? words[0]!.toLowerCase() + words.slice(1) : words);
  const how = [med.dose, med.route ? (med.own_words ? null : t.routes[med.route]) ?? med.how_taken : null, med.how_often, med.as_needed ? t.asNeeded : null].filter((x): x is string => Boolean(x)).map(later).join(', ');
  const why = [med.why ? t.takenFor(med.why) : null, ...(from ? [med.prescriber ? t.prescribedBy(med.prescriber) : null, med.pharmacy] : [])].filter(Boolean).join(' · ');
  return (
    <li>
      <div className="pt-fact">
        <span className="pt-fact-words">
          <strong>{med.name}</strong>{how && <b>{how}</b>}{why && <span>{why}</span>}
          {(med.dose || med.how_often || med.why) && <Typed />}
          {med.refill_asked_at && <span className="pt-ok">{t.refillAsked(shortDate(med.refill_asked_at, lang))}</span>}
        </span>
        {med.on_hold ? <Tag variant="filled" color="gold">{t.onHold}</Tag> : !med.refill_asked_at && refills && !open && <Button className="pt-soft" aria-label={`${t.askRefill}: ${med.name}`} onClick={() => setOpen(true)}>{t.refill}</Button>}
      </div>
      {open && <div className="pt-ask">
        <label className="pt-label" htmlFor={`left-${med.id}`}>{t.refillLeft}</label><Input id={`left-${med.id}`} size="large" maxLength={100} value={left} onChange={(e) => setLeft(e.target.value)} />
        <label className="pt-label" htmlFor={`note-${med.id}`}>{t.noteOptional}</label><Input.TextArea id={`note-${med.id}`} rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
        <div className="pt-actions"><Button type="primary" size="large" loading={busy} onClick={() => void send()}>{t.refillSend}</Button><Button size="large" onClick={() => setOpen(false)}>{t.cancel}</Button></div>
      </div>}
    </li>
  );
}

/** One short list of the record (allergies, conditions, vaccines) under its own name; with nothing in it, what the record says about it. */
function Part({ mark, title, rows, none }: { mark: IconName; title: string; rows: Array<{ id: string; name: string; more?: string | null; typed?: boolean }>; none?: string }) {
  return (
    <section className="pt-part">
      <h3><Icon name={mark} size={20} />{title}</h3>
      {rows.length ? <ul className="l-list">{rows.map((x) => <li key={x.id}><strong>{x.name}</strong>{x.more && <span>{x.more}</span>}{x.typed && <Typed />}</li>)}</ul> : <p>{none}</p>}
    </section>
  );
}

export function HealthPage({ refills }: { refills: boolean }) {
  const { t, lang } = usePortal(); const notes = useNotes();
  const q = useQuery({ queryKey: ['portal-health'], queryFn: () => papi<Health>('/api/portal/health') }); const h = q.data;
  const page = (children: ReactNode) => <div className="pt-page"><header className="pt-page-head l-flex l-mid l-g16"><h1 className="pt-hello">{t.health}</h1></header>{children}</div>;
  if (q.isLoading) return page(<Card><Skeleton active paragraph={{ rows: 5 }} title={false} /></Card>);
  if (q.error || !h) return page(<Card><p className="pt-quiet">{say(q.error, t)}</p><Button onClick={() => void q.refetch()}>{t.tryAgain}</Button></Card>);
  if (!h.available) return page(<Card><p className="pt-quiet">{t.healthOff}</p></Card>);
  const meds = h.medications!; const results = h.results!; const conditions = h.conditions ?? []; const allergies = h.allergies!; const vaccines = h.vaccines!;
  const written = Boolean(notes.data?.notes.length || notes.data?.held.length);
  const lists = conditions.length + allergies.length + vaccines.length > 0 || Boolean(h.no_known_allergies);
  const main = meds.length + results.length + (h.scores?.length ?? 0) > 0 || written;
  // One prescriber and one pharmacy for the whole list are said once, under it.
  const same = (key: 'prescriber' | 'pharmacy') => meds.every((x) => x[key] === meds[0]?.[key]); const once = meds.length > 1 && same('prescriber') && same('pharmacy') && Boolean(meds[0]?.prescriber || meds[0]?.pharmacy);
  const side = <>
    {(main || lists) && <section className="pt-card pt-parts">
      {!meds.length && <Part mark="pill" title={t.meds} rows={[]} none={t.medsNone} />}
      {!results.length && <Part mark="vitals" title={t.results} rows={[]} none={t.resultsNone} />}
      <Part mark="warning" title={t.allergies} rows={allergies.map((a) => ({ id: a.id, name: a.name, more: a.reaction, typed: Boolean(a.reaction) }))} none={h.no_known_allergies ? t.noKnownAllergies : t.allergiesNone} />
      {h.conditions && <Part mark="clinical" title={t.conditions} rows={conditions} none={t.conditionsNone} />}
      <Part mark="vaccine" title={t.vaccines} rows={vaccines.map((v) => ({ id: v.id, name: v.vaccine, more: [v.given_on ? longDate(v.given_on, lang) : null, v.next_due ? t.nextDue(longDate(v.next_due, lang)) : null].filter(Boolean).join(' · ') }))} none={t.vaccinesNone} />
    </section>}
    <SharingCards />
  </>;
  return page(
    <>
      <Plans />
      <Split side={side}>
        {!main && !lists && !notes.isLoading && <Drawn art="health" title={t.healthNone} text={t.healthNoneText} />}
        {results.length > 0 && <Card title={t.results} mark="vitals"><Results results={results} /></Card>}
        {meds.length > 0 && <Card title={t.meds} mark="pill">
          <ul className="pt-facts">{meds.map((m) => <Medication refills={refills} from={!once} key={m.id} med={m} onDone={() => void q.refetch()} />)}</ul>
          <p className="pt-meta">{once && <>{[meds[0]!.prescriber ? t.prescribedBy(meds[0]!.prescriber) : null, meds[0]!.pharmacy].filter(Boolean).join(' · ')}<br /></>}{t.medWrong}</p>
        </Card>}
        <Notes />
        {Boolean(h.scores?.length) && <Card title={t.scores} mark="assessment"><Scores scores={h.scores!} /></Card>}
        <Outside />
      </Split>
    </>,
  );
}
