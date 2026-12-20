// Live preview of the working copy at phone, tablet and desktop widths, and test mode: fill it in and watch
// what shows, the scores, the alerts and the tasks that would be created.
import { DesktopOutlined, MobileOutlined, ReloadOutlined, TabletOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, InputNumber, Progress, Segmented, Select, Steps, Switch, Tag, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { LookupInput } from '../../../platform/FieldInput';
import { cPost, errorText, useToday } from '../api';
import { FormRenderer, ScoreDisplay, focusFormField, useFormEvaluation } from '../FormRenderer';
import { tr, type Answers, type FormDefinition, type FormEvaluation, type Lang } from '../forms-eval';
import { SeverityTag } from '../shared';
import { hasSpanish, text } from './defs';

type Width = 'phone' | 'tablet' | 'desktop';

export function PreviewPanel({ def, formId, canUseServer }: { def: FormDefinition; formId: string; canUseServer: boolean }) {
  const { message } = App.useApp();
  const today = useToday();
  const [width, setWidth] = useState<Width>('desktop');
  const [lang, setLang] = useState<Lang>('en');
  const [answers, setAnswers] = useState<Answers>({});
  const [showErrors, setShowErrors] = useState(false);
  const [paged, setPaged] = useState(true);
  const [pageIndex, setPageIndex] = useState(0);
  const [age, setAge] = useState<number | null>(40);
  const [sex, setSex] = useState<string | undefined>();
  const [memberId, setMemberId] = useState<string | null>(null);
  const [server, setServer] = useState<FormEvaluation | null>(null);
  const [checking, setChecking] = useState(false);
  const ctx = useMemo(() => ({ member: { age, sex_at_birth: sex }, staff: {}, agency: {}, episode: {}, today }), [age, sex, today]);
  const local = useFormEvaluation(def, answers, { ctx, today, lang });
  const evaluation = server ?? local;
  const reachable = def.pages.filter((p) => evaluation?.pages.find((x) => x.key === p.key)?.reachable !== false);
  const page = reachable[Math.min(pageIndex, Math.max(0, reachable.length - 1))];
  const change = (next: Answers) => { setAnswers(next); setServer(null); };
  const reset = () => { setAnswers({}); setShowErrors(false); setPageIndex(0); setServer(null); };
  const askServer = async () => {
    setChecking(true);
    try { setServer((await cPost<{ evaluation: FormEvaluation }>(`/forms/${formId}/preview`, { answers, useDraft: true, lang, ...(memberId ? { memberId } : {}) })).evaluation); message.success('Checked against the saved working copy.'); }
    catch (e) { message.error(errorText(e)); }
    finally { setChecking(false); }
  };
  const errors = evaluation?.errors ?? [];
  const fieldCount = def.pages.reduce((n, p) => n + p.sections.reduce((m, s) => m + s.fields.length, 0), 0);

  return (
    <div className="clb-preview">
      <div className="clb-preview-main">
        <div className="cl-toolbar">
          <Segmented aria-label="Screen size" value={width} onChange={(v) => setWidth(v as Width)} options={[{ value: 'phone', icon: <MobileOutlined />, label: 'Phone' }, { value: 'tablet', icon: <TabletOutlined />, label: 'Tablet' }, { value: 'desktop', icon: <DesktopOutlined />, label: 'Desktop' }]} />
          {hasSpanish(def) && <Segmented aria-label="Language" value={lang} onChange={(v) => { setLang(v as Lang); setServer(null); }} options={[{ value: 'en', label: 'English' }, { value: 'es', label: 'Español' }]} />}
          <label className="clb-switch"><Switch size="small" checked={paged} onChange={setPaged} /> One page at a time</label>
          <Button icon={<ReloadOutlined />} onClick={reset}>Start over</Button>
        </div>
        <div className={`clb-device clb-device-${width}`}>
          <div className="clb-device-screen">
            {fieldCount === 0 ? <Typography.Text type="secondary">Add a question to see the form here.</Typography.Text> : (
              <>
                <Typography.Title level={4} className="clb-device-title">{tr(def.title, lang)}</Typography.Title>
                {def.instructions && <Typography.Paragraph type="secondary">{tr(def.instructions, lang)}</Typography.Paragraph>}
                {paged && reachable.length > 1 && <Progress percent={Math.round(((Math.min(pageIndex, reachable.length - 1) + 1) / reachable.length) * 100)} showInfo={false} size="small" aria-label="Progress through the pages" />}
                {evaluation?.stop
                  ? <Alert type="error" showIcon title="The form stopped here" description={evaluation.stop.message} />
                  : <FormRenderer def={def} answers={answers} onChange={change} evaluation={evaluation} lang={lang} showErrors={showErrors} pageKey={paged ? page?.key : undefined} touch={width !== 'desktop'} idPrefix="clbprev" staffNotes />}
                {paged && reachable.length > 1 && !evaluation?.stop && (
                  <div className="clb-device-nav">
                    <Button disabled={pageIndex === 0} onClick={() => setPageIndex((i) => Math.max(0, i - 1))}>Back</Button>
                    <span className="cl-muted">Page {Math.min(pageIndex, reachable.length - 1) + 1} of {reachable.length}</span>
                    <Button type="primary" disabled={pageIndex >= reachable.length - 1} onClick={() => setPageIndex((i) => i + 1)}>Next</Button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
      <aside className="clb-preview-side" aria-label="Test results">
        <Card size="small" className="cl-card" title="Test results" extra={<Tag color={evaluation?.complete ? 'green' : 'default'} variant="outlined">{evaluation?.complete ? 'Ready to finish' : 'Not finished'}</Tag>}>
          <div className="cl-stack-sm">
            <div><Typography.Text type="secondary">Answered</Typography.Text><Progress percent={evaluation?.progress.percent ?? 0} size="small" format={() => `${evaluation?.progress.answered ?? 0} of ${evaluation?.progress.total ?? 0}`} /></div>
            {Object.keys(evaluation?.scores ?? {}).length > 0 && (
              <div className="cl-stack-sm">
                <Typography.Text strong>Scores</Typography.Text>
                {Object.values(evaluation!.scores).map((score) => <div key={score.key}><Typography.Text type="secondary" className="cl-small">{score.label || score.key}</Typography.Text><ScoreDisplay evaluation={evaluation} scoreKey={score.key} lang={lang} /></div>)}
              </div>
            )}
            {evaluation?.stop && <Alert type="error" showIcon title={`Stopped early (${evaluation.stop.outcome})`} description={evaluation.stop.task ? `A task would be created: ${text(evaluation.stop.task.subject)}` : 'No score is given.'} />}
            <div className="cl-stack-sm">
              <Typography.Text strong>Alerts raised</Typography.Text>
              {(evaluation?.alerts ?? []).length === 0 && <Typography.Text type="secondary">None with these answers.</Typography.Text>}
              {(evaluation?.alerts ?? []).map((alert) => (
                <div key={alert.key} className={`clb-test-alert cl-sev-${alert.severity}`}>
                  <SeverityTag severity={alert.severity} /> {alert.message || <em>No wording yet</em>}
                  {alert.task && <div className="cl-small cl-muted">Task: {text(alert.task.subject)} ({alert.task.priority ?? 'normal'} priority)</div>}
                  {alert.notifySupervisor && <div className="cl-small cl-muted">The supervisor is told.</div>}
                  {alert.flag && <div className="cl-small cl-muted">Chart flag: {alert.flag}</div>}
                </div>
              ))}
            </div>
            <div className="cl-stack-sm">
              <div className="cl-row-between"><Typography.Text strong>Still needed ({errors.length})</Typography.Text><Button size="small" onClick={() => setShowErrors(true)}>Show on the form</Button></div>
              {errors.length === 0 ? <Typography.Text type="secondary">Nothing is missing.</Typography.Text> : (
                <ul className="clb-test-errors">
                  {errors.slice(0, 12).map((e, i) => <li key={`${e.field}-${i}`}><Button type="link" className="clb-link" onClick={() => { const p = reachable.findIndex((pg) => pg.sections.some((s) => s.fields.some((f) => f.key === e.field))); if (p >= 0) setPageIndex(p); setShowErrors(true); window.setTimeout(() => focusFormField('clbprev', e.field), 80); }}>{e.message}</Button></li>)}
                  {errors.length > 12 && <li className="cl-muted">and {errors.length - 12} more</li>}
                </ul>
              )}
              {(evaluation?.warnings ?? []).map((w, i) => <Alert key={i} type="warning" showIcon title={w.message} />)}
            </div>
          </div>
        </Card>
        <Card size="small" className="cl-card" title="Test with facts about a member">
          <div className="cl-stack-sm">
            <Typography.Text type="secondary" className="cl-small">Rules can depend on the member’s age or sex. Set them here to try each path.</Typography.Text>
            <div className="clb-grid2">
              <label className="clb-row"><span className="clb-row-label">Age</span><InputNumber className="clb-points" min={0} max={120} value={age} onChange={(v) => { setAge(v); setServer(null); }} /></label>
              <label className="clb-row"><span className="clb-row-label">Sex at birth</span><Select allowClear placeholder="Not recorded" value={sex} onChange={(v) => { setSex(v); setServer(null); }} options={[{ value: 'female', label: 'Female' }, { value: 'male', label: 'Male' }]} /></label>
            </div>
            {canUseServer && (
              <>
                <Typography.Text type="secondary" className="cl-small">Or check on the server with a real member’s facts. This uses the last saved working copy and saves nothing.</Typography.Text>
                <LookupInput object="member" value={memberId ?? undefined} onChange={(v) => { setMemberId(v); setServer(null); }} placeholder="Member (optional)" />
                <Button loading={checking} onClick={() => void askServer()}>Check on the server</Button>
                {server && <Tag color="blue" variant="outlined">Showing the server’s result</Tag>}
              </>
            )}
          </div>
        </Card>
        {reachable.length > 1 && (
          <Card size="small" className="cl-card" title="Pages reached">
            <Steps orientation="vertical" size="small" current={Math.min(pageIndex, reachable.length - 1)} onChange={setPageIndex} items={def.pages.map((p, i) => { const state = evaluation?.pages.find((x) => x.key === p.key); return { title: text(p.title) || `Page ${i + 1}`, content: state?.reachable === false ? 'Skipped with these answers' : undefined, disabled: state?.reachable === false }; }).filter((s) => !s.disabled)} />
          </Card>
        )}
      </aside>
    </div>
  );
}
