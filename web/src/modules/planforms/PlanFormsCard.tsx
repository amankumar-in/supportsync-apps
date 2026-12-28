// The plan's own forms for a referral, a member or a case: which apply, which exist, where each stands and the one thing to do with it. One list, whether a form is completed on the screen or by hand.
// What is in work comes first, then what the plan requires by its day; forms that only sometimes apply are folded. Shown on the member's Authorization place, on a referral and on the page that workflow
// steps open. Precedent: CoverMyMeds, where each request says its state and the next action in one row.
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Dropdown, Form, Input, Modal, Select, Skeleton, Upload } from 'antd';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { formatDate } from '../../lib/format';
import { ApiError } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { Rows, type RowItem } from '../../ui/Cards';
import { Icon } from '../../ui/Icon';
import { Said } from '../../ui/ListBar';
import { Fold, Nothing, Notice, Panel, Status, type Tone } from '../../ui/Page';
import { FormDialog } from '../billing/shared';
import { errorText, uploadFile } from '../documents/api';
import { checkAddress } from '../eligibility/shared';
import { finalLabel, getOptions, KIND, startForm, STATUS, type FormOption, type Subject, type VersionRow } from './api';
import { handStatus, startByHand } from './hand';
import '../../styles/member-money.css';

const NEED = { required: 'Required', conditional: 'When it applies', optional: 'Optional' } as const;
/** The same form in other languages: started from one row, the member's language first. */
const family = (f: FormOption) => `${f.set}/${f.id.replace(/-(EN|ES|ENES)$/, '')}`; const gone = (x: { status: string }) => ['superseded', 'cancelled'].includes(x.status);
/** What is done next with a form that was begun. */
const STEP: Record<string, string> = { draft: 'Continue', finalized: 'Record submission', sent: 'Record receipt', acknowledged: 'Record answer', rejected: 'Correct it' };
interface Line extends RowItem { stage: 'work' | 'start' | 'done' | 'later' | 'never'; kind: string; due?: string | null; why?: string | null }

