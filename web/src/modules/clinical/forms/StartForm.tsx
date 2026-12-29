// Starting a form for a member, in one window: who answers, which form, and only then what that choice needs (how the member gets it, a due date, the language, the case). It took the place
// of "Start form" and "Assign forms", which asked the same person to know the difference first. Precedents: Phreesia's "send intake", Jotform's assignments and, looked at on Mobbin on
// 2026-12-28, Typeform's and Dropbox Sign's first question ("Who needs to sign?" as large answers).
import { useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Form, Input, InputNumber, Modal, Select, Skeleton } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../../../lib/api';
import { handOver } from '../../../lib/handed';
import { useMeta } from '../../../lib/meta';
import { useRecord } from '../../../lib/records';
import { DateInput } from '../../../platform/FieldInput';
import { Picks } from '../../../ui/Cards';
import { Choose } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { Fold, Nothing } from '../../../ui/Page';
import { RecordSelect } from '../../calendar/shared';
import { useStarted } from '../../planforms/started';
import { cPost, errorText, useClinical, useMemberEpisodes, useOnlyCase, useRefreshClinical, type FormRow, type ResponseRow, type ResponseView } from '../api';
import { langFor, languageName, type Lang } from '../forms-eval';
import { TraineeWords } from '../supervision/TraineeAccess';
import { mainRows, OWN_FORM, shortDay, twoNames, useAnswered, useAssessmentSource, type MainRow } from './assessment-data';
import { usePackets, type Packet } from './Assign';
import { LinkBox, withQr, type Made } from './ResponseParts';
import '../../../styles/member-assessments.css';

export type Who = 'staff' | 'member';
interface Props { open: boolean; onClose: () => void; memberId?: string; memberName?: string | null; /** Chosen already, by its ID or by its key. */ formId?: string; formKey?: string; episodeId?: string; /** Who answers, when the button that opened this already said so. */ who?: Who; /** Forms this member had before, newest first: they are suggested. */ had?: string[] }
type Send = 'text' | 'email' | 'portal' | 'link' | 'kiosk' | 'none';
interface Values { memberId?: string; episodeId?: string; together?: boolean; paper?: boolean; send: Send; due?: string; remind?: number }

/** Short screenings that most programs ask for: they stand first until the member has a history of their own. */
const USUAL = ['phq9', 'gad7', 'ahc_hrsn', 'phq2'];
const blocked = (f: FormRow) => (f.wording_pending ? 'Its wording is not loaded yet' : f.license_confirm_needed && !f.license_confirmed_at ? 'An administrator confirms its license first' : null);
const DO: Record<Send, string> = { text: 'Send text', email: 'Send email', portal: 'Put on the member website', link: 'Make the link', kiosk: 'Hand over this device', none: 'Assign form' };

export function StartFormModal(props: Props) { return props.open ? <Window {...props} /> : null; }

