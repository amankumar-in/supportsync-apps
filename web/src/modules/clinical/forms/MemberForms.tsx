// The forms of one member in two cards: “To finish”, with the one thing to press on each line, and “Completed”, a table with what each one showed. What was asked of the member, what staff are
// filling in, what waits for a look and the health plan’s own forms stand together. Precedents: Phreesia’s intake queue and, looked at on Mobbin on 2026-12-28, Dropbox Sign’s document list.
import { useQueries, useQuery } from '@tanstack/react-query';
import { App, Button, Modal } from 'antd';
import type { MenuProps } from 'antd';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { api } from '../../../lib/api';
import { count, formatDate } from '../../../lib/format';
import { handOver } from '../../../lib/handed';
import { memberAddress } from '../../../lib/member-places';
import { useMeta } from '../../../lib/meta';
import { LeftOut } from '../../../platform/LeftOut';
import { Rows, type RowItem } from '../../../ui/Cards';
import { MoreActions, Panel, Status } from '../../../ui/Page';
import { Icon } from '../../../ui/Icon';
import { useSize } from '../../../ui/size';
import { listRecords } from '../../../lib/records';
import { inCase } from '../../members/ListCase';
import { getForm } from '../../planforms/api';
import { useStarted } from '../../planforms/started';
import { cPost, errorText, useClinical, useRefreshClinical, type FormRow, type ResponseRow, type ResponseView } from '../api';
import { worstFirst } from '../shared';
import { OWN_FORM, inSentence, shortDay, twoNames, type Assessed } from './assessment-data';
import { LinkBox, SendDialog, withQr, type Made } from './ResponseParts';
import '../../../styles/assessments-member.css';

interface Item { kind: string; name: string; state: string; required: boolean; response_id?: string }
export interface Assignment { id: string; number: string; name: string; status: string; due_date: string | null; sent_how: string; language: string | null; items: Item[]; episode_id?: string | null }
export const useAssignments = (memberId: string | undefined) => { const { can } = useMeta(); return useQuery({ queryKey: ['clinical', 'assignments', memberId], queryFn: () => api<{ today: string; assignments: Assignment[] }>(`/api/forms/assignments?memberId=${memberId}`), enabled: Boolean(memberId) && can('form_assignment.view') }); };

/** Where the forms of one kind stand in the chart, when that is not the assessments: the agency's own choice (form settings). */
const PLACE: Record<string, string> = { consents: 'Consent form', health: 'Health record form', documents: 'Document form' };
/** How a form went to the member, before the day. */
const SENT: Record<string, string> = { 'Member website': 'On the member website since', Link: 'Link made', Email: 'Sent to their email', 'Text message': 'Sent to their phone', 'This device': 'To fill in on a staff device, since', 'Video visit': 'For the video visit, since', 'Not sent': 'For staff to ask, since' };

type Group = 'check' | 'todo' | 'member' | 'done' | 'gone';
interface Press { label: string; to?: string; onClick?: () => void }
interface Line {
  key: string; group: Group; on: string; title: string; /** On a phone. */ short?: string; sub: ReactNode; subShort?: ReactNode; to?: string; press?: Press | null; menu: NonNullable<MenuProps['items']>;
  icon: 'assessment' | 'file'; progress?: { done: number; total: number; due: string | null; late: boolean }; /** The health plan, for a form of its own. */ plan?: string;
  result?: ReactNode; more?: ReactNode; warn?: ReactNode; date?: string; by?: string;
}
const ORDER: Record<Group, number> = { check: 0, todo: 1, member: 2, done: 3, gone: 4 };
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const month = (day: string) => new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(new Date(`${day.slice(0, 10)}T12:00:00Z`));
/** "9 of 27, mild": the score with its range, where the form has one. */
export function scoreWords(r: Assessed): string | null {
  if (r.total_score === null || r.total_score === undefined) return null;
  if (String(r.total_score) === 'Restricted') return 'Restricted';
  const max = (Object.values((r.scores ?? {}) as Record<string, { max?: number | null }>).find((x) => x.max)?.max) ?? null;
  return [max ? `${r.total_score} of ${max}` : `Score ${r.total_score}`, r.score_band && inSentence(r.score_band)].filter(Boolean).join(', ');
}
const doneDay = (r: Assessed) => String(r.signed_at ?? r.completed_at ?? r.administered_on ?? r.created_at ?? '');