export function PlanFormsCard({ subject, kinds, title = 'Forms of the health plan' }: { subject: Subject; kinds?: string[]; title?: string; /** In a side column. */ aside?: boolean }) {
  const navigate = useNavigate(); const { message } = App.useApp(); const { can } = useMeta(); const q = useQuery({ queryKey: ['plan-form-options', subject.memberId ?? null, subject.referralId ?? null, subject.episodeId ?? null], queryFn: () => getOptions(subject) });
  const [busy, setBusy] = useState<string | null>(null); const [need, setNeed] = useState<FormOption | null>(null); const [pick, setPick] = useState<FormOption | null>(null); const [problem, setProblem] = useState<string | null>(null);
  const [stage, setStage] = useState('all');
  if (q.isLoading) return <Panel title={title || 'Forms'}><Skeleton active paragraph={{ rows: 3 }} title={false} /></Panel>;
  if (!q.data) return <Panel title={title || 'Forms'}><Nothing title="Plan forms did not load" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{errorText(q.error)}</Nothing></Panel>;
  const d = q.data;
  // On a case the forms of one stage can be shown alone.
  const stages = subject.episodeId && !kinds ? [...new Set([...d.forms, ...(d.hand?.forms ?? [])].map((f) => f.kind))] : [];
  const fits = (kind: string) => (!kinds || kinds.includes(kind)) && (stage === 'all' || !stages.includes(stage) || kind === stage);
  const start = async (form: FormOption, reason?: string) => {
    if (!reason && d.choices.some((c) => c.state === 'several' && c.forms.includes(form.id))) { setPick(form); return; }
    setBusy(form.id); try { navigate(`/plan-forms/${(await startForm(subject, form.id, reason)).id}`); }
    // The publisher does not serve this blank to software: a person adds it once.
    catch (e) { if (e instanceof ApiError && e.code === 'blank_needed') { setProblem(null); setNeed(form); } else void message.error(errorText(e)); } finally { setBusy(null); }
  };
  const begin = async (blank: string) => { setBusy(blank); try { navigate(`/plan-forms/${(await startByHand(blank, subject)).id}`); } catch (e) { void message.error(errorText(e)); } finally { setBusy(null); } };
  const dated = (x: Pick<VersionRow, 'status' | 'sentAt' | 'finalizedAt' | 'acknowledgeBy'>, answerBy?: string | null) => (x.status === 'sent' ? (x.acknowledgeBy ? `Receipt due ${formatDate(x.acknowledgeBy)}` : `Sent ${formatDate(x.sentAt)}`) : x.status === 'acknowledged' && answerBy ? `Answer due ${formatDate(answerBy)}` : x.finalizedAt ? `Final ${formatDate(x.finalizedAt)}` : null);
  const opened = (id: string, status: { label: string; tone: Tone } | null, step: string | undefined): Partial<RowItem> => ({ to: `/plan-forms/${id}`, end: status && <Status tone={status.tone}>{status.label}</Status>, actions: step && d.canEdit ? <Link to={`/plan-forms/${id}`}><Button size="small">{step}</Button></Link> : undefined });
  const startButton = (form: FormOption, langs: FormOption[]) => (langs.length > 1 ? <Dropdown trigger={['click']} menu={{ items: langs.map((f) => ({ key: f.id, label: f.language.replace('; ', ' and '), onClick: () => void start(f) })) }}><Button size="small" loading={langs.some((f) => f.id === busy)}>Start <Icon name="down" size={12} /></Button></Dropdown> : <Button size="small" loading={busy === form.id} onClick={() => void start(form)}>Start</Button>);
  const mine = d.forms.filter((f) => fits(f.kind)); const begun = new Set(mine.filter((f) => f.versions.some((x) => !gone(x))).map(family)); const first = new Set<string>();
  const screen = mine.filter((f) => { const k = family(f); if (f.versions.length) return true; if (begun.has(k) || first.has(k)) return false; first.add(k); return true; }).map((form): Line => {
    const now = form.versions.find((x) => !gone(x)) ?? null; const kind = KIND[form.kind] ?? form.kind; const base = { key: form.id, icon: 'file' as const, tone: 'none' as const, title: form.title, kind: form.kind }; const about = [kind, form.language.replace('; ', ' and '), form.number, form.statewide && form.plan].filter(Boolean).join(' · ');
    if (now) return { ...base, tone: 'coral', stage: 'work', note: [about, dated(now)].filter(Boolean).join(' · '), ...opened(now.id, now.status === 'finalized' ? { label: finalLabel(now.finalKind), tone: 'info' } : STATUS[now.status] ?? null, STEP[now.status]) };
    if (form.refusal && !form.versions.length) return { ...base, stage: 'never', note: form.refusal, why: form.refusal };
    const source = [form.requirementSource, form.ruleNote, form.rule && `Rule ${form.rule}${form.ruleProposed ? ', not confirmed with the plan' : ''}`].filter(Boolean).join('. '); const words = form.kind === 'discontinuation' && form.requirement === 'required' ? 'When services end' : form.requirement ? NEED[form.requirement] : null; const by = form.due ? `due ${formatDate(form.due)}` : form.dueWords ? `${form.dueWords.charAt(0).toLowerCase()}${form.dueWords.slice(1)}` : null; const asks = [words, by].filter(Boolean).join(', ');
    const required = form.requirement === 'required' && form.kind !== 'discontinuation';
    return { ...base, stage: required || kinds ? 'start' : 'later', due: form.due, note: <>{asks && (source ? <><Said words={source}>{asks}</Said> · </> : `${asks} · `)}{about}</>, end: form.edition === 'changed' ? <Status tone="warn">New edition, not ready</Status> : <Status tone="none">Not started</Status>, actions: d.canEdit && form.edition !== 'changed' ? startButton(form, mine.filter((f) => family(f) === family(form) && !f.refusal)) : undefined };
  });
  // A form the plan asks for that nobody has put on file, unless one of its type is worked by hand.
  const asked = (d.absent ?? []).filter((x) => fits(x.kind) && ![...(d.hand?.blanks ?? []), ...(d.hand?.forms ?? [])].some((h) => h.kind === x.kind));
  // Worked by hand: the newest version speaks for a form.
  const hand = (d.hand?.forms ?? []).filter((f) => fits(f.kind) && f.status !== 'superseded').map((f): Line => { const settled = Boolean(f.answer) || f.status === 'cancelled'; return { key: f.id, icon: 'edit', tone: settled ? 'none' : 'coral', title: f.title, kind: f.kind, stage: settled ? 'done' : 'work', note: [KIND[f.kind] ?? f.kind, 'Worked by hand', dated(f, f.answer ? null : f.answerBy)].filter(Boolean).join(' · '), ...opened(f.id, handStatus(f), settled ? undefined : f.status === 'finalized' ? 'Record as sent' : STEP[f.status]) }; });
  const blanks = (d.hand?.blanks ?? []).filter((b) => fits(b.kind)); const all = [...screen, ...hand]; const of = (s: Line['stage']) => all.filter((x) => x.stage === s); const none = !all.length && !blanks.length;
  const now = [...of('work'), ...of('start').sort((x, y) => (x.due ?? '9').localeCompare(y.due ?? '9')), ...of('done')]; const later = of('later'); const never = of('never'); const lead = now.find((x) => x.stage !== 'done');
  const payerForms = d.payer && can('payer.edit') ? `/o/payer/${d.payer.id}?tab=methods` : null; const choices = d.choices.filter((c) => fits(c.kind));
  const extra = <span className="mm-row">{stages.length > 1 && <Select size="small" variant="borderless" popupMatchSelectWidth={false} aria-label="Stage" value={stage} onChange={setStage} options={[{ value: 'all', label: 'All stages' }, ...stages.map((k) => ({ value: k, label: KIND[k] ?? k }))]} />}{d.canEdit && blanks.length > 0 && <Dropdown trigger={['click']} menu={{ items: blanks.map((b) => ({ key: b.id, label: `${b.title}, ${b.edition}`, onClick: () => void begin(b.id) })) }}><Button size="small" loading={blanks.some((b) => b.id === busy)}>Start a form by hand</Button></Dropdown>}</span>;
  return (
    <Panel title={title || (d.plan ?? 'Forms')} extra={extra} className="mm-forms">
      <Notice of={[...choices.map((c) => ({ tone: 'warn' as const, title: c.title, why: c.why, action: c.state === 'none' && d.referralId && subject.referralId !== d.referralId && <Link to={`/referrals/${d.referralId}`}><Button size="small">Open referral</Button></Link> })), !d.identity.ok && !none && { tone: 'warn', title: 'Forms are not filled in from the records yet', why: d.identity.why, action: d.identity.fix && !(subject.referralId && d.identity.fix.path.startsWith(`/referrals/${subject.referralId}`)) && <Link to={checkAddress(d.identity.fix.path)}><Button size="small">{d.identity.fix.label}</Button></Link> }]} />
      {none ? <Nothing title={d.payer ? `No form of ${d.payer.name} is on file` : 'No payer on this case'} action={payerForms ? <Link to={payerForms}><Button>Add the plan’s blank form</Button></Link> : undefined}>{d.payer ? 'This doesn’t mean the plan requires no forms.' : null}</Nothing>
        : now.length ? <Rows label="Forms" items={now.map((x) => ({ ...x, next: x === lead && !choices.length }))} /> : <p className="mm-line">No form is needed now.</p>}
      {asked.length > 0 && !none && <p className="mm-line mm-after">Also needed, and not on file: {asked.map((x) => `${x.name}${x.dueWords ? `, ${x.dueWords.charAt(0).toLowerCase()}${x.dueWords.slice(1)}` : ''}`).join('; ')}. {payerForms && <Link to={payerForms}>Add blank form</Link>}</p>}
      {later.length > 0 && <Fold title="Other forms" summary={later.map((x) => String(x.title)).join(', ')}><Rows label="Other forms" items={later} /></Fold>}
      {never.length > 0 && <Fold title="Do not apply" summary={never.map((x) => String(x.title)).join(', ')}><Rows label="Do not apply" items={never} /></Fold>}
      {pick && <FormDialog<{ reason: string }> title="Start form" ok="Start form" onClose={() => setPick(null)} onSave={async (v) => { const form = pick; setPick(null); await start(form, v.reason); }}><p><strong>{pick.title}</strong></p><Form.Item name="reason" label="Why this form" rules={[{ required: true, whitespace: true, message: 'Why this form is required.' }]}><Input.TextArea rows={2} maxLength={500} /></Form.Item></FormDialog>}
      <Modal open={Boolean(need)} title="Add blank form" footer={null} onCancel={() => setNeed(null)} destroyOnHidden>
        {need && <>
          <p>{need.plan} does not let software fetch this form. <a href={need.url} target="_blank" rel="noreferrer">Download “{need.title}”</a>{need.number ? ` (${need.number})` : ''} and add it here once.</p>{problem && <Alert type="error" showIcon className="ss-gap-bottom" title={problem} />}
          <Upload accept=".pdf" maxCount={1} showUploadList={false} customRequest={({ file, onSuccess, onError }) => { uploadFile('/api/plan-forms/blanks', file as File, { set: need.set, form: need.id }, () => undefined).done.then(async (r) => { onSuccess?.(r); const form = need; setNeed(null); void message.success('Blank form added'); await q.refetch(); await start(form); }).catch((e: unknown) => { setProblem(errorText(e)); onError?.(e as Error); }); }}><Button type="primary" icon={<Icon name="upload" />}>Select PDF</Button></Upload>
        </>}
      </Modal>
    </Panel>
  );
}
