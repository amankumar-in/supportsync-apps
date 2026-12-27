// A screening tool opened inside the assessment: its questions are read word for word, each answer is saved as it is given, and its result goes back into the question it was opened from.
// The crisis protocol stands on top as soon as an answer asks for it. Precedent: Epic's screening flowsheets, opened from the visit and closed with a score.
import { App, Button, Drawer, Skeleton } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { cPatch, cPost, errorText, useClinical, useRefreshClinical, type ResponseView } from '../api';
import type { Answers } from '../forms-eval';
import { focusFormField, FormRenderer, useFormEvaluation, withHiddenAnswers } from '../FormRenderer';
import { Calls } from '../../../ui/Calls';
import { useDocumentPen } from '../../../ui/document/pen';
import { Icon } from '../../../ui/Icon';
import { Notice, type Situation } from '../../../ui/Page';

export function ToolPanel({ id, memberName, onClose }: { id: string; memberName: string; onClose: (done: boolean) => void }) {
  const q = useClinical<ResponseView>(['response', id], `/responses/${id}`); const pen = useDocumentPen('form_response', id, q.data?.response.status === 'draft', q.refetch, q.data?.response.updated_at);
  return q.data && !pen.reading ? <Open key={id} initial={q.data} memberName={memberName} onClose={onClose} /> : <Drawer open size={640} title="Screening" onClose={() => onClose(false)}>{pen.pen.state === 'other' ? <Notice of={[{ tone: 'info', title: `${pen.pen.holder?.name ?? 'Someone else'} is writing this`, action: <Button loading={pen.pen.taking} onClick={pen.pen.take}>Take over</Button> }]} /> : <Skeleton active paragraph={{ rows: 8 }} />}</Drawer>;
}

function Open({ initial, memberName, onClose }: { initial: ResponseView; memberName: string; onClose: (done: boolean) => void }) {
  const { message } = App.useApp(); const refresh = useRefreshClinical(); const r = initial.response; const def = initial.definition; const [answers, setAnswers] = useState<Answers>(r.answers ?? {}); const [server, setServer] = useState(initial.evaluation); const [errors, setErrors] = useState(false); const [busy, setBusy] = useState(false); const [failed, setFailed] = useState(false);
  const local = useFormEvaluation(def, answers); const evaluation = useMemo(() => withHiddenAnswers(local, server, answers), [local, server, answers]);
  const version = useRef(r.updated_at as string | undefined); const waiting = useRef<Answers | null>(null); const timer = useRef<number | undefined>(undefined); const running = useRef<Promise<void>>(Promise.resolve());
  const flush = useCallback(() => { window.clearTimeout(timer.current); running.current = running.current.then(async () => {
    const next = waiting.current; if (!next) return; waiting.current = null;
    try { const v = await cPatch<ResponseView>(`/responses/${r.id}`, { answers: next, version: version.current }); version.current = v.response.updated_at as string | undefined; setServer(v.evaluation); setFailed(false); } catch (e) { waiting.current ??= next; setFailed(true); throw e; }
  }).catch((e: unknown) => { void message.error(errorText(e, 'Could not save your answers. Retry.')); }); return running.current; }, [r.id, message]);
  useEffect(() => () => { void flush(); }, [flush]);
  const change = (next: Answers) => { setAnswers(next); waiting.current = next; window.clearTimeout(timer.current); timer.current = window.setTimeout(() => void flush(), 500); };
  const finish = async () => {
    setErrors(true); if (evaluation && !evaluation.complete && !evaluation.stop) { const f = evaluation.errors[0]?.field.split('.')[0]; if (f) focusFormField('tool', f); return; }
    setBusy(true); try { await flush(); if (waiting.current) return; await cPost(`/responses/${r.id}/complete`, { answers }); refresh(); onClose(true); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); }
  };
  const protocol = initial.crisisProtocol ?? 'Your agency has not recorded one. 988 Suicide and Crisis Lifeline: call or text 988, at any hour. In immediate danger: call 911.';
  const grave = (evaluation?.alerts ?? []).filter((a) => a.severity === 'critical' || a.severity === 'high').map((a): Situation => ({ tone: 'bad', title: a.message, why: a.flag === 'suicide_risk' ? <span className="l-block l-pre"><b>Crisis protocol: </b><Calls>{protocol}</Calls></span> : undefined }));
  return (
    <Drawer open size={640} title={r.form_name} rootClassName="ss-asks" onClose={() => { void flush().then(() => { refresh(); onClose(false); }); }}
      footer={<div className="iv-tool-foot"><span className={failed ? 'l-warn' : 'l-quiet'}>{failed ? 'Not saved' : memberName}</span><Button type="primary" size="large" loading={busy} onClick={() => void finish()}>Finish screening</Button></div>}>
      <Notice of={grave} />
      <div className="iv-tool"><p className="iv-exact"><Icon name="quote" />“I’m going to read these exactly as written.”</p><FormRenderer def={def} answers={answers} onChange={change} evaluation={evaluation} showErrors={errors} idPrefix="tool" tiles touch attachTo={{ object: 'form_response', id: r.id }} /></div>
    </Drawer>
  );
}