// The care domains of goals, in the words of a sentence, and which of them a question of our assessment (`<area>_need`) or a found need belongs to.
const AREA: Record<string, string> = { physical_developmental: 'health', oral_health: 'teeth', mental_health: 'mental health', substance_use: 'substance use', medications: 'medicines', cognitive: 'memory', palliative: 'comfort care', housing: 'housing', food: 'food', transportation: 'rides', income_benefits: 'money', legal: 'legal help', functional: 'daily living', social_supports: 'support', caregiver: 'caregiver help', safety: 'safety', education_employment: 'work and school' };
const DOMAIN: Record<string, string> = { physical: 'physical_developmental', oral: 'oral_health', behavioral: 'mental_health', substance: 'substance_use', income: 'income_benefits', finance: 'income_benefits', utilities: 'income_benefits', social: 'social_supports', employment: 'education_employment', education: 'education_employment' };
const ALSO: Record<string, string[]> = { cognitive: ['dementia'], functional: ['ltss'], social_supports: ['community_social'], income_benefits: ['community_social'] };
/** The goals that are on a care plan now: those of a version that a later one took the place of no longer count. Nothing until both are known. */
function useLiveGoals(memberId: string) {
  const { can } = useMeta(); const of = (object: string) => ({ queryKey: ['records', object, 'member', memberId, 'needs'], queryFn: () => listRecords(object, { filters: [{ field: 'member_id', op: 'eq' as const, value: memberId }], pageSize: 200 }), enabled: can('care_plan.view') });
  const goals = useQuery(of('care_plan_goal')).data?.records as Array<Record<string, unknown>> | undefined; const plans = useQuery(of('care_plan')).data?.records as Array<Record<string, unknown>> | undefined;
  if (!goals || !plans) return undefined;
  const old = new Set(plans.filter((p) => p.status === 'superseded').map((p) => p.id));
  return goals.filter((g) => !old.has(g.care_plan_id) && g.status !== 'discontinued');
}

/** Which of the areas named in the line of a signed assessment (`needs_summary`, "Needs housing, food") no goal of the care plan is about. Nothing is claimed for a person who cannot read the plan. */
function useNotPlanned(memberId: string) {
  const goals = useLiveGoals(memberId);
  return (line: string): string[] => (goals ? line.replace(/^Needs /, '').split(', ').filter((word) => {
    const domain = Object.keys(AREA).find((d) => AREA[d] === word); return domain && !goals.some((g) => [domain, ...(ALSO[domain] ?? [])].includes(String(g.domain)));
  }) : []);
}

/** What a signed assessment found, and which of it no goal of the care plan is about. Nothing is claimed that this person cannot read. */
export function useNeeds(memberId: string) {
  const { can } = useMeta(); const of = (object: string, on: boolean) => ({ queryKey: ['records', object, 'member', memberId, 'needs'], queryFn: () => listRecords(object, { filters: [{ field: 'member_id', op: 'eq' as const, value: memberId }], pageSize: 200 }), enabled: on });
  const needs = useQuery(of('identified_need', can('identified_need.view'))).data?.records as Array<Record<string, unknown>> | undefined;
  const goals = useLiveGoals(memberId);
  return (responseId: string, answers: Record<string, unknown> | null | undefined) => {
    const found = (needs ?? []).filter((n) => n.response_id === responseId); const dropped = new Set(found.filter((n) => n.status === 'dismissed').map((n) => DOMAIN[String(n.domain)] ?? String(n.domain)));
    const said = Object.entries(answers ?? {}).flatMap(([k, v]) => (k.endsWith('_need') && String(v).toLowerCase() === 'yes' ? [k.slice(0, -5)] : []));
    const domains = [...new Set([...found.map((n) => String(n.domain)), ...said].map((d) => DOMAIN[d] ?? d))].filter((d) => AREA[d] && !dropped.has(d));
    return domains.map((domain) => ({ domain, area: AREA[domain]!, planned: goals ? goals.some((g) => [domain, ...(ALSO[domain] ?? [])].includes(String(g.domain))) : null }));
  };
}

