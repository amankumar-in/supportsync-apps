// Every form of one member besides the comprehensive assessment, in one list: what was asked of the member and how it was sent, what staff are filling in, what waits for a look, and what is
// answered with its result. Each row says in words how it stands and has the one button for it. Precedents: Phreesia's intake queue and, looked at on Mobbin on 2026-12-28, Dropbox Sign's
// document list (state in words, one action, the rest behind the dots).
import { useQuery } from '@tanstack/react-query';
import { App, Button, Modal } from 'antd';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api } from '../../../lib/api';
import { count, formatDate } from '../../../lib/format';
import { handOver } from '../../../lib/handed';
import { memberAddress } from '../../../lib/member-places';
import { useMeta } from '../../../lib/meta';
import { LeftOut } from '../../../platform/LeftOut';
import { Chips, Rows, type RowItem } from '../../../ui/Cards';
import { MoreActions, Panel, Status } from '../../../ui/Page';
import { inCase } from '../../members/ListCase';
import { useStarted } from '../../planforms/started';
import { cPost, errorText, useClinical, useRefreshClinical, type FormRow, type ResponseRow, type ResponseView } from '../api';
import { worstFirst } from '../shared';
import { OWN_FORM, inSentence, shortDay, twoNames, type Assessed } from './assessment-data';
import { LinkBox, SendDialog, withQr, type Made } from './ResponseParts';
import '../../../styles/member-assessments.css';

interface Item { kind: string; name: string; state: string; required: boolean; response_id?: string }
export interface Assignment { id: string; number: string; name: string; status: string; due_date: string | null; sent_how: string; language: string | null; items: Item[]; episode_id?: string | null }
export const useAssignments = (memberId: string | undefined) => { const { can } = useMeta(); return useQuery({ queryKey: ['clinical', 'assignments', memberId], queryFn: () => api<{ today: string; assignments: Assignment[] }>(`/api/forms/assignments?memberId=${memberId}`), enabled: Boolean(memberId) && can('form_assignment.view') }); };

/** Where the forms of one kind stand in the chart, when that is not the assessments: the agency's own choice (form settings). */
const PLACE: Record<string, string> = { consents: 'Consent form', health: 'Health record form', documents: 'Document form' };
/** How a form went to the member, before the day. */
const SENT: Record<string, string> = { 'Member website': 'On the member website since', Link: 'Link made', Email: 'Sent to their email', 'Text message': 'Sent to their phone', 'This device': 'To fill in on a staff device, since', 'Video visit': 'For the video visit, since', 'Not sent': 'For staff to ask, since' };

type Group = 'check' | 'todo' | 'member' | 'done' | 'gone';
interface Line extends RowItem { group: Group; on: string }
const ORDER: Record<Group, number> = { check: 0, todo: 1, member: 2, done: 3, gone: 4 };
const GROUPS: Array<[Group, string]> = [['check', 'To check'], ['todo', 'In progress'], ['member', 'With the member'], ['done', 'Done'], ['gone', 'Put away']];
const MANY = 8;

