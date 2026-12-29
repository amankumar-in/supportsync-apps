// “New assessment” of a member: which one, who fills it in and what it starts from, in one panel. What only some need (how the member gets it, the case, the language, a date, paper) stands
// under More. It starts a form the same ways as forms/StartForm.tsx, which other pages open. Precedents: Phreesia's “send intake” and Jotform's assignments.
import { useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Drawer, Form, Input, InputNumber, Modal, Radio, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../../../lib/api';
import { handOver } from '../../../lib/handed';
import { useMeta } from '../../../lib/meta';
import { useRecord } from '../../../lib/records';
import { DateInput } from '../../../platform/FieldInput';
import { Ways } from '../../../ui/Actions';
import { Choose } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { Fold, Nothing } from '../../../ui/Page';
import { useSize } from '../../../ui/size';
import { useCase } from '../../members/case';
import { useStarted } from '../../planforms/started';
import { cPost, errorText, useClinical, useMemberEpisodes, useRefreshClinical, type FormRow, type ResponseRow, type ResponseView } from '../api';
import { langFor, languageName, type Lang } from '../forms-eval';
import { TraineeWords } from '../supervision/TraineeAccess';
import { mainRows, OWN_FORM, shortDay, twoNames, useAssessmentSource, type Assessed } from './assessment-data';
import { usePackets } from './Assign';
import { useAssignments } from './MemberForms';
import { LinkBox, withQr, type Made } from './ResponseParts';

type Send = 'text' | 'email' | 'portal' | 'link' | 'kiosk' | 'none';
interface Values { together?: boolean; paper?: boolean; send: Send; due?: string; remind?: number; episodeId?: string }
/** Short screenings that most programs ask for: they stand first until the member has a history of their own. */
const USUAL = ['phq9', 'gad7', 'ahc_hrsn', 'phq2'];
const blocked = (f: FormRow) => (f.wording_pending ? 'Its wording is not loaded yet' : f.license_confirm_needed && !f.license_confirmed_at ? 'An administrator confirms its license first' : null);
const DO: Record<Send, string> = { text: 'Send text', email: 'Send email', portal: 'Put on website', link: 'Make the link', kiosk: 'Hand over this device', none: 'Assign' };
interface Card { key: string; name: string; note: string; due?: string; why?: string | null; to?: string; formId?: string; formKey?: string; packet?: string; main?: boolean }

export function NewAssessment({ memberId, called, rows, episodeId, formKey, formId, onClose }: { memberId: string; /** What the member is called. */ called: string; /** What was answered about the member. */ rows: ResponseRow[]; episodeId?: string; /** Chosen already, by its key or its ID. */ formKey?: string; formId?: string; onClose: () => void }) {
  const navigate = useNavigate(); const { can, option } = useMeta(); const { message } = App.useApp(); const refresh = useRefreshClinical(); const client = useQueryClient(); const phone = useSize() === 'phone'; const [form] = Form.useForm<Values>();
  const maySend = can('forms.assign'); const mayAsk = can('form_response.create'); const [who, setWho] = useState<'staff' | 'member'>(mayAsk ? 'staff' : 'member'); const [pressed, setPressed] = useState<string | null>(null); const [from, setFrom] = useState<'before' | 'empty'>('before');
  const [find, setFind] = useState(''); const [all, setAll] = useState(false); const [busy, setBusy] = useState(false); const [made, setMade] = useState<Made | null>(null); const [problem, setProblem] = useState<string | null>(null);
  const forms = useClinical<{ forms: FormRow[] }>(['forms', 'startable'], '/forms?status=published'); const packets = usePackets(can('form_packet.view') && maySend); const episodes = useMemberEpisodes(memberId); const person = useRecord('member', memberId).data;
  const open = (episodes.data ?? []).filter((e) => !e.closed_on); const inCase = (Form.useWatch('episodeId', form) as string | undefined) ?? episodeId ?? (open.length === 1 ? String(open[0]!.id) : undefined); const send = (Form.useWatch('send', form) as Send | undefined) ?? 'link';
  const source = useAssessmentSource(memberId, inCase ?? null, mayAsk && !episodes.isLoading); const planForm = useStarted(memberId, shortDay).forms.find((f) => f.kind === 'assessment' && f.episodeId === source.data?.episodeId); const overview = useCase(memberId).data; const assignments = useAssignments(memberId).data?.assignments ?? [];
  const published = (forms.data?.forms ?? []).filter((f) => f.status === 'published' && f.category !== 'note_template'); const ownForm = published.find((f) => f.key === OWN_FORM);
  const earlier = (key: string) => rows.filter((r) => r.form_key === key && r.status !== 'draft' && !r.practice_mode && !(r as Assessed).put_away_at).sort((a, b) => String(b.administered_on ?? b.created_at ?? '').localeCompare(String(a.administered_on ?? a.created_at ?? '')))[0];
  const due = overview?.asks_assessment && overview.episode?.assessment_state !== 'done' ? overview.episode?.assessment_due : null;

  const main = !source.data ? [] : mainRows(source.data, rows, Boolean((episodes.data ?? []).find((e) => e.id === source.data!.episodeId)?.enrolled_on), planForm).filter((r) => r.to || (ownForm && !blocked(ownForm)));
  // A filled one of ours offers the new one here; reading the old one is the list's part.
  const again = main.some((r) => r.key === 'new');
  const mainCards: Card[] = main.filter((r) => !(again && r.key === 'own')).map((r) => {
    const last = earlier(OWN_FORM); const name = r.key === 'plan' ? r.name : 'Comprehensive'; const note = r.key === 'new' && last ? `Last done ${shortDay(String(last.signed_at ?? last.completed_at ?? last.created_at ?? ''))}` : r.note;
    return { key: r.to ? `main:${r.key}` : `form:${ownForm!.id}`, name, note, due: r.key !== 'plan' && due ? shortDay(due) : undefined, to: r.to, formId: r.to ? undefined : ownForm!.id, formKey: OWN_FORM, main: true };
  });
  const noteOf = (f: FormRow) => {
    const sent = assignments.find((a) => a.status === 'open' && a.items.some((i) => i.name === f.name && i.state !== 'done')); const last = earlier(f.key); const also = (f.languages ?? []).filter((l) => l !== 'en').map(languageName);
    const words = sent ? (sent.sent_how === 'Not sent' ? 'Assigned, not sent' : `Already with ${called}`) : last ? `Last done ${shortDay(String(last.administered_on ?? last.completed_at ?? last.created_at ?? ''))}` : 'Never done';
    return [words, also.length > 0 && `also in ${also.join(', ')}`].filter(Boolean).join(', ');
  };
  const theirs = (f: FormRow) => (f.who_may_fill ?? ['staff', 'member']).includes('member');
  const offered = published.filter((f) => (f.key !== OWN_FORM || !mayAsk || source.isError) && (who === 'staff' || theirs(f)));
  const card = (f: FormRow): Card => ({ key: `form:${f.id}`, name: twoNames(f.name)[0], note: blocked(f) ?? noteOf(f), why: blocked(f), formId: f.id, formKey: f.key });
  const words = find.trim().toLowerCase().split(/\s+/).filter(Boolean); const match = (text: string) => words.every((w) => text.toLowerCase().includes(w));
  const had = [...new Set(rows.map((r) => r.form_key))]; const usual = [...new Set([...had, ...USUAL])].map((k) => offered.find((f) => f.key === k && !blocked(f))).filter((f) => f !== undefined).slice(0, 4);
  // What the next step or a repeat asked for stands among the first, chosen.
  const named = published.find((f) => f.id === formId || f.key === formKey); if (named && named.key !== OWN_FORM && !usual.includes(named)) usual.unshift(named);
  const bundles: Card[] = who !== 'member' ? [] : (packets.data?.packets ?? []).filter((p) => p.status === 'active' && (!p.program_id || !episodes.data || episodes.data.some((e) => e.program_id === p.program_id))).map((p) => ({ key: `packet:${p.id}`, name: p.name, note: p.names.join(', ') || String(p.description ?? ''), packet: p.id }));
  const cards: Card[] = words.length ? [...mainCards.filter((c) => match(`${c.name} comprehensive assessment`)), ...offered.filter((f) => match(`${f.name} ${option('form_category', f.category)?.label ?? ''} ${f.description ?? ''}`)).map(card), ...bundles.filter((c) => match(c.name))]
    : [...mainCards, ...(all ? offered : usual).map(card), ...(all ? bundles : [])];
  const first = named ? (named.key === OWN_FORM ? mainCards[0]?.key : `form:${named.id}`) : mainCards.find((c) => c.to && main.some((r) => `main:${r.key}` === c.key && r.verb === 'Continue'))?.key;
  const picked = cards.find((c) => c.key === (pressed ?? first) && !c.why); const opens = who === 'staff' && picked?.to ? picked : undefined; const unfit = who === 'member' && Boolean(picked?.main);
  const chosen = published.find((f) => f.id === picked?.formId); const before = who === 'staff' && !opens && chosen ? earlier(chosen.key) : undefined;
  const languages = (chosen?.languages ?? []) as Lang[]; const [lang, setLang] = useState<Lang | null>(null); const own = langFor(person?.written_language); const language: Lang = lang && languages.includes(lang) ? lang : who === 'member' && languages.includes(own) ? own : 'en';
  const caseChoice = (episodes.data?.length ?? 0) > 0 && open.length !== 1;

  const go = async () => {
    if (opens) { onClose(); navigate(opens.to!); return; }
    if (!picked || unfit) { setProblem(unfit ? 'Staff ask this one. Choose who fills it in.' : 'Choose an assessment.'); return; }
    const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); setProblem(null);
    try {
      if (who === 'staff') {
        const reuse = before && from === 'before' && !v.paper;
        const view = reuse ? await cPost<ResponseView>(`/responses/${before.id}/reassess`) : await cPost<ResponseView>('/responses', { formId: chosen!.id, memberId, episodeId: inCase, language: languages.length > 1 ? language : undefined, fillSource: v.together === false ? 'staff' : 'staff_assisted', ...(v.paper ? { answerSource: 'paper' } : {}) });
        refresh(); onClose(); navigate(`/forms/responses/${view.response.id}${v.paper ? '/print' : ''}`); return;
      }
      const how = v.send ?? 'link';
      const r = await api<{ link: { path: string; code: string | null } | null; problems: string[] }>('/api/actions/assign_forms', { json: { member_id: memberId, [picked.packet ? 'packet_id' : 'form_id']: picked.packet ?? picked.formId, episode_id: inCase ?? null, due_date: v.due ?? null, reminder_days: v.remind ?? null, send: how, ...(languages.length > 1 ? { language } : {}) } });
      refresh(); void client.invalidateQueries({ queryKey: ['clinical', 'assignments'] }); for (const p of r.problems) void message.warning(p, 8);
      if (how === 'kiosk' && r.link) { handOver(`${r.link.path}?kiosk=1`); return; }
      if (how === 'link' && r.link?.path) { setMade(await withQr(r.link.path, r.link.code)); return; }
      if (!r.problems.length || how === 'none' || how === 'portal') void message.success(r.link?.code ? `Sent to ${called}. Code: ${r.link.code}` : how === 'none' ? 'Assessment assigned' : `Sent to ${called}`, r.link?.code ? 15 : 3); onClose();
    } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); }
  };

  if (made) return <Modal open title={`The link for ${called}`} width={640} onCancel={onClose} footer={<Button type="primary" onClick={onClose}>Done</Button>}><LinkBox made={made} /></Modal>;
  return (
    <Drawer open rootClassName="sec-panel" title="New assessment" placement={phone ? 'bottom' : 'right'} size={phone ? '86%' : 500} onClose={onClose}
      footer={<div className="sec-foot"><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} disabled={!picked} onClick={() => void go()}>{opens ? (main.find((r) => `main:${r.key}` === opens.key)?.verb ?? 'Open') : who === 'member' ? DO[send] : 'Start'}</Button></div>}>
      <Form form={form} layout="vertical" requiredMark={false} initialValues={{ send: 'link', together: true, episodeId }} className="as-new">
        <TraineeWords />
        <p className="sec-said" id="as-which">Assessment</p>
        {(all || words.length > 0) && <Input prefix={<Icon name="search" size={16} />} allowClear autoFocus placeholder="Search, such as housing" aria-label="Search assessments" value={find} onChange={(e) => setFind(e.target.value)} />}
        {forms.isLoading ? <Skeleton active title={false} paragraph={{ rows: 4 }} /> : forms.error ? <Nothing title="The assessments could not be loaded" action={<Button onClick={() => void forms.refetch()}>Try again</Button>} />
          : <Radio.Group className="as-picks" aria-labelledby="as-which" value={picked?.key ?? null} onChange={(e) => { setPressed(e.target.value as string); setProblem(null); }}>{cards.map((c) => <label key={c.key} className={picked?.key === c.key ? 'as-pick is-on' : 'as-pick'}><Radio value={c.key} disabled={Boolean(c.why)} /><span><b>{c.name}</b><small>{c.note}</small></span>{c.due && <em>Due {c.due}</em>}</label>)}</Radio.Group>}
        {!cards.length && !forms.isLoading && <p className="l-quiet">No assessment has these words.</p>}
        {!all && !words.length && offered.length > usual.length && <Ways items={[{ key: 'all', label: 'All assessments', run: () => setAll(true) }]} />}
        {mayAsk && maySend && <><p className="sec-said">Who fills it in</p><Radio.Group className="sec-pick as-two" optionType="button" value={who} onChange={(e) => setWho(e.target.value as 'staff' | 'member')} options={[{ value: 'staff', label: `You, with ${called}` }, { value: 'member', label: `${called}, by link` }]} /></>}
        {before && <><p className="sec-said">Start from</p><Radio.Group className="sec-pick as-two" optionType="button" value={from} onChange={(e) => setFrom(e.target.value as 'before' | 'empty')} options={[{ value: 'before', label: `The answers of ${shortDay(String(before.administered_on ?? before.created_at ?? ''))}` }, { value: 'empty', label: 'Empty' }]} /></>}
        {!opens && <Fold title="More" summary={who === 'member' ? 'How it goes out, due date' : 'Paper, language, case'}>
          {who === 'member' ? <Form.Item name="send" label={`How ${called} gets it`}><Choose label="Delivery method" options={[{ value: 'link', label: 'Copy a link', note: 'To send it yourself, with a code to scan' }, { value: 'portal', label: 'Member website', note: 'It waits there, and a neutral notice goes out' }, { value: 'text', label: 'Text a link' }, { value: 'email', label: 'Email a link' }, { value: 'kiosk', label: 'On this device', note: 'You hand it over, and staff pages are locked' }, { value: 'none', label: 'Only assign it', note: 'Nothing is sent. Staff ask the questions later' }]} /></Form.Item>
            : <><Form.Item name="together" valuePropName="checked"><Checkbox>We fill it in together</Checkbox></Form.Item>{can('feature.print') && <Form.Item name="paper" valuePropName="checked"><Checkbox>On paper: print it first and enter the answers later</Checkbox></Form.Item>}</>}
          {caseChoice && <Form.Item name="episodeId" label="Case"><Select allowClear placeholder="No case" options={(episodes.data ?? []).map((e) => ({ value: String(e.id), label: [String(e._name ?? e.number ?? 'Case'), option('episode_stage', String(e.stage ?? ''))?.label].filter(Boolean).join(', ') }))} /></Form.Item>}
          {languages.length > 1 && <Form.Item label="Language"><Select aria-label="Language" value={language} onChange={setLang} options={languages.map((l) => ({ value: l, label: languageName(l) }))} /></Form.Item>}
          {who === 'member' && <><Form.Item name="due" label="Due date"><DateInput what="Due date" /></Form.Item><Form.Item name="remind" label="Remind after (days)" extra="Empty: no reminder"><InputNumber min={1} max={60} precision={0} /></Form.Item></>}
        </Fold>}
        {(problem || unfit) && <p className="as-problem" role="alert">{problem ?? 'Staff ask this one. Choose who fills it in.'}</p>}
      </Form>
    </Drawer>
  );
}
