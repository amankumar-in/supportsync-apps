// One form being filled by the person it is about: page by page or one question at a time, saved as they go and kept on the device while there is no
// connection, a check of their answers before sending, and what happens next. Used by the private link, the member website and a handed-over device.
// Precedents: Typeform (one question at a time), Jotform (review before sending), Phreesia (intake before a visit).
import { Button, Progress, Skeleton } from 'antd';
import { useCallback, type ComponentProps, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError } from '../../../lib/api';
import { Icon } from '../../../ui/Icon';
import { Nothing, Notice } from '../../../ui/Page';
import { FormRenderer, focusFormField, useFormEvaluation, type FileValue } from '../FormRenderer';
import { allFields, isInput, tr, type Answers, type FormDefinition, type Lang } from '../forms-eval';
import '../../../styles/clinical.css';

export interface FillView { title: string; language: Lang; definition: FormDefinition; answers: Answers; expiresAt?: string | null; /** Answers carried from their last form or their record, still unconfirmed. */ carried?: Answers; /** Those they already said are still right. */ confirmed?: string[]; ctx?: Record<string, unknown>; theme?: FormTheme; agency?: string }
export interface FormTheme { accent: string; background: string; logo?: string | null }
export interface Sent { saved: boolean; submitted: boolean; closing?: string | null; sign?: string | null }
export const themeClass = (theme?: FormTheme) => (theme ? `ff-theme ff-accent-${theme.accent} ff-bg-${theme.background}` : 'ff-theme ff-accent-blue ff-bg-plain');

const WORDS = {
  en: { saved: 'Saved', saving: 'Saving…', offline: 'No connection. Your answers are kept on this device and sent when it’s back.', review: 'Check my answers', send: 'Send my answers', next: 'Next', back: 'Back', edit: 'Change', done: 'Thank you', doneSub: 'Your answers were sent. Your care team will review them with you.', sign: 'Sign now', print: 'Print or save a copy', fix: 'Fix these before sending', expires: 'You can come back to this link until', checkTitle: 'Check your answers', step: 'of', carried: 'Is this still correct?', yes: 'Yes', confirmed: 'Confirmed' },
  es: { saved: 'Guardado', saving: 'Guardando…', offline: 'Sin conexión. Sus respuestas se guardan en este dispositivo y se envían cuando vuelva.', review: 'Revisar mis respuestas', send: 'Enviar mis respuestas', next: 'Siguiente', back: 'Atrás', edit: 'Cambiar', done: 'Gracias', doneSub: 'Sus respuestas fueron enviadas. Su equipo de atención las revisará con usted.', sign: 'Firmar ahora', print: 'Imprimir o guardar una copia', fix: 'Corrija esto antes de enviar', expires: 'Puede volver a este enlace hasta el', checkTitle: 'Revise sus respuestas', step: 'de', carried: '¿Sigue siendo correcto?', yes: 'Sí', confirmed: 'Confirmado' },
};

/** Answers waiting for a connection. Nothing else is kept on a device, and this goes once they are sent. */
const PREFIX = 'ss-form-waiting:';
export const clearWaitingForms = () => { for (let i = localStorage.length - 1; i >= 0; i--) { const k = localStorage.key(i); if (k?.startsWith(PREFIX)) localStorage.removeItem(k); } };
const read = (key: string): Answers | null => { if (!key) return null; try { return JSON.parse(localStorage.getItem(PREFIX + key) ?? 'null') as Answers | null; } catch { return null; } };
const keep = (key: string, answers: Answers | null) => { if (!key) return; try { if (answers) localStorage.setItem(PREFIX + key, JSON.stringify(answers)); else localStorage.removeItem(PREFIX + key); } catch { /* a full or closed store only means no offline copy */ } };

export interface FillingProps {
  view: FillView;
  /** Names the copy kept on the device while offline. Never holds anything about the person. Empty on a handed-over device: nothing is kept there. */
  storageKey: string;
  /** A staff device handed to the person for this one turn: nothing of theirs stays on it, so no printed or saved copy either. */
  shared?: boolean;
  lang: Lang;
  save: (answers: Answers, submit: boolean, confirmed: string[]) => Promise<Sent>;
  upload?: (field: string, file: File) => Promise<FileValue>;
  assets?: ComponentProps<typeof FormRenderer>['assets'];
  onSent?: (sent: Sent) => void;
  /** What comes after this one, offered once it is sent. */
  after?: (sent: Sent) => ReactNode;
  /** Where "Sign now" leads. */
  onSign?: (url: string) => void;
}

/** An answer from the server that says no. A lost connection, or a server that is starting again, is not one: the answers are kept and sent later. */
const refused = (e: unknown): e is ApiError => e instanceof ApiError && e.status > 0 && ![502, 503, 504].includes(e.status);