export function MemberForms({ memberId, called, rows, main, chosen, places }: { memberId: string; /** What the member is called. */ called: string; /** The member's answered and open forms. */ rows: ResponseRow[]; /** The signed comprehensive assessment: it leads the list. */ main: string | null; /** The case the lists are narrowed to. */ chosen: string | null; places: Record<string, string>; }) {
  const { can, meta, personName } = useMeta(); const { message, modal } = App.useApp(); const navigate = useNavigate(); const refresh = useRefreshClinical(); const q = useAssignments(memberId);
  const [link, setLink] = useState<{ made: Made; name: string } | null>(null); const [sending, setSending] = useState<string | null>(null); const [group, setGroup] = useState<Group | null>(null); const [whole, setWhole] = useState(false);
  const assignments = (q.data?.assignments ?? []).filter((a) => inCase(chosen, a)); const today = q.data?.today ?? '9999'; const edits = can('form_response.edit'); const assigns = can('forms.assign'); const byId = new Map(rows.map((r) => [r.id, r as Assessed])); const shown = new Set<string>();
  const theirs = useStarted(memberId, shortDay); const begun = theirs.forms.filter((f) => inCase(chosen, { episode_id: f.episodeId }));

  const give = async (a: Assignment, kiosk: boolean, name: string) => {
    try { const r = await api<{ path: string; code: string | null }>('/api/actions/create_assignment_link', { json: { assignment_id: a.id, kiosk } }); if (kiosk) handOver(`${r.path}?kiosk=1`); else setLink({ made: await withQr(r.path, r.code), name }); } catch (e) { void message.error(errorText(e)); }
  };
  const cancel = (a: Assignment) => modal.confirm({ title: `Cancel ${a.name}?`, content: 'The link stops working, and forms that nobody finished are removed.', okText: 'Cancel form', cancelText: 'Keep it', okButtonProps: { danger: true }, onOk: () => api('/api/actions/cancel_form_assignment', { json: { assignment_id: a.id } }).then(() => { refresh(); void q.refetch(); }).catch((e: unknown) => void message.error(errorText(e))) });
  const again = async (r: ResponseRow) => { try { const v = await cPost<ResponseView>(`/responses/${r.id}/reassess`); refresh(); navigate(`/forms/responses/${v.response.id}`); } catch (e) { void message.error(errorText(e)); } };
  const button = (to: string, words: string) => <Link to={to}><Button>{words}</Button></Link>;

  const putAway = async (r: Assessed, away: boolean) => { try { await api('/api/actions/put_away_form', { json: { response_id: r.id, away } }); refresh(); void message.success(away ? 'Put away. It stays in this list.' : 'Taken up again'); } catch (e) { void message.error(errorText(e)); } };
  const remove = (r: Assessed, name: string) => modal.confirm({ title: `Put ${name} away?`, content: 'It is not finished. It stays in this list to read, a new one can start, and you can take it up again. Nothing is deleted.', okText: 'Put away', cancelText: 'Keep it', onOk: () => putAway(r, true) });

  /** One form, whether it was asked of the member or started by staff. */
  const line = (r: Assessed, a?: Assignment, i?: Item): Line => {
    const to = `/forms/responses/${r.id}`; const place = PLACE[places[r.category] ?? '']; const packet = a && a.items.length > 1 ? `Part of ${a.name}` : null; const say = (...words: Array<string | null | undefined | false>) => [place, ...words, packet].filter(Boolean).join('. '); const plain = twoNames(i?.name ?? r.form_name)[0]; const name = r.form_key === OWN_FORM && r.status !== 'draft' && main && r.id !== main ? `Earlier ${inSentence(plain)}` : plain; const base = { key: r.id, title: name, icon: 'assessment' as const, to };
    const made = shortDay(String(r.created_at ?? '')); const more = (items: NonNullable<Parameters<typeof MoreActions>[0]['items']>) => items.length > 0 && <MoreActions items={items} label={`More for ${name}`} />;
    if (r.put_away_at) return { ...base, to: `${to}/print`, group: 'gone', on: String(r.put_away_at), tone: 'none', past: true, note: say(`Put away ${shortDay(String(r.put_away_at))} by ${r.put_away_by === meta.user.id ? 'you' : personName(String(r.put_away_by ?? '')) || 'staff'}`, r.put_away_reason), actions: edits && more([{ key: 'back', label: 'Take it up again', onClick: () => void putAway(r, false) }]) };
    if (r.status === 'draft') {
      const late = Boolean((a?.due_date ?? r.due_date) && String(a?.due_date ?? r.due_date).slice(0, 10) < today); const due = a?.due_date ?? r.due_date; const end = due ? `${late ? 'Was due' : 'Due'} ${shortDay(due)}` : undefined; const theirs = r.fill_source === 'member';
      const asked = a && a.status === 'open' && assigns ? [{ key: 'link', label: 'Copy a link', onClick: () => void give(a, false, name) }, { key: 'kiosk', label: 'Fill in on this device', onClick: () => void give(a, true, name) }] : [];
      const stop = a && a.status === 'open' && assigns ? [{ type: 'divider' as const }, { key: 'cancel', label: a.items.length > 1 ? `Cancel ${a.name}` : 'Cancel form', danger: true, onClick: () => cancel(a) }] : [];
      if (r.review_status === 'returned') return { ...base, group: 'todo', on: due ?? '0', tone: 'warn', note: say(r.review_comment ? `Sent back: ${r.review_comment}` : 'Sent back for changes'), actions: edits && button(to, 'Change it') };
      if (theirs) return { ...base, icon: 'person', tone: 'info', group: 'member', on: due ?? '9', late, end, note: say(i?.state === 'started' || (r.updated_at && r.created_at && String(r.updated_at) > String(r.created_at) && !i) ? `${called} has started it` : `${SENT[a?.sent_how ?? 'Link'] ?? 'Sent'} ${made}`),
        actions: <>{assigns && <Button onClick={() => (a ? void give(a, false, name) : setSending(r.id))}>Remind</Button>}{more([...(edits ? [{ key: 'open', label: `Ask ${called} the questions yourself`, onClick: () => navigate(to) }] : []), ...asked, ...stop])}</> };
      const mine = r.created_by === meta.user.id; const fresh = i?.state === 'open';
      return { ...base, group: 'todo', on: due ?? '9', late, end, note: say(fresh && a ? `${SENT[a.sent_how] ?? 'Assigned'} ${made}` : `In progress, ${mine ? 'you' : personName(String(r.created_by ?? '')) || 'staff'}, ${made}`, r.practice_mode && 'Practice'), actions: <>{edits && button(to, fresh ? 'Start' : 'Continue')}{more([...asked, ...(can('feature.print') ? [{ key: 'print', label: 'Print to fill in on paper', onClick: () => navigate(`${to}/print`) }] : []), ...stop, ...(edits && !a ? [{ key: 'away', label: 'Put it away', onClick: () => remove(r, name) }] : [])])}</> };
    }
    const danger = worstFirst(r.alerts ?? []).find((x) => x.severity === 'critical' || x.severity === 'high'); const day = shortDay(r.administered_on ?? r.completed_at); const result = String(r.total_score) === 'Restricted' ? 'Restricted' : r.total_score === null || r.total_score === undefined ? null : [`Score ${r.total_score}`, r.score_band && inSentence(r.score_band)].filter(Boolean).join(', '); const base2 = { ...base, on: String(r.completed_at ?? r.administered_on ?? r.created_at ?? ''), end: danger ? <Status tone="bad">{danger.flag === 'suicide_risk' ? 'Suicide risk' : 'Alert'}</Status> : undefined };
    const redo = [...(can('form_response.create') ? [{ key: 'again', label: 'Do it again', onClick: () => void again(r) }] : []), ...(can('feature.print') ? [{ key: 'print', label: 'Print', onClick: () => navigate(`${to}/print`) }] : [])]; const words = result;
    if (r.fill_source === 'member' && !r.verified) return { ...base2, group: 'check', tone: 'warn', note: say(words, `${called} answered it ${day}, nobody checked it yet`), actions: <>{edits && button(`${to}?check=1`, 'Check answers')}{more(redo)}</> };
    if (r.review_status === 'pending') return { ...base2, group: 'check', tone: 'info', note: say(words, `Waiting for review since ${shortDay(r.signed_at ?? r.completed_at)}`), actions: <>{can('notes.cosign') && r.signed_by !== meta.user.id && button(to, 'Review')}{more(redo)}</> };
    if (i?.state === 'waiting_signature' || r.signature_status === 'waiting') return { ...base2, group: 'check', tone: 'warn', note: say(words, 'Waiting for a signature'), actions: <>{edits && button(to, 'Get the signature')}{more(redo)}</> };
    if (i?.state === 'declined' || r.signature_status === 'declined') return { ...base2, group: 'check', tone: 'warn', note: say(words, 'The signature was declined'), actions: more(redo) };
    if (r.category === 'assessment' && r.status === 'completed' && can('notes.sign')) return { ...base2, group: 'check', tone: 'warn', note: say(words, 'Finished, not signed'), actions: <>{button(to, 'Read and sign')}{more(redo)}</> };
    return { ...base2, group: 'done', tone: 'good', note: say(words, `${r.status === 'completed' ? 'Answered' : 'Signed'} ${r.signed_at ? shortDay(r.signed_at) : day}${r.fill_source === 'member' ? ` by ${called}` : r.signer_name ? ` by ${r.signer_name}` : ''}${r.clinician_name && r.review_status === 'approved' ? `, and by ${r.clinician_name} as the clinician` : ''}`, r.practice_mode && 'Practice'), actions: more(redo) };
  };
  const lines: Line[] = [
    ...assignments.flatMap((a) => a.items.flatMap((i, k): Line[] => {
      const r = i.response_id ? byId.get(i.response_id) : undefined;
      if (a.status === 'cancelled') return r && r.status !== 'draft' ? [] : [{ key: `${a.id}-${k}`, group: 'gone', on: '', icon: 'close', tone: 'none', title: i.name, note: 'Canceled', past: true }];
      if (r) { shown.add(r.id); return [line(r, a, i)]; } if (i.response_id && i.state !== 'open') return [];
      return [{ key: `${a.id}-${k}`, group: i.state === 'done' ? 'done' : 'member', on: a.due_date ?? '9', icon: 'signature', tone: i.state === 'done' ? 'good' : 'info', title: i.name, note: [i.state === 'done' ? 'Signed' : `Needs a signature. ${SENT[a.sent_how] ? a.sent_how : 'Assigned'}`, a.items.length > 1 && `Part of ${a.name}`].filter(Boolean).join('. '), end: a.due_date && i.state !== 'done' ? `Due ${shortDay(a.due_date)}` : undefined, to: memberAddress(memberId, 'documents'),
        actions: i.state !== 'done' && a.status === 'open' && assigns ? <MoreActions label={`More for ${i.name}`} items={[{ key: 'link', label: 'Copy a link', onClick: () => void give(a, false, i.name) }, { key: 'cancel', label: `Cancel ${a.name}`, danger: true, onClick: () => cancel(a) }]} /> : undefined }];
    })),
    ...rows.filter((r) => !shown.has(r.id)).map((r) => line(r as Assessed)),
  ].sort((x, y) => ORDER[x.group] - ORDER[y.group] || (x.group === 'done' ? y.on.localeCompare(x.on) : x.on.localeCompare(y.on)));
  // The assessment that counts stands first, the health plan's forms beside it, then everything else.
  const first = lines.findIndex((l) => l.key === main); const lead = first < 0 ? [] : lines.splice(first, 1);
  lines.unshift(...lead, ...begun.map((f): Line => ({ ...theirs.row(f), group: f.status === 'draft' ? 'todo' : 'done', on: '' })));
  const title = main || begun.length ? 'Forms' : 'Other forms'; const picked = group ? lines.filter((l) => l.group === group) : lines; const list = whole ? picked : picked.slice(0, 12);
  // Without another form there is no section about them: "Start a form" beside the title of the place says enough.
  if (!lines.length && !q.isError && !link && !sending) return null;
  return (
    <Panel title={title} count={lines.length || undefined} extra={lines.length > 0 && can('form_definition.view') && meta.permissions.includes('forms.build') ? <Link to="/setup/forms">All forms of the agency</Link> : undefined}>
      {lines.length > MANY && <div className="ma-chips"><Chips label="Show" items={[{ key: 'all', label: 'All', count: lines.length, on: !group, onPick: () => setGroup(null) }, ...GROUPS.map(([key, label]) => ({ key, label, count: lines.filter((l) => l.group === key).length, on: group === key, onPick: () => setGroup(key) })).filter((c) => c.count > 0)]} /></div>}
      {q.isError && <p className="mb-none">What was sent to {called} could not be loaded. <Button type="link" onClick={() => void q.refetch()}>Try again</Button></p>}
      {lines.length > 0 && <Rows label={title} items={list} />}
      {picked.length > list.length && <Button type="link" className="ma-all" onClick={() => setWhole(true)}>Show all {picked.length}</Button>}
      <Modal title={`Remind ${called} about ${link?.name ?? 'the form'}`} open={Boolean(link)} onCancel={() => setLink(null)} footer={<><Button onClick={() => setLink(null)}>Close</Button><Link to={`${memberAddress(memberId, 'messages')}&add=message`}><Button type="primary">Write a message</Button></Link></>} destroyOnHidden>{link && <><p>Copy this new link, then paste it into a message. The last link stops working.</p><LinkBox made={link.made} /></>}</Modal>
      {sending && <SendDialog responseId={sending} onClose={() => { setSending(null); refresh(); }} />}
    </Panel>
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