export function MemberForms({ memberId, called, rows, chosen, places, first, planFill, due: comes, old, onPutAway }: { memberId: string; /** What the member is called. */ called: string; /** The member's answered and open forms. */ rows: ResponseRow[]; /** The case the lists are narrowed to. */ chosen: string | null; places: Record<string, string>; /** The comprehensive assessment, while something is to do about it. */ first?: ReactNode; /** The health plan's assessment form, which ours can fill. */ planFill?: { name: string; to: string } | null; /** When the started comprehensive assessment is due. */ due?: { id: string; on: string } | null; /** The forms that were put away show in the list. */ old: boolean; /** How many there are, for the menu of the place. */ onPutAway: (n: number) => void }) {
  const { can, meta, personName } = useMeta(); const { message, modal } = App.useApp(); const navigate = useNavigate(); const refresh = useRefreshClinical(); const q = useAssignments(memberId); const phone = useSize() === 'phone';
  const [link, setLink] = useState<{ made: Made; name: string } | null>(null); const [sending, setSending] = useState<string | null>(null); const [show, setShow] = useState<'all' | 'ours' | string>('all'); const [whole, setWhole] = useState(false);
  const assignments = (q.data?.assignments ?? []).filter((a) => inCase(chosen, a)); const today = q.data?.today ?? '9999'; const edits = can('form_response.edit'); const assigns = can('forms.assign'); const byId = new Map(rows.map((r) => [r.id, r as Assessed])); const shown = new Set<string>(); const notPlanned = useNotPlanned(memberId);
  const theirs = useStarted(memberId, shortDay); const begun = theirs.forms.filter((f) => inCase(chosen, { episode_id: f.episodeId }));
  // How far a plan's form is: the same question that says how a draft of it stands.
  const drafts = begun.filter((f) => f.status === 'draft' && !f.byHand); const views = useQueries({ queries: drafts.map((f) => ({ queryKey: ['plan-form', f.id, 'pages'], queryFn: () => getForm(f.id) })) });

  const give = async (a: Assignment, kiosk: boolean, name: string) => {
    try { const r = await api<{ path: string; code: string | null }>('/api/actions/create_assignment_link', { json: { assignment_id: a.id, kiosk } }); if (kiosk) handOver(`${r.path}?kiosk=1`); else setLink({ made: await withQr(r.path, r.code), name }); } catch (e) { void message.error(errorText(e)); }
  };
  const cancel = (a: Assignment) => modal.confirm({ title: `Cancel ${a.name}?`, content: 'The link stops working, and forms that nobody finished are removed.', okText: 'Cancel form', cancelText: 'Keep it', okButtonProps: { danger: true }, onOk: () => api('/api/actions/cancel_form_assignment', { json: { assignment_id: a.id } }).then(() => { refresh(); void q.refetch(); }).catch((e: unknown) => void message.error(errorText(e))) });
  const again = async (r: ResponseRow) => { try { const v = await cPost<ResponseView>(`/responses/${r.id}/reassess`); refresh(); navigate(`/forms/responses/${v.response.id}`); } catch (e) { void message.error(errorText(e)); } };
  const putAway = async (r: Assessed, away: boolean) => { try { await api('/api/actions/put_away_form', { json: { response_id: r.id, away } }); refresh(); void message.success(away ? 'Put away. It stays in this list.' : 'Taken up again'); } catch (e) { void message.error(errorText(e)); } };
  const remove = (r: Assessed, name: string) => modal.confirm({ title: `Put ${name} away?`, content: 'It is not finished. It stays in this list to read, a new one can start, and you can take it up again. Nothing is deleted.', okText: 'Put away', cancelText: 'Keep it', onOk: () => putAway(r, true) });
  const icon = (name: 'file' | 'print' | 'edit' | 'refresh' | 'send' | 'copy' | 'close') => <Icon name={name === 'refresh' ? 'repeat' : name} size={16} />;

  /** What a finished form showed. */
  const resultOf = (r: Assessed): Pick<Line, 'result' | 'more' | 'warn'> => {
    if (r.form_key === OWN_FORM) {
      const said = String((r as { needs_summary?: string | null }).needs_summary ?? ''); const out = said ? notPlanned(said) : [];
      return { result: said || (r.status === 'completed' ? 'Answered' : 'Signed'), warn: out.length ? `${cap(out.join(', '))} ${out.length > 1 || /s$/.test(out[0]!) ? 'are' : 'is'} not in the care plan` : undefined };
    }
    const score = scoreWords(r); if (!score) return { result: r.status === 'completed' ? 'Answered' : 'Signed' };
    const before = rows.filter((x) => x.form_key === r.form_key && x.id !== r.id && x.status !== 'draft' && !x.practice_mode && typeof x.total_score === 'number' && doneDay(x as Assessed) < doneDay(r)).sort((a, b) => doneDay(b as Assessed).localeCompare(doneDay(a as Assessed)))[0] as Assessed | undefined;
    const was = before && typeof r.total_score === 'number' ? Number(before.total_score) : null; const when = before ? month(doneDay(before)) : '';
    return { result: score, more: was === null ? undefined : was === r.total_score ? `Same as in ${when}` : `${Number(r.total_score) < was ? 'Down' : 'Up'} from ${was} in ${when}` };
  };

  /** One form, whether it was asked of the member or started by staff. */
  const line = (r: Assessed, a?: Assignment, i?: Item): Line => {
    const to = `/forms/responses/${r.id}`; const place = PLACE[places[r.category] ?? '']; const packet = a && a.items.length > 1 ? `Part of ${a.name}` : null; const say = (...words: Array<string | null | undefined | false>) => [...words, place, packet].filter(Boolean).join('. '); const own = r.form_key === OWN_FORM;
    const name = own ? 'Comprehensive assessment' : twoNames(i?.name ?? r.form_name)[0]; const base = { key: r.id, title: name, short: own ? 'Comprehensive' : undefined, icon: 'assessment' as const, to, menu: [] as Line['menu'] };
    const made = shortDay(String(r.created_at ?? ''));
    if (r.put_away_at) return { ...base, to: `${to}/print`, group: 'gone', on: String(r.put_away_at), sub: null, result: 'Put away', more: say(r.put_away_reason), date: String(r.put_away_at), by: r.put_away_by === meta.user.id ? meta.user.name : personName(String(r.put_away_by ?? '')) || 'Staff', menu: edits ? [{ key: 'back', label: 'Take it up again', onClick: () => void putAway(r, false) }] : [] };
    if (r.status === 'draft') {
      const due = a?.due_date ?? r.due_date ?? (comes?.id === r.id ? comes.on : null); const late = Boolean(due && String(due).slice(0, 10) < today); const end = due ? <span className={late ? 'is-late' : undefined}>{late ? 'Was due' : 'Due'} {shortDay(due)}</span> : null; const mine = r.created_by === meta.user.id;
      const member = r.fill_source === 'member';
      const asked: Line['menu'] = a && a.status === 'open' && assigns ? [{ key: 'link', icon: icon('copy'), label: 'Copy a link', onClick: () => void give(a, false, name) }, { key: 'kiosk', label: 'Fill in on this device', onClick: () => void give(a, true, name) }] : [];
      const stop: Line['menu'] = a && a.status === 'open' && assigns ? [{ type: 'divider' }, { key: 'cancel', icon: icon('close'), label: a.items.length > 1 ? `Cancel ${a.name}` : 'Cancel form', danger: true, onClick: () => cancel(a) }] : [];
      const sub = (words: string) => <>{words}{end && <>. {end}</>}</>;
      if (r.review_status === 'returned') return { ...base, group: 'todo', on: due ?? '0', sub: sub(say(r.review_comment ? `Sent back: ${r.review_comment}` : 'Sent back for changes')), subShort: sub('Sent back'), press: edits ? { label: 'Change it', to } : null };
      if (member) {
        const started = i?.state === 'started' || (r.updated_at && r.created_at && String(r.updated_at) > String(r.created_at) && !i); const sent = `${SENT[a?.sent_how ?? 'Link'] ?? 'Sent'} ${made}`;
        return { ...base, group: 'member', on: due ?? '9', sub: sub(say(started ? `${called} has started it` : sent)), subShort: sub(started ? `${called} has started it` : sent), press: assigns ? { label: 'Remind', onClick: () => (a ? void give(a, false, name) : setSending(r.id)) } : null,
          menu: [...(edits ? [{ key: 'open', label: `Ask ${called} the questions yourself`, onClick: () => navigate(to) }] : []), ...asked, ...stop] };
      }
      const fresh = i?.state === 'open'; const how = fresh && a ? `${SENT[a.sent_how] ?? 'Assigned'} ${made}` : `Started ${made} by ${mine ? 'you' : personName(String(r.created_by ?? '')) || 'staff'}`;
      return { ...base, group: 'todo', on: due ?? '9', sub: sub(say(how, r.practice_mode && 'Practice')), subShort: sub(fresh ? 'Not started' : `Started ${made}`), press: edits ? { label: fresh ? 'Start' : 'Continue', to } : null,
        menu: [...asked, ...(can('feature.print') ? [{ key: 'print', icon: icon('print'), label: 'Print to fill in on paper', onClick: () => navigate(`${to}/print`) }] : []), ...stop, ...(edits && !a ? [{ key: 'away', label: 'Put it away', onClick: () => remove(r, name) }] : [])] };
    }
    const danger = worstFirst(r.alerts ?? []).find((x) => x.severity === 'critical' || x.severity === 'high'); const day = shortDay(r.administered_on ?? r.completed_at); const score = scoreWords(r); const signed = ['signed', 'amended'].includes(r.status);
    const redo: Line['menu'] = [...(can('form_response.create') ? [{ key: 'again', icon: icon('refresh'), label: 'Start again', onClick: () => void again(r) }] : []), ...(can('feature.print') ? [{ key: 'print', icon: icon('print'), label: 'Print', onClick: () => navigate(`${to}/print`) }] : [])];
    const read = { key: 'read', icon: icon('file'), label: 'Read', onClick: () => navigate(to) };
    const flag = danger ? <Status tone="bad">{danger.flag === 'suicide_risk' ? 'Suicide risk' : 'Alert'}</Status> : null;
    const wait = (words: string, press?: Press | null): Line => ({ ...base, group: 'check', on: doneDay(r), sub: <>{say(score, words)}{flag}</>, subShort: <>{words}{flag}</>, press: press ?? null, menu: [read, ...redo] });
    if (r.fill_source === 'member' && !r.verified) return wait(`${called} answered it ${day}, nobody checked it yet`, edits ? { label: 'Check answers', to: `${to}?check=1` } : null);
    if (r.review_status === 'pending') return wait(`Waiting for review since ${shortDay(r.signed_at ?? r.completed_at)}`, can('notes.cosign') && r.signed_by !== meta.user.id ? { label: 'Review', to } : null);
    if (i?.state === 'waiting_signature' || r.signature_status === 'waiting') return wait('Waiting for a signature', edits ? { label: 'Get the signature', to } : null);
    if (i?.state === 'declined' || r.signature_status === 'declined') return wait('The signature was declined');
    if (r.category === 'assessment' && r.status === 'completed' && can('notes.sign')) return wait('Finished, not signed', { label: 'Read and sign', to });
    const told = resultOf(r);
    return { ...base, group: 'done', on: doneDay(r), sub: null, ...told, warn: told.warn || flag ? <>{flag}{told.warn}</> : undefined, more: [told.more, place, r.practice_mode && 'Practice'].filter(Boolean).join('. ') || undefined, date: doneDay(r),
      by: r.fill_source === 'member' ? `${called}${a?.sent_how && a.sent_how !== 'This device' ? ', online' : ''}` : r.signer_name ?? (personName(String((r as { completed_by?: string }).completed_by ?? r.created_by ?? '')) || 'Staff'),
      menu: [read, ...(signed && own && edits ? [{ key: 'correct', icon: icon('edit'), label: 'Correct', onClick: () => navigate(`${to}?correct=1`) }] : []), ...(signed && own && planFill ? [{ key: 'plan', icon: icon('send'), label: `Fill in ${planFill.name}’s form from it`, onClick: () => navigate(planFill.to) }] : []), ...redo] };
  };
  const planLine = (f: (typeof begun)[number]): Line => {
    const told = theirs.row(f); const to = `/plan-forms/${f.id}`; const letter = /\(Form\s+([A-Z])\)/.exec(f.title)?.[1]; const plan = f.plan ?? 'Health plan';
    const name = f.kind === 'assessment' ? `${plan} assessment${letter ? `, Form ${letter}` : ''}` : f.title; const note = String(told.note ?? '').replace(/^Form\s[A-Z]\.?\s*|^Form\u00a0[A-Z]\.?\s*/, '');
    const base = { key: `plan-${f.id}`, title: name, short: f.kind === 'assessment' && letter ? `${plan} Form ${letter}` : undefined, icon: 'file' as const, to, plan, menu: [{ key: 'read', icon: icon('file'), label: 'Open', onClick: () => navigate(to) }] };
    if (f.status === 'draft' || f.status === 'rejected' || (f.status === 'finalized' && !f.sentAt)) {
      const pages = views[drafts.findIndex((d) => d.id === f.id)]?.data?.progress ?? []; const total = pages.reduce((n, p) => n + p.questions, 0); const done = pages.reduce((n, p) => n + Math.min(p.answered, p.questions), 0); const left = total - done;
      const words = total ? (left ? `${left} ${left === 1 ? 'question is' : 'questions are'} left` : 'Every question is answered') : note;
      return { ...base, group: 'todo', on: '0', sub: words, subShort: total ? (left ? `${left} ${left === 1 ? 'question' : 'questions'} left` : words) : words, progress: total ? { done, total, due: null, late: false } : undefined, press: { label: f.status === 'draft' ? 'Continue' : f.status === 'finalized' ? 'Send' : 'Open', to } };
    }
    const [head, ...rest] = note.split('. ');
    return { ...base, group: 'done', on: String(f.sentAt ?? f.finalizedAt ?? ''), sub: null, result: head, more: rest.join('. ') || undefined, date: String(f.sentAt ?? f.finalizedAt ?? ''), by: f.signedBy ?? undefined };
  };

  const lines: Line[] = [
    ...assignments.flatMap((a) => a.items.flatMap((i, k): Line[] => {
      const r = i.response_id ? byId.get(i.response_id) : undefined;
      if (a.status === 'cancelled') return r && r.status !== 'draft' ? [] : [{ key: `${a.id}-${k}`, group: 'gone', on: '', icon: 'assessment', title: i.name, sub: null, result: 'Canceled', menu: [] }];
      if (r) { shown.add(r.id); return [line(r, a, i)]; } if (i.response_id && i.state !== 'open') return [];
      const to = memberAddress(memberId, 'documents');
      if (i.state === 'done') return [{ key: `${a.id}-${k}`, group: 'done', on: '', icon: 'file', title: i.name, sub: null, result: 'Signed', to, menu: [] }];
      return [{ key: `${a.id}-${k}`, group: 'member', on: a.due_date ?? '9', icon: 'file', title: i.name, to, sub: ['Needs a signature', SENT[a.sent_how] ? a.sent_how : 'Assigned', a.items.length > 1 && `Part of ${a.name}`, a.due_date && `Due ${shortDay(a.due_date)}`].filter(Boolean).join('. '), subShort: 'Needs a signature',
        press: a.status === 'open' && assigns ? { label: 'Copy a link', onClick: () => void give(a, false, i.name) } : null, menu: a.status === 'open' && assigns ? [{ key: 'cancel', label: `Cancel ${a.name}`, danger: true, onClick: () => cancel(a) }] : [] }];
    })),
    ...rows.filter((r) => !shown.has(r.id)).map((r) => line(r as Assessed)),
    ...begun.map(planLine),
  ].sort((x, y) => ORDER[x.group] - ORDER[y.group] || (x.group === 'done' || x.group === 'gone' ? y.on.localeCompare(x.on) : x.on.localeCompare(y.on)));
  const todo = lines.filter((l) => !['done', 'gone'].includes(l.group)); const done = lines.filter((l) => l.group === 'done'); const gone = lines.filter((l) => l.group === 'gone');
  useEffect(() => onPutAway(gone.length), [gone.length, onPutAway]);
  const plan = done.find((l) => l.plan)?.plan; const theirsCount = done.filter((l) => l.plan).length;
  const picked = [...done.filter((l) => show === 'all' || (show === 'ours' ? !l.plan : Boolean(l.plan))), ...(old ? gone : [])]; const list = whole ? picked : picked.slice(0, 12);
  // Only what moves a form on is solid; a reminder stays quiet.
  const solid = todo.find((l) => l.press && !['Remind', 'Copy a link'].includes(l.press.label))?.key;
  const dots = (l: Line) => (l.menu.length > 0 ? <MoreActions items={l.menu} label={`More for ${l.title}`} /> : <span />);
  const title = (l: Line) => (phone && l.short ? l.short : l.title);
  const press = (l: Line) => { const p = l.press; if (!p) return null; const button = <Button type={l.key === solid ? 'primary' : 'default'} onClick={p.onClick}>{p.label}</Button>; return p.to ? <Link to={p.to}>{button}</Link> : button; };
  const words = (l: Line, inner: ReactNode) => (l.to ? <Link to={l.to} className="as-line-words">{inner}</Link> : <span className="as-line-words">{inner}</span>);
  const sign = (l: Line) => <span className="as-sign"><Icon name={l.icon === 'file' ? 'file' : 'assessment'} size={20} /></span>;

  return (
    <>
      {(todo.length > 0 || first || q.isError) && <Panel title="To finish" className={solid ? 'as-finish has-solid' : 'as-finish'}>
        {q.isError && <p className="as-line-words">What was sent to {called} could not be loaded. <Button type="link" onClick={() => void q.refetch()}>Try again</Button></p>}
        {todo.length > 0 && <ul className="as-todo" aria-label="To finish">{todo.map((l) => <li key={l.key}>
          {sign(l)}{words(l, <><b>{title(l)}</b><small>{phone ? l.subShort ?? l.sub : l.sub}</small></>)}
          {!phone && l.progress && <span className="as-far"><span><b className={l.progress.late ? 'is-late' : undefined}>{l.progress.due}</b><em>{Math.round((l.progress.done / l.progress.total) * 100)}%</em></span><progress value={l.progress.done} max={l.progress.total} aria-label={`${l.title}: answered`} /></span>}
          {press(l)}{!phone && dots(l)}{phone && !l.press && dots(l)}
        </li>)}</ul>}
        {first}
      </Panel>}
      {(done.length > 0 || (old && gone.length > 0)) && <Panel title="Completed" className="as-done" extra={theirsCount > 0 && <div className="as-tabs" role="group" aria-label="Show">{[['all', `All ${done.length}`], ['ours', `Ours ${done.length - theirsCount}`], ['plan', `${plan} ${theirsCount}`]].map(([key, label]) => <button key={key} type="button" aria-pressed={show === key} onClick={() => setShow(key!)}>{label}</button>)}</div>}>
        {!phone && list.length > 0 && <div className="as-cols" aria-hidden="true"><span>Assessment</span><span>Result</span><span>Completed</span><span>By</span><span /></div>}
        <ul className="as-ended" aria-label="Completed">{list.map((l) => <li key={l.key} className={l.group === 'gone' ? 'is-gone' : undefined}>
          {sign(l)}
          {phone
            ? <>{words(l, <><span className="as-top"><b>{title(l)}</b><time>{l.date ? shortDay(l.date) : ''}</time></span><span>{l.result}{l.more && <>. <small>{l.more}</small></>}</span>{l.warn && <em className="as-warn">{l.warn}</em>}</>)}{l.menu.length > 0 && dots(l)}</>
            : <>{words(l, <b>{l.title}</b>)}<span className="as-result"><span>{l.result}</span>{l.warn && <em className="as-warn">{l.warn}</em>}{l.more && <small>{l.more}</small>}</span><span>{l.date ? formatDate(l.date.slice(0, 10)) : ''}</span><span className="as-by">{l.by}</span>{dots(l)}</>}
        </li>)}</ul>
        {picked.length > list.length && <button type="button" className="as-all" onClick={() => setWhole(true)}>Show all {picked.length}</button>}
      </Panel>}
      <Modal title={`Remind ${called} about ${link?.name ?? 'the form'}`} open={Boolean(link)} onCancel={() => setLink(null)} footer={<><Button onClick={() => setLink(null)}>Close</Button><Link to={`${memberAddress(memberId, 'notes')}&add=message`}><Button type="primary">Write a message</Button></Link></>} destroyOnHidden>{link && <><p>Copy this new link, then paste it into a message. The last link stops working.</p><LinkBox made={link.made} /></>}</Modal>
      {sending && <SendDialog responseId={sending} onClose={() => { setSending(null); refresh(); }} />}
    </>
  );
}

