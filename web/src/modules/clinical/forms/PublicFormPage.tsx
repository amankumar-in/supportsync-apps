// A form a member fills on their own phone or computer, from a single-use link. No sign-in. Answers
// save as they go and can be finished later until the link expires; the agency checks them after.
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Progress, Segmented, Skeleton, Space, Typography } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router';
import { api, ApiError } from '../../../lib/api';
import { focusFormField, FormRenderer, useFormEvaluation } from '../FormRenderer';
import { tr, type Answers, type FormDefinition, type Lang } from '../forms-eval';
import { Nothing } from '../../../ui/Page';
import '../../../styles/calendar-public.css';
import '../../../styles/clinical.css';
import '../_styles/forms-chart.css';

interface PublicForm { title: string; language: Lang; definition: FormDefinition; answers: Answers; visible: Record<string, boolean>; required: Record<string, boolean>; expiresAt: string }

const WORDS = {
  en: { saved: 'Saved', saving: 'Saving…', submit: 'Send my answers', next: 'Next', back: 'Back', done: 'Thank you', doneSub: 'Your answers were sent. Someone from the agency will go over them with you.', gone: 'This link is not working', failed: 'This page could not be loaded', retry: 'Try again', goneSub: 'It may have been used already or expired. Contact the agency.', fix: 'Answer the questions marked in red.', expires: 'You can come back to this link until', notSaved: 'Your answers could not be saved. Check your connection.' },
  es: { saved: 'Guardado', saving: 'Guardando…', submit: 'Enviar mis respuestas', next: 'Siguiente', back: 'Atrás', done: 'Gracias', doneSub: 'Sus respuestas fueron enviadas. Alguien de la agencia las revisará con usted.', gone: 'Este enlace no funciona', failed: 'No se pudo cargar esta página', retry: 'Volver a intentar', goneSub: 'Puede que ya se haya usado o que haya vencido. Comuníquese con la agencia.', fix: 'Conteste las preguntas marcadas en rojo.', expires: 'Puede volver a este enlace hasta el', notSaved: 'No se pudieron guardar sus respuestas. Revise su conexión.' },
};

export function PublicFormPage() {
  const { token } = useParams();
  const q = useQuery({ queryKey: ['public-clinical-form', token], queryFn: () => api<PublicForm>(`/api/public/forms/${token}`), retry: false });
  if (q.isPending) return <div className="calp-shell"><Card className="calp-card calp-narrow"><Skeleton active /></Card></div>;
  if (q.error || !q.data) {
    const t = WORDS.en; const gone = q.error instanceof ApiError && q.error.status < 500;
    return <div className="calp-shell"><Card className="calp-card calp-narrow"><Nothing title={gone ? t.gone : t.failed} action={!gone && <Button size="large" onClick={() => void q.refetch()}>{t.retry}</Button>}>{gone ? t.goneSub : undefined}</Nothing></Card></div>;
  }
  return <Filling token={token!} form={q.data} />;
}

function Filling({ token, form }: { token: string; form: PublicForm }) {
  const [lang, setLang] = useState<Lang>(form.language ?? 'en');
  const [answers, setAnswers] = useState<Answers>(form.answers ?? {});
  const [state, setState] = useState<'saved' | 'saving' | 'failed'>('saved');
  const [page, setPage] = useState(0);
  const [showErrors, setShowErrors] = useState(false);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const t = WORDS[lang];
  const evaluation = useFormEvaluation(form.definition, answers, { lang });
  const pages = (evaluation?.pages ?? []).filter((p) => p.visible && p.reachable);
  const current = pages[Math.min(page, pages.length - 1)];
  const timer = useRef<number | undefined>(undefined);
  const save = async (next: Answers, submit = false) => {
    setState('saving');
    try { const r = await api<{ saved: boolean; submitted: boolean }>(`/api/public/forms/${token}`, { json: { answers: next, submit } }); setState('saved'); return r; }
    catch { setState('failed'); return null; }
  };
  const onChange = (next: Answers) => { setAnswers(next); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => void save(next), 1200); };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const submit = async () => {
    setShowErrors(true);
    if (evaluation && !evaluation.complete) {
      // To the first question still open, on whichever page it is.
      const key = evaluation.errors[0]!.field.split('.')[0]!; const at = pages.findIndex((p) => form.definition.pages.find((d) => d.key === p.key)?.sections.some((s) => s.fields.some((f) => f.key === key)));
      if (at >= 0) setPage(at); window.setTimeout(() => focusFormField('pf', key), 60); return;
    }
    setBusy(true);
    window.clearTimeout(timer.current);
    const r = await save(answers, true);
    setBusy(false);
    if (r?.submitted) setDone(true);
  };
  if (done) return <div className="calp-shell"><Card className="calp-card calp-narrow"><Nothing title={t.done}>{t.doneSub}</Nothing></Card></div>;
  return (
    <div className="calp-shell">
      <Card className="calp-card calp-narrow cl-public-form">
        <Space className="cl-public-head" wrap>
          <Typography.Title level={3} className="calp-title">{tr(form.definition.title, lang) || form.title}</Typography.Title>
          {form.definition.languages.length > 1 && <Segmented value={lang} onChange={(v) => setLang(v as Lang)} options={form.definition.languages.map((l) => ({ value: l, label: l === 'es' ? 'Español' : 'English' }))} />}
        </Space>
        {evaluation && <Progress percent={evaluation.progress.percent} size="small" showInfo={false} />}
        <Typography.Text type="secondary" className="calp-note" role="status" aria-live="polite">{state === 'saving' ? t.saving : state === 'failed' ? t.notSaved : t.saved} · {t.expires} {new Date(form.expiresAt).toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US')}</Typography.Text>
        {showErrors && evaluation && !evaluation.complete && <Alert type="error" showIcon title={t.fix} className="ss-gap-top" />}
        <div className="ss-gap-top">
          <FormRenderer def={form.definition} answers={answers} onChange={onChange} evaluation={evaluation} lang={lang} showErrors={showErrors} pageKey={pages.length > 1 ? current?.key : undefined} touch signedIn={false} idPrefix="pf" />
        </div>
        <div className="cl-response-nav">
          {pages.length > 1 && <Button size="large" disabled={page === 0} onClick={() => { setPage(page - 1); window.scrollTo({ top: 0 }); }}>{t.back}</Button>}
          <span className="ss-toolbar-spacer" />
          {pages.length > 1 && page < pages.length - 1
            ? <Button size="large" type="primary" onClick={() => { setPage(page + 1); window.scrollTo({ top: 0 }); }}>{t.next}</Button>
            : <Button size="large" type="primary" loading={busy} onClick={() => void submit()}>{t.submit}</Button>}
        </div>
      </Card>
    </div>
  );
}