function Window({ onClose, memberId, memberName, formId, formKey, episodeId, who: asked, had = [] }: Props) {
  const navigate = useNavigate(); const { can, option } = useMeta(); const { message } = App.useApp(); const refresh = useRefreshClinical(); const client = useQueryClient(); const [form] = Form.useForm<Values>();
  const maySend = can('forms.assign'); const mayAsk = can('form_response.create'); const [who, setWho] = useState<Who>(asked && (asked === 'member' ? maySend : mayAsk) ? asked : mayAsk ? 'staff' : 'member');
  const [pressed, setPicked] = useState<string | null>(formId ? `form:${formId}` : null); const [q, setQ] = useState(''); const [busy, setBusy] = useState(false); const [tried, setTried] = useState(false); const [made, setMade] = useState<Made | null>(null); const [problem, setProblem] = useState<string | null>(null);
  const forms = useClinical<{ forms: FormRow[] }>(['forms', 'startable'], '/forms?status=published'); const packets = usePackets(can('form_packet.view') && maySend);
  const chosenMember = Form.useWatch('memberId', form) ?? memberId; const send = Form.useWatch('send', form) ?? 'portal'; const episodes = useMemberEpisodes(chosenMember); useOnlyCase(episodes.data, form as unknown as Parameters<typeof useOnlyCase>[1]); const person = useRecord('member', chosenMember).data; const called = String(person?.preferred_name || person?.first_name || '') || 'the member';
  const all = useMemo(() => (forms.data?.forms ?? []).filter((f) => f.status === 'published' && f.category !== 'note_template'), [forms.data]);
  // The comprehensive assessment stands first, by the rules of the band on the member's page: what was started is opened, never started twice. Staff ask it.
  const inCase = Form.useWatch('episodeId', form) as string | undefined ?? episodeId ?? null; const several = (episodes.data?.length ?? 0) > 1; const source = useAssessmentSource(chosenMember, several ? inCase : null, mayAsk && Boolean(episodes.data)); const answered = useAnswered(chosenMember, several ? inCase : null, mayAsk && can('form_response.view') && Boolean(episodes.data)); const ownForm = all.find((f) => f.key === OWN_FORM);
  const planForm = useStarted(chosenMember, shortDay).forms.find((f) => f.kind === 'assessment' && f.episodeId === source.data?.episodeId);
  const main = !chosenMember || !source.data || answered.isLoading ? [] : mainRows(source.data, (answered.data?.records ?? []) as unknown as ResponseRow[], Boolean((episodes.data ?? []).find((e) => e.id === source.data!.episodeId)?.enrolled_on), planForm).filter((r) => r.to || (ownForm && !blocked(ownForm))); const keyOf = (r: MainRow) => (r.to ? `main:${r.key}` : `${r.key === 'new' ? 'new' : 'form'}:${ownForm!.id}`); const held = main.find((r) => r.to && r.key === 'own'); const unfinished = who === 'staff' && !formId && !formKey ? main.find((r) => r.verb === 'Continue') : undefined; const picked = held && ownForm && pressed === `form:${ownForm.id}` ? keyOf(held) : pressed ?? (unfinished ? keyOf(unfinished) : null); const opens = who === 'staff' ? main.find((r) => r.to && picked === keyOf(r)) : undefined;
  const byKey = formKey ? all.find((f) => f.key === formKey)?.id : undefined; useEffect(() => { if (byKey) setPicked((was) => was ?? `form:${byKey}`); }, [byKey]);
  // A packet kept for one program is offered to the members of that program.
  const bundles = (packets.data?.packets ?? []).filter((p) => p.status === 'active' && (!p.program_id || !chosenMember || !episodes.data || episodes.data.some((e) => e.program_id === p.program_id)));
  const theirs = (f: FormRow) => (f.who_may_fill ?? ['staff', 'member']).includes('member'); const offered = all.filter((f) => (f.key !== OWN_FORM || !chosenMember || !mayAsk || source.isError) && (who === 'staff' || theirs(f) || send === 'none'));
  const chosen = all.find((f) => picked === `form:${f.id}` || picked === `new:${f.id}`); const packet = bundles.find((p) => picked === `packet:${p.id}`); const fits = Boolean(opens || (packet ? who === 'member' : chosen && (offered.includes(chosen) || (who === 'staff' && main.some((r) => picked === keyOf(r)))) && !blocked(chosen)));
  const find = q.trim().toLowerCase(); const match = (words: string) => find.split(/\s+/).every((w) => words.toLowerCase().includes(w));
  const first = [...new Set([...had, ...USUAL])].map((k) => offered.find((f) => f.key === k && !blocked(f))).filter((f) => f !== undefined).slice(0, 4); const others = offered.filter((f) => !first.includes(f));
  const groups: Array<{ title: string; packets?: Packet[]; forms: FormRow[] }> = find ? [{ title: 'Found', packets: who === 'member' ? bundles.filter((p) => match(p.name)) : [], forms: offered.filter((f) => match(`${f.name} ${option('form_category', f.category)?.label ?? ''} ${f.description ?? ''}`)) }]
    : [{ title: 'Suggested', forms: first }, ...(who === 'member' && bundles.length ? [{ title: 'Packets', packets: bundles, forms: [] }] : []), { title: 'All forms', forms: others }];
  const languages = (chosen?.languages ?? []) as Lang[]; const [lang, setLang] = useState<Lang | null>(null); const theirLang = langFor(person?.written_language); const language: Lang = lang && languages.includes(lang) ? lang : who === 'member' && languages.includes(theirLang) ? theirLang : 'en'; const open = (episodes.data ?? []).filter((e) => !e.closed_on); const caseChoice = (episodes.data?.length ?? 0) > 0 && open.length !== 1;

  const go = async () => {
    if (opens) { onClose(); navigate(opens.to!); return; }
    const v = await form.validateFields().catch(() => null); setTried(true); if (!v || !fits) return; setBusy(true); setProblem(null); const member = v.memberId ?? memberId!; const episode = v.episodeId ?? form.getFieldValue('episodeId') as string | undefined ?? episodeId;
    try {
      if (who === 'staff') {
        const view = await cPost<ResponseView>('/responses', { formId: chosen!.id, memberId: member, episodeId: episode, language: languages.length > 1 ? language : undefined, fillSource: v.together ? 'staff_assisted' : 'staff', ...(v.paper ? { answerSource: 'paper' } : {}) });
        refresh(); onClose(); navigate(`/forms/responses/${view.response.id}${v.paper ? '/print' : ''}`); return;
      }
      const r = await api<{ link: { path: string; code: string | null } | null; problems: string[] }>('/api/actions/assign_forms', { json: { member_id: member, [packet ? 'packet_id' : 'form_id']: (packet ?? chosen)!.id, episode_id: episode ?? null, due_date: v.due ?? null, reminder_days: v.remind ?? null, send: v.send, ...(languages.length > 1 ? { language } : {}) } });
      refresh(); void client.invalidateQueries({ queryKey: ['clinical', 'assignments'] }); for (const p of r.problems) void message.warning(p, 8);
      if (v.send === 'kiosk' && r.link) { handOver(`${r.link.path}?kiosk=1`); return; }
      if (v.send === 'link' && r.link?.path) { setMade(await withQr(r.link.path, r.link.code)); return; }
      if (!r.problems.length || v.send === 'none' || v.send === 'portal') void message.success(r.link?.code ? `Sent to ${called}. Code: ${r.link.code}` : v.send === 'none' ? 'Form assigned' : `Sent to ${called}`, r.link?.code ? 15 : 3); onClose();
    } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); }
  };
  const row = (key: string, name: string, note: string | null, why: string | null = null) => <button key={key} type="button" role="radio" aria-checked={picked === key} disabled={Boolean(why)} className={picked === key ? 'ma-form is-on' : 'ma-form'} onClick={() => setPicked(key)}><span className="ma-tick">{picked === key && <Icon name="check" size={12} />}</span><span><b>{name}</b>{(why ?? note) && <small>{why ?? note}</small>}</span></button>;
  const said = (f: FormRow) => { const [short, long] = twoNames(f.name); const also = (f.languages ?? []).filter((l) => l !== 'en').map(languageName); return row(`form:${f.id}`, short, [long, also.length > 0 && `also in ${also.join(', ')}`].filter(Boolean).join(', ') || null, blocked(f)); };

  if (made) return <Modal open title={`The link for ${called}`} width={640} onCancel={onClose} footer={<Button type="primary" onClick={onClose}>Done</Button>}><LinkBox made={made} /></Modal>;
  const more = [caseChoice && 'case', languages.length > 1 && 'language', who === 'member' && 'due date, reminders'].filter(Boolean).join(', ');
  return (
    <Modal open title={memberName ? `Start a form for ${memberName}` : 'Start a form'} width={640} wrapClassName="ma-start" onCancel={onClose} destroyOnHidden okText={opens ? opens.verb : who === 'staff' ? 'Start form' : DO[send]} okButtonProps={{ loading: busy }} onOk={() => void go()}>
      <Form form={form} layout="vertical" requiredMark={false} initialValues={{ memberId, episodeId, send: 'portal' }}>
        <TraineeWords />
        {!memberId && <Form.Item name="memberId" label="Member" rules={[{ required: true, message: 'Member is required.' }]}><RecordSelect object="member" placeholder="Search members" /></Form.Item>}
        {mayAsk && maySend && <section className="ma-step"><h3 id="ma-who">Who answers?</h3><Picks<Who> label="Who answers?" value={who} onChange={setWho} options={[{ value: 'staff', icon: 'assessment', label: 'I ask the questions', note: 'Now, or later by phone or in person' }, { value: 'member', icon: 'phone', label: `${called === 'the member' ? 'The member' : called} fills it in`, note: 'On their phone, or on this device' }]} /></section>}
        <section className="ma-step"><h3 id="ma-which">Which form?</h3>
          <Input prefix={<Icon name="search" size={16} />} allowClear placeholder="Search forms, such as depression or housing" aria-label="Search forms" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="ma-forms" role="radiogroup" aria-labelledby="ma-which">
            {forms.isLoading ? <Skeleton active title={false} paragraph={{ rows: 4 }} /> : forms.error ? <Nothing title="The forms could not be loaded" action={<Button onClick={() => void forms.refetch()}>Try again</Button>} />
              : <>{main.length > 0 && (!find || match('comprehensive assessment')) && <section><h4>Comprehensive assessment</h4>{main.map((r) => row(keyOf(r), r.name, r.note, who === 'staff' ? null : 'Staff ask it. Choose “I ask the questions”'))}</section>}{groups.filter((g) => g.forms.length || g.packets?.length).map((g) => <section key={g.title}><h4>{g.title}</h4>{g.packets?.map((p) => row(`packet:${p.id}`, p.name, p.names.join(', ') || p.description))}{g.forms.map(said)}</section>)}</>}
            {!forms.isLoading && find && !(main.length && match('comprehensive assessment')) && !groups[0]!.forms.length && !groups[0]!.packets?.length && <p className="l-quiet">No form has these words.</p>}
          </div>
          {tried && !fits && <div className="cl-ff-error" role="alert">{chosen || packet ? `${chosen ? twoNames(chosen.name)[0] : packet!.name} cannot be answered this way. Choose another form, or who answers.` : 'Which form is required.'}</div>}
        </section>
        {opens ? null : who === 'member' ? <section className="ma-step"><h3 id="ma-how">How does {called} get it?</h3><Form.Item name="send"><Choose label="Delivery method" options={[{ value: 'portal', label: 'Member website', note: 'It waits there, and a neutral notice goes out' }, { value: 'text', label: 'Text a link' }, { value: 'email', label: 'Email a link' }, { value: 'link', label: 'Copy a link', note: 'To send it yourself, with a code to scan' }, { value: 'kiosk', label: 'On this device', note: 'You hand it over, and staff pages are locked' }, { value: 'none', label: 'Only assign it', note: 'Nothing is sent. Staff ask the questions later' }]} /></Form.Item></section>
          : <section className="ma-step"><Form.Item name="together" valuePropName="checked"><Checkbox>We fill it in together</Checkbox></Form.Item>{can('feature.print') && <Form.Item name="paper" valuePropName="checked"><Checkbox>On paper: print it first and enter the answers later</Checkbox></Form.Item>}</section>}
        {more && !opens && <Fold title="More choices" summary={more.charAt(0).toUpperCase() + more.slice(1)}>
          {caseChoice && <Form.Item name="episodeId" label="Case"><Select allowClear placeholder="No case" options={(episodes.data ?? []).map((e) => ({ value: e.id, label: [String(e._name ?? e.number ?? 'Case'), option('episode_stage', String(e.stage ?? ''))?.label].filter(Boolean).join(', ') }))} /></Form.Item>}
          {languages.length > 1 && <Form.Item label="Language"><Choose label="Language" value={language} onChange={setLang} options={languages.map((l) => ({ value: l, label: languageName(l) }))} /></Form.Item>}
          {who === 'member' && <div className="cl-pair"><Form.Item name="due" label="Due date"><DateInput aria-label="Due date" /></Form.Item><Form.Item name="remind" label="Remind every (days)"><InputNumber className="cl-days" min={1} max={90} placeholder="No reminders" /></Form.Item></div>}
        </Fold>}
        {problem && <div className="cl-ff-error" role="alert">{problem}</div>}
      </Form>
    </Modal>
  );
}
