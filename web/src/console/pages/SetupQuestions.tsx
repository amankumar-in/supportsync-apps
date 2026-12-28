// The questions of the guided setup in four short steps, and the plan as the fifth. Every answer is saved on the server a moment after it is given, so nothing is lost when the page closes.
import { App, Button, Checkbox, Form, Input, InputNumber, Select, Space } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { Choose, searchBox } from '../../ui/Choose';
import { MoreActions, Page, Panel, Section, Stages } from '../../ui/Page';
import { capi, errorText } from '../api';
import { PageHead, Problem } from '../bits';
import { DayInput } from '../DayInput';
import { useSave } from '../useSave';
import { SetupPlanStep } from './SetupPlan';
import type { Answers, Draft, Questions } from './SetupReceipt';

const STEPS = ['Agency', 'Services', 'People and records', 'Dates and agreement', 'Plan'];
const need = (what: string) => [{ required: true, message: `${what} is required.` }];
const MAIL = { type: 'email' as const, message: 'Enter a valid email address.' };

export function SetupQuestions({ draft, questions, today, onMade, onReload }: { draft: Draft; questions: Questions; today: string; onMade: (d: Draft) => void; onReload: () => void }) {
  const client = useQueryClient(); const navigate = useNavigate(); const { modal } = App.useApp(); const { save, busy, problem } = useSave(); const [form] = Form.useForm<Answers>();
  const [answers, setAnswers] = useState<Answers>(draft.answers); const [step, setStep] = useState(draft.step); const [leftOut, setLeftOut] = useState(draft.leftOut); const [state, setState] = useState<'saved' | 'saving' | null>(null); const [wrong, setWrong] = useState<string | null>(null); const [version, setVersion] = useState(draft.version); const [open, setOpen] = useState(draft.open);
  const now = useRef({ step: draft.step, answers: draft.answers, leftOut: draft.leftOut }); const sent = useRef({ version: draft.version, text: JSON.stringify({ step: draft.step, answers: draft.answers, leftOut: draft.leftOut }) }); const line = useRef<Promise<boolean>>(Promise.resolve(true)); const timer = useRef<number | undefined>(undefined);

  // One save after the other: each needs the version that the one before it made.
  const keep = useCallback((leaving = false): Promise<boolean> => {
    window.clearTimeout(timer.current); line.current = line.current.then(async () => {
      const text = JSON.stringify(now.current); if (text === sent.current.text) return true; setState('saving');
      try { const d = await capi<Draft>(`/api/console/guided-setup/${draft.id}`, { method: 'PUT', json: { version: sent.current.version, ...now.current }, keepalive: leaving }); sent.current = { version: d.version, text }; setVersion(d.version); setOpen(d.open); setWrong(null); setState('saved'); return true; } catch (e) { setWrong(errorText(e)); setState(null); return false; }
    }); return line.current;
  }, [draft.id]);
  const change = (x: Partial<typeof now.current>) => { now.current = { ...now.current, ...x }; window.clearTimeout(timer.current); timer.current = window.setTimeout(() => void keep(), 700); };
  useEffect(() => { const away = () => { if (document.visibilityState === 'hidden') void keep(true); }; document.addEventListener('visibilitychange', away); return () => { document.removeEventListener('visibilitychange', away); void keep(true).then(() => client.invalidateQueries({ queryKey: ['console', 'guided-setup'], exact: true })); }; }, [keep, client]);

  const go = async (to: number) => { change({ step: to }); if (await keep()) { setStep(to); window.scrollTo({ top: 0 }); } };
  const next = async () => { try { await form.validateFields(); } catch { return; } await go(step + 1); };
  const drop = () => void modal.confirm({ title: 'Delete this draft?', content: 'The answers cannot be restored.', okText: 'Delete draft', okButtonProps: { danger: true }, onOk: async () => { if (await save(`/api/console/guided-setup/${draft.id}`, 'DELETE', undefined, 'Draft deleted')) { sent.current.text = JSON.stringify(now.current); void navigate('/console/agencies/setup'); } } });
  const setup = async () => { if (!(await keep())) return; const d = await save<Draft>(`/api/console/guided-setup/${draft.id}/run`, 'POST', { version: sent.current.version }, ''); if (d) onMade(d); };

  const real = answers.real === 'real'; const demo = answers.real === 'demo'; const known = [...new Set(answers.counties.flatMap((c) => questions.plansByCounty[c] ?? []))].filter((p) => !answers.plans.includes(p));
  const addKnown = () => { const plans = [...answers.plans, ...known]; form.setFieldValue('plans', plans); const all = { ...answers, plans }; setAnswers(all); change({ answers: all }); };
  return (
    <Page cards sheet>
      <PageHead title={answers.name || 'New agency'} back={{ to: '/console/agencies/setup', label: 'Agency setup' }} actions={<MoreActions items={[{ key: 'drop', label: 'Delete draft', danger: true, onClick: drop }]} />} />
      <Stages label="Steps of the setup" at={step} items={STEPS.map((label, i) => ({ key: label, label, onPick: () => void go(i) }))} />
      <Problem error={problem ?? wrong} />{wrong && <Button className="ss-gap-bottom" onClick={onReload}>Load the draft again</Button>}
      {step === 4 ? <SetupPlanStep id={draft.id} version={version} open={open} real={real} leftOut={leftOut} busy={busy} onLeave={(keys) => { setLeftOut(keys); change({ leftOut: keys }); void keep(); }} onStep={(n) => void go(n)} onSetup={() => void setup()} /> : (
        <Panel className="pc-asks"><Form form={form} layout="vertical" initialValues={answers} className="pc-form" scrollToFirstError onFinish={() => void next()} onValuesChange={(v: Partial<Answers>) => { const all = { ...answers, ...v }; setAnswers(all); change({ answers: all }); }}>
          {step === 0 && <Section title="Agency">
            <Form.Item name="name" label="Agency name" rules={[{ required: true, whitespace: true, min: 2, message: 'Agency name is required.' }]}><Input maxLength={120} /></Form.Item>
            <Form.Item name="real" label="Type" rules={need('Type')}><Choose options={[{ value: 'real', label: 'Real agency' }, { value: 'demo', label: 'Demo' }]} /></Form.Item>
            <Form.Item name="kinds" label="Kind of agency" rules={need('Kind of agency')}><Checkbox.Group options={questions.kinds} className="pc-setup-kinds" /></Form.Item>
            <Form.Item name="counties" label="Counties" rules={need('Counties')}><Select mode="multiple" showSearch={searchBox(questions.counties.length)} options={questions.counties} /></Form.Item>
          </Section>}
          {step === 1 && <Section title="Services">
            <Form.Item name="programs" label="Programs" rules={need('Programs')}><Select mode="multiple" showSearch={searchBox(questions.programs.length)} options={questions.programs} /></Form.Item>
            <Form.Item name="plans" label="Health plans" extra={known.length > 0 ? <Button type="link" size="small" onClick={addKnown}>Add plans of these counties: {known.map((p) => questions.plans.find((x) => x.value === p)?.label ?? p).join(', ')}</Button> : undefined}><Select mode="multiple" showSearch={searchBox(questions.plans.length)} options={questions.plans} /></Form.Item>
            <Form.Item name="billing" label="Who bills" rules={need('Who bills')}><Choose options={questions.billing} /></Form.Item>
          </Section>}
          {step === 2 && <>
            <Section title="People and records">
              <Form.Item name="staff" label="Staff" rules={need('Staff')}><Choose options={questions.staff.map((s) => ({ value: s, label: s }))} /></Form.Item>
              <Form.Item name="members" label="Members, about"><InputNumber min={0} max={1_000_000} precision={0} className="pc-short" /></Form.Item>
              <Form.Item name="records" label="Records today" rules={need('Records today')}><Choose options={questions.records} /></Form.Item>
              {answers.records === 'system' && <Form.Item name="system" label="Name of the system"><Input maxLength={200} /></Form.Item>}
            </Section>
            <Section title="First administrator">
              <Form.Item name="adminName" label="Name" rules={real || answers.adminEmail ? need('Name') : []}><Input maxLength={120} /></Form.Item>
              <Form.Item name="adminEmail" label="Email" rules={[...(real || answers.adminName ? need('Email') : []), MAIL]}><Input maxLength={200} inputMode="email" /></Form.Item>
            </Section>
          </>}
          {step === 3 && <Section title="Dates and agreement">
            {!answers.real && <p>Select the type of the agency in the first step.</p>}
            {real && <><Form.Item name="startOn" label="Start date" className="pc-short" rules={[...need('Start date'), { validator: (_, v: string | null) => (v && v <= today ? Promise.reject(new Error('The start date must be in the future.')) : Promise.resolve()) }]}><DayInput /></Form.Item>
              <Form.Item name="orderReference" label="Signed order reference" rules={need('Signed order reference')}><Input maxLength={200} /></Form.Item><Form.Item name="baaReference" label="Business associate agreement reference"><Input maxLength={200} /></Form.Item></>}
            {demo && <><Form.Item name="endsOn" label="Demo ends" className="pc-short" rules={[...need('Demo ends'), { validator: (_, v: string | null) => (v && v <= today ? Promise.reject(new Error('The end date must be in the future.')) : Promise.resolve()) }]}><DayInput /></Form.Item><Form.Item name="examples" valuePropName="checked"><Checkbox>Add fictional members, referrals and appointments</Checkbox></Form.Item></>}
          </Section>}
          <Space className="ss-gap-top" wrap>{step > 0 && <Button onClick={() => void go(step - 1)}>Back</Button>}<Button type="primary" htmlType="submit">{step === 3 ? 'Show plan' : 'Next'}</Button><span role="status">{state === 'saving' ? 'Saving' : state === 'saved' ? 'Saved' : ''}</span></Space>
        </Form></Panel>
      )}
    </Page>
  );
}