export function Filling({ view, storageKey, shared, lang, save, upload, assets, onSent, onSign, after }: FillingProps) {
  const def = view.definition; const t = WORDS[lang];
  const [answers, setAnswers] = useState<Answers>(() => ({ ...view.answers, ...read(storageKey) }));
  const [state, setState] = useState<'saved' | 'saving' | 'offline'>('saved');
  const [at, setAt] = useState(0);
  const [review, setReview] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [sent, setSent] = useState<Sent | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const evaluation = useFormEvaluation(def, answers, { lang, ctx: view.ctx });
  const oneByOne = def.settings?.layout === 'one_at_a_time';
  // A step is a page, or a question when the form asks one at a time.
  const steps = useMemo(() => {
    const pages = def.pages.filter((p) => evaluation?.pages.find((x) => x.key === p.key)?.reachable !== false && evaluation?.pages.find((x) => x.key === p.key)?.visible !== false);
    if (!oneByOne) return pages.map((p) => ({ key: p.key, def: null as FormDefinition | null }));
    return pages.flatMap((p) => p.sections.flatMap((s) => s.fields.filter((f) => evaluation?.visible[f.key] !== false && !f.hidden && f.type !== 'hidden').map((f) => ({ key: f.key, def: { ...def, pages: [{ ...p, sections: [{ ...s, fields: [f] }] }] } }))));
  }, [def, evaluation, oneByOne]);
  const step = steps[Math.min(at, Math.max(steps.length - 1, 0))];
  // Gone on with, here or on another device: it opens where the person had got to, not at the start. Their own answers say how far that is;
  // one filled in for them from last time or from their record does not.
  const placed = useRef(false);
  useEffect(() => {
    if (placed.current || !evaluation || steps.length < 2) return;
    placed.current = true;
    const own = new Set(Object.keys({ ...view.answers, ...read(storageKey) }).filter((k) => !(k in (view.carried ?? {}))));
    const has = steps.map((s) => (s.def ? own.has(s.key) : def.pages.find((p) => p.key === s.key)?.sections.some((x) => x.fields.some((f) => own.has(f.key)))));
    const last = has.lastIndexOf(true);
    if (last >= 0) setAt(Math.min(steps.length - 1, oneByOne ? last + 1 : last));
  }, [evaluation, steps, view, storageKey, def, oneByOne]);
  const [confirmed, setConfirmed] = useState<string[]>([]);
  const confirmedNow = useRef(confirmed);
  // "Is this still right?": Yes notes it, Change goes to the answer. Said once, on any device.
  const marks: Record<string, ReactNode> = {
    ...Object.fromEntries([...(view.confirmed ?? []), ...confirmed].map((k) => [k, <span key={k} className="cl-ff-mark-carried"><Icon name="check" />{t.confirmed}</span>])),
    ...Object.fromEntries(Object.entries(view.carried ?? {}).filter(([k, v]) => !confirmed.includes(k) && JSON.stringify(answers[k] ?? null) === JSON.stringify(v))
      .map(([k]) => [k, <span key={k} className="cl-ff-mark-carried">{t.carried}<span className="cl-no-print cl-ff-mark-choose"><Button onClick={() => setConfirmed((list) => [...list, k])}>{t.yes}</Button><Button onClick={() => focusFormField('fill', k)}>{t.edit}</Button></span></span>])),
  };
  const latest = useRef(answers); useEffect(() => { latest.current = answers; }, [answers]);
  const timer = useRef<number | undefined>(undefined);
  const unsaved = useRef(false);
  const store = useCallback(async () => {
    setState('saving');
    try { const sending = latest.current; await save(sending, false, confirmedNow.current); if (sending === latest.current) unsaved.current = false; keep(storageKey, null); setState('saved'); }
    catch (e) { if (refused(e)) { setState('saved'); setProblem(e.message); } else { keep(storageKey, latest.current); setState('offline'); } }
  }, [save, storageKey]);
  const onChange = (next: Answers) => { setAnswers(next); latest.current = next; unsaved.current = true; setProblem(''); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => void store(), 1500); };
  // "Still right" is saved at once, with the answers as they stand.
  useEffect(() => {
    if (confirmed.length === confirmedNow.current.length) return;
    confirmedNow.current = confirmed; window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void store(), 0);
  }, [confirmed, store]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  // Closing the page right after typing must not lose the answer: what is not yet saved is kept on the device and sent next time.
  useEffect(() => { const leaving = () => { if (unsaved.current) keep(storageKey, latest.current); }; window.addEventListener('pagehide', leaving); return () => window.removeEventListener('pagehide', leaving); }, [storageKey]);
  useEffect(() => { const again = () => { if (read(storageKey)) void store(); }; window.addEventListener('online', again); return () => window.removeEventListener('online', again); }, [store, storageKey]);
  // Answers kept from a page that was closed too soon are sent on opening it again.
  const resent = useRef(false);
  useEffect(() => { if (resent.current || !read(storageKey)) return; resent.current = true; timer.current = window.setTimeout(() => void store(), 0); }, [store, storageKey]);
  // A server that was starting again sends no "online": try again every few seconds until it goes through.
  useEffect(() => { if (state !== 'offline') return; const every = window.setInterval(() => void store(), 8000); return () => window.clearInterval(every); }, [state, store]);

  const goTo = (key: string) => {
    const i = steps.findIndex((s) => (s.def ? s.key === key : def.pages.find((p) => p.key === s.key)?.sections.some((x) => x.fields.some((f) => f.key === key))));
    setReview(false); if (i >= 0) setAt(i); window.setTimeout(() => focusFormField('fill', key), 80);
  };
  // Next, Back and "check my answers" change what is on the screen: focus goes with it, so a keyboard carries on from there and a screen reader says what is now asked.
  const body = useRef<HTMLDivElement>(null);
  const moved = () => window.setTimeout(() => body.current?.focus({ preventScroll: true }), 80);
  const errors = evaluation?.errors ?? [];
  const toReview = () => { setShowErrors(true); if (errors.length) { goTo(errors[0]!.field); return; } setReview(true); window.scrollTo({ top: 0 }); moved(); };
  const submit = async () => {
    setBusy(true); setProblem(''); window.clearTimeout(timer.current);
    try { const r = await save(answers, true, confirmed); keep(storageKey, null); setSent(r); onSent?.(r); }
    catch (e) { if (refused(e)) setProblem(e.message); else { keep(storageKey, answers); setState('offline'); } }
    finally { setBusy(false); }
  };

  if (!evaluation) return <Skeleton active />;
  if (sent) return (
    <div className="cl-fill-done">
      <Nothing title={t.done} action={<div className="cl-fill-nav is-center">
        {!shared && <Button size="large" className="cl-no-print" icon={<Icon name="print" />} onClick={() => window.print()}>{t.print}</Button>}
        {sent.sign && <Button size="large" type="primary" className="cl-no-print" onClick={() => onSign?.(sent.sign!)}>{t.sign}</Button>}
        {after?.(sent)}
      </div>}>{sent.closing ?? t.doneSub}</Nothing>
      {!shared && <div className="cl-fill-copy"><FormRenderer def={def} answers={answers} lang={lang} ctx={view.ctx} readOnly signedIn={false} idPrefix="copy" assets={assets} /></div>}
    </div>
  );
  const percent = evaluation.progress.percent;
  const labels = new Map(allFields(def).filter(isInput).map((f) => [f.key, tr(f.label, lang)]));
  return (
    <div className="cl-fill">
      <Progress percent={percent} size="small" showInfo={false} aria-label={`${percent}%`} />
      <div className="cl-fill-state" role="status" aria-live="polite">{state === 'saving' ? t.saving : state === 'offline' ? t.offline : t.saved}{view.expiresAt && ` · ${t.expires} ${new Date(view.expiresAt).toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`}{oneByOne && !review && steps.length > 1 && ` · ${at + 1} ${t.step} ${steps.length}`}</div>
      <Notice of={[
        problem && { tone: 'bad', title: problem },
        showErrors && errors.length > 0 && { tone: 'bad', title: t.fix, why: <ul className="cl-fill-errors">{errors.map((e, i) => <li key={i}><button type="button" onClick={() => goTo(e.field)}>{e.message || labels.get(e.field)}</button></li>)}</ul> },
      ]} />
      <div ref={body} tabIndex={-1} role="group" aria-label={review ? t.checkTitle : (step && labels.get(step.key)) || tr(def.title, lang)}>
        {review
          ? <><h2 className="cl-fill-title">{t.checkTitle}</h2><FormRenderer def={def} answers={answers} evaluation={evaluation} lang={lang} ctx={view.ctx} readOnly signedIn={false} idPrefix="rv" assets={assets} /></>
          : <FormRenderer def={step?.def ?? def} answers={answers} onChange={onChange} evaluation={evaluation} lang={lang} ctx={view.ctx} marks={marks} showErrors={showErrors} pageKey={!oneByOne && steps.length > 1 ? step?.key : undefined} touch signedIn={false} idPrefix="fill" upload={upload} assets={assets} />}
      </div>
      <div className="cl-fill-nav cl-no-print">
        {(review || at > 0) && <Button size="large" onClick={() => { if (review) setReview(false); else setAt(at - 1); window.scrollTo({ top: 0 }); moved(); }}>{review ? t.edit : t.back}</Button>}
        <span className="ss-toolbar-spacer" />
        {review ? <Button size="large" type="primary" loading={busy} onClick={() => void submit()}>{t.send}</Button>
          : at < steps.length - 1 ? <Button size="large" type="primary" onClick={() => { setAt(at + 1); window.scrollTo({ top: 0 }); moved(); }}>{t.next}</Button>
            : <Button size="large" type="primary" onClick={toReview}>{t.review}</Button>}
      </div>
    </div>
  );
}