const POINT: Record<string, string> = { done: 'Done', due: 'Due', missed: 'Missed', upcoming: 'Later' };
/** Forms that repeat at set times of a case: which time is due, missed or still to come. Nothing stands here when the agency repeats none. */
export function SetTimes({ memberId, chosen, onStart }: { memberId: string; chosen: string | null; onStart: (formId: string) => void }) {
  const forms = useClinical<{ forms: Array<FormRow & { rules?: { schedule?: { points?: unknown[] } } }> }>(['forms', 'startable'], '/forms?status=published');
  return <>{(forms.data?.forms ?? []).filter((f) => f.rules?.schedule?.points?.length).map((f) => <OfForm key={f.id} form={f} memberId={memberId} chosen={chosen} onStart={onStart} />)}</>;
}
function OfForm({ form, memberId, chosen, onStart }: { form: FormRow; memberId: string; chosen: string | null; onStart: (formId: string) => void }) {
  const { can } = useMeta(); const q = useQuery({ queryKey: ['clinical', 'grid', form.id, memberId], queryFn: () => api<{ rows: Array<{ episodeId: string; points: Array<{ label: string; due: string; state: string; responseId: string | null }> }> }>(`/api/forms/${form.id}/grid?memberId=${memberId}`) });
  const rows = (q.data?.rows ?? []).filter((r) => !chosen || r.episodeId === chosen); if (!rows.length) return null; const next = rows[0]!.points.find((p) => p.state === 'due');
  return (
    <Panel title={`${form.name}, at set times`} extra={<span className="l-quiet">{count(rows[0]!.points.filter((p) => p.state === 'done').length, 'time')} done</span>}>
      <LeftOut />
      <Rows items={rows.flatMap((row) => row.points.map((p): RowItem => ({ key: `${row.episodeId}-${p.label}`, day: p.due.slice(0, 10), past: p.state === 'done', next: p === next, title: p.label, note: formatDate(p.due), end: p.state === 'missed' ? <Status tone="bad">Missed</Status> : p.state === 'due' ? undefined : POINT[p.state], to: p.responseId ? `/forms/responses/${p.responseId}` : undefined, actions: !p.responseId && ['due', 'missed'].includes(p.state) && can('form_response.create') ? <Button onClick={() => onStart(form.id)}>Start</Button> : undefined })))} />
    </Panel>
  );
}
