// The note as one part: its own page (/notes/:id, NoteEditorPage) and the page of a visit both show it. A draft is written on the paper: goals first, then the words, then the next steps that become tasks at signing. A signed
// note is the same page, locked, with what was added after signing under it and, for a supervisor, the co-signature. The owner approved its pictures on
// 2026-12-23. Precedents: Epic NoteWriter (goals first, sign and lock), Google Docs (a page, comments beside it), Notion (values in the text).
import { useSensitiveTags } from '../../../platform/SensitiveTags';
import type { Editor as Core } from '@tiptap/react';
import { App, Button, ConfigProvider, Dropdown, Skeleton } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { agencyNow } from '../../../lib/agencyTime';
import { agencyToday, formatClock, formatDate, formatDateTime } from '../../../lib/format';
import { useWayBack } from '../../../lib/way-back';
import { OwnFields } from '../OwnFields';
import { useMeta } from '../../../lib/meta';
import { DocumentEditor, type NoteCard } from '../../../ui/document/Editor';
import { penReason, useDocumentPen, useKeptWords, usePenSituation, type Pen } from '../../../ui/document/pen';
import { Icon } from '../../../ui/Icon';
import { Head, MoreActions, Notice, Section, Status, type Situation } from '../../../ui/Page';
import { Kept } from '../../../ui/Frame';
import { useSize } from '../../../ui/size';
import { useAiButtons } from '../../ai/WriteWithAi';
import { ASSISTANT_MARK, proposedSituation, useAssistantAnswers } from '../../assistant/filled';
import { act } from '../../cards/data';
import { uploadFile } from '../../documents/api';
import { MemberFacts } from '../../members/Head';
import { cPost, errorText, useChart, useClinical, useClinicalSettings, useRefreshClinical, useToday } from '../api';
import { focusFormField, useFormEvaluation } from '../FormRenderer';
import { tr, type Answers } from '../forms-eval';
import { NewReferralDrawer } from '../referrals/NewReferral';
import { LoadError, MemberLink, memberPath, useAsk, usePickLabel } from '../shared';
import { useCorrections } from './Corrections';
import { HEADER_LABELS, useMemberGoals, useNote, useNoteTemplates, type NoteView, type SignatureCheck, type NoteRow } from './data';
import { AmendModal, ReferenceDrawer, SignDialog, VersionsDrawer } from './EditorParts';
import { AttachAssessment, BillingModal, PrivacyModal } from './NoteDialogs';
import { noteTone } from './NoteParts';
import { fieldOf, noteDoc, partKey, templateHas } from './note-doc';
import { NoteAmendments, NotePaperHead, NoteSignatures } from './NotePaper';
import { AskSignature, useMemberSignature } from '../MemberSignature';
import { CopiedText, SafetyPlan, Sharing } from './NoteRules';
import { NoteBilling, NoteNext, NoteRest, type Problem } from './NoteSide';
import { NoteSlot, NoteToolsContext, type Idea, type NoteTools } from './NoteSlots';
import { usePhraseKit } from './PhraseKit';
import { useNoteDraft } from './useNoteDraft';
import '../../../styles/careplan.css';
import '../../../styles/note.css';
import { OrRestricted } from '../../../modules/security/RestrictedRecords';

const see = (el: Element | null | undefined) => { el?.scrollIntoView({ behavior: 'smooth', block: 'center' }); return el; };
const press = (id: string) => { const el = see(document.getElementById(id)) as HTMLElement | null; window.setTimeout(() => { el?.focus({ preventScroll: true }); el?.click(); }, 250); };
/** Where a field stands on the page, for a link that asks for one (?field=duration_minutes), such as from a billing check. */
const FACT: Record<string, string> = { type: 'nt-type', service_date: 'nt-date', contact_method: 'nt-method', start_time: 'nt-time', end_time: 'nt-time', duration_minutes: 'nt-time', place_of_service: 'nt-place', episode_id: 'nt-episode', participants: 'nt-who', core_services: 'nt-core' };
const BILLED = ['service_code', 'modifiers', 'units', 'diagnosis_code', 'authorization_id', 'billable'];
function toPart(core: Core | null, key: string) { if (!core || core.isDestroyed) return; let at = -1; core.state.doc.forEach((n, pos) => { if (n.type.name === 'part' && n.attrs.key === key) at = pos; }); if (at >= 0) core.chain().focus(at + 2).scrollIntoView().run(); }

/** The sections of the note, beside the text: a press leads to one. Read from the page itself, so that it lists what stands there. */
function NoteSections({ of }: { of: string }) {
  const [list, setList] = useState<string[]>([]); const heads = () => [...document.querySelectorAll<HTMLElement>('.nt .dc-paper :is(h2, h3)')].filter((h) => h.textContent?.trim());
  useEffect(() => { const t = window.setTimeout(() => setList(heads().map((h) => h.textContent!.trim())), 300); return () => window.clearTimeout(t); }, [of]);
  if (list.length < 2) return null;
  return <Section className="nt-parts" title="Sections"><ul>{list.map((name, at) => <li key={`${name}${at}`}><button type="button" className="pl-fix" onClick={() => heads()[at]?.scrollIntoView({ block: 'start', behavior: 'smooth' })}>{name}</button></li>)}</ul></Section>;
}
function NoteBody({ view, reload, tab, writing, stopped, pen, inside }: { view: NoteView; reload: () => void; tab: string; writing: boolean; /** Why nothing can be written here now. */ stopped?: string; pen: Pen; /** Placed in another page, which has the title and the way back. */ inside?: { sign: boolean } }) {
  const { meta, can } = useMeta(); const { message, modal } = App.useApp(); const navigate = useNavigate(); const refresh = useRefreshClinical(); const today = useToday(); const label = usePickLabel(); const ask = useAsk(); const kept = useKeptWords(); const settings = useClinicalSettings(); const aiOn = useAiButtons();
  const phone = useSize() === 'phone'; const id = view.note.id; const draft = view.note.status === 'draft'; const frozen = view.rules.frozen; const mayEdit = draft && view.can.edit && !frozen; const edit = mayEdit && writing; const work = useNoteDraft({ view, tab, on: edit }); const { note, set, save, saving } = work;
  const [core, setCore] = useState<Core | null>(null); const [asked, setAsked] = useState(false); const [plan, setPlan] = useState(false); const [ideas, setIdeas] = useState<Idea[]>([]); const [suggesting, setSuggesting] = useState(false); const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<'sign' | 'history' | 'refer' | 'reference' | 'billing' | 'privacy' | 'assessment' | 'amend' | 'member-sign' | null>(null); const shut = () => setOpen(null); const picker = useRef<HTMLInputElement>(null);
  const template = view.template && view.note.template_form_id === note.template_form_id ? view.template.definition : null; const content = useMemo<Answers>(() => note.content ?? {}, [note.content]); const evaluation = useFormEvaluation(template ?? undefined, content, { today });
  const goals = useMemberGoals(note.member_id, Boolean(note.member_id)); const templates = useNoteTemplates(); const chart = useChart(edit && note.member_id ? note.member_id : undefined); const phrases = usePhraseKit(note.member_id, core); const corrections = useCorrections(note, () => { refresh(); reload(); }, view.can);
  const signature = useClinical<SignatureCheck>(['note-signature', id, view.note.updated_at], view.note.content_hash ? `/notes/${id}/signature` : null);

  const cosign = useMemo(() => {
    const s = settings.data?.settings; if (s?.cosignRoles.includes(meta.role.key)) return { required: true, reason: 'Notes written in your role need a supervisor’s co-signature.' }; if (meta.membership.preferences?.requires_cosign === true) return { required: true, reason: 'Your notes need a supervisor’s co-signature.' };
    if (s?.cosignNoteTypes.includes(note.type)) return { required: true, reason: 'This type of note needs a co-signature.' }; return { required: false, reason: null };
  }, [settings.data, meta, note.type]);
  const cosigner = cosign.required || note.cosign_requested ? note._labels?.cosigner_id ?? view.supervisor?.name ?? 'A supervisor' : null;

  const problems = useMemo<Problem[]>(() => {
    const list: Problem[] = []; const add = (message: string, go?: () => void, rule?: string) => list.push({ message, go, rule }); if (!draft) return list;
    if (!note.type) add('Note type is required.', () => press('nt-type')); if (!note.service_date) add('Date of service is required.', () => press('nt-date')); if (!note.contact_method) add('Contact method is required.', () => press('nt-method'));
    // The server refuses these too (scheduling/one-visit.ts): a visit that lies ahead is said here, before the password.
    const now = agencyNow(meta.agency.timezone); const on = String(note.service_date ?? '').slice(0, 10); const until = String(note.end_time ?? note.start_time ?? '').slice(0, 5);
    if (on > now.format('YYYY-MM-DD')) add(`The date of service is ${formatDate(on)}, which is still ahead. A note is signed after the contact has taken place.`, () => press('nt-date'));
    else if (on === now.format('YYYY-MM-DD') && until > now.add(5, 'minute').format('HH:mm')) add('The time of the contact is still ahead. Enter when it took place.', () => press('nt-time'));
    if (template) for (const e of evaluation?.errors ?? []) { const inWords = document.querySelector(`[data-part="${partKey(id, `content.${e.field}`)}"]`); add(e.message, () => (inWords ? toPart(core, partKey(id, `content.${e.field}`)) : focusFormField('note', e.field))); }
    const wrote = [note.narrative, note.shared_section].some((v) => typeof v === 'string' && v.trim()) || Object.values(content).some((v) => v !== null && v !== '' && !(Array.isArray(v) && !v.length));
    if (!wrote && !(template && evaluation?.errors.length)) add('Narrative is required.', () => (template ? undefined : toPart(core, partKey(id, 'narrative'))));
    if ([note.narrative, note.member_response, note.plan, ...Object.values(content)].some((v) => typeof v === 'string' && v.includes('***'))) add('Fill in or delete every *** in the text.', () => core?.commands.focus());
    const status = note.encounter_status ?? 'completed'; const minutes = Number(note.duration_minutes ?? 0); const span = note.start_time && note.end_time;
    if (status === 'completed' && note.billable && !(minutes > 0) && !span) add('A billable service needs start and end times.', () => press('nt-time'), 'note.time');
    // An attempt that reached no one can be billed as outreach; the server decides from the agency's outreach note types.
    if (!['completed', 'attempted'].includes(status) && note.billable === true) add('A visit that did not happen cannot be billed.', () => setOpen('billing'), 'note.billable');
    if (note.contact_method === 'in_person' && ['02', '10'].includes(String(note.place_of_service ?? ''))) add('The contact was in person, but the place of service is telehealth.', () => press('nt-place'), 'note.place');
    // What the agency's rules ask for this kind of note.
    const has: Record<string, boolean> = { start_end: Boolean(note.start_time && note.end_time), duration: minutes > 0, method: Boolean(note.contact_method), place: Boolean(note.place_of_service), site: Boolean(note.site_id), participants: Boolean(note.participants), diagnosis: Boolean(note.diagnosis_code), core_service: Boolean(note.core_services?.length), member_response: Boolean(note.member_response || note.responses?.length), plan: Boolean(note.plan || note.next_steps?.some((s) => s.text.trim()) || content.plan), funding: Boolean(note.funding_source_id) };
    const GO: Record<string, () => void> = { start_end: () => press('nt-time'), duration: () => press('nt-time'), method: () => press('nt-method'), place: () => press('nt-place'), participants: () => press('nt-who'), core_service: () => press('nt-core'), member_response: () => press('nt-response'), diagnosis: () => setOpen('billing'), funding: () => setOpen('billing'), plan: () => document.querySelector<HTMLElement>('.nt-steps button')?.click() };
    if (status === 'completed' || status === 'attempted') { // The time is asked for once: the line about a billable service already says it, and start and end give the duration.
      const timeAsked = list.some((p) => p.message === 'A billable service needs start and end times.'); const lacksSpan = view.rules.required.some((r) => r.key === 'start_end') && !has.start_end;
      for (const r of view.rules.required) if (!has[r.key] && !(r.key === 'method' && !note.contact_method) && !((r.key === 'start_end' || r.key === 'duration') && timeAsked) && !(r.key === 'duration' && lacksSpan)) add(`${r.label} is required.`, GO[r.key]); }
    for (const s of note.copied_fields?.sections ?? []) if (!s.confirmed) add(`Confirm what was copied into ${s.label}.`, () => see(document.querySelector('.nt-copied')), 'note.copied');
    if (note.sensitive && !note.restriction_reason) add('Restriction reason is required.', () => setOpen('privacy'), 'note.restriction'); return list;
  }, [note, template, evaluation, content, draft, id, core, view.rules.required, meta.agency.timezone]);
  const needed = useMemo(() => new Set(edit ? [...(!note.service_date ? ['service_date'] : []), ...(!note.contact_method ? ['contact_method'] : []), ...(note.billable && !note.duration_minutes && !(note.start_time && note.end_time) || (view.rules.required.some((r) => r.key === 'start_end') && !(note.start_time && note.end_time)) ? ['time'] : []), ...(view.rules.required.some((r) => r.key === 'core_service') && !note.core_services?.length ? ['core_services'] : []), ...(view.rules.required.some((r) => r.key === 'place') && !note.place_of_service ? ['place_of_service'] : [])] : []), [edit, note, view.rules.required]);

  const [params, setParams] = useSearchParams(); const wanted = params.get('field') ?? '';
  useEffect(() => { if (!wanted || !edit || !core) return undefined; const t = window.setTimeout(() => { params.delete('field'); setParams(params, { replace: true }); if (FACT[wanted]) press(FACT[wanted]); else if (BILLED.includes(wanted)) setOpen('billing'); else toPart(core, partKey(id, wanted)); }, 400); return () => window.clearTimeout(t); }, [wanted, edit, core, id]); // eslint-disable-line react-hooks/exhaustive-deps -- once for each link

  // The page is drawn again when its sections change, not with every letter.
  const comments = view.words.comments; const looks = { edit, template, evaluation, plan, comments: new Set(comments.map((c) => c.id)) };
  const page = noteDoc(note, view.words, looks, edit ? work.typedDoc : () => undefined); const shape = JSON.stringify([(page.content ?? []).map((n) => n.attrs), edit ? work.composed : page]); const value = useMemo(() => page, [shape]); // eslint-disable-line react-hooks/exhaustive-deps

  const openSign = useCallback(() => { setAsked(true); if (problems.length) { window.setTimeout(() => (see(document.querySelector('.pl-next')) as HTMLElement | null)?.focus({ preventScroll: true }), 0); return; } void save().then((ok) => { if (ok) setOpen('sign'); else void message.error('The note isn’t saved yet. See the notice at the top of the page.'); }); }, [problems, save, message]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || !edit) return;
      if (e.key.toLowerCase() === 's') { e.preventDefault(); void save(true).then((ok) => { if (ok) message.success({ content: 'Saved', key: 'cln-saved', duration: 1.5 }); }); }
      if (e.key === 'Enter' && !open) { e.preventDefault(); openSign(); }
    };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, [save, openSign, open, message, edit]);
  // Somebody took the pen. With nothing unsaved this window follows them; otherwise the words stay here until the person has copied them.
  const wrote = useRef(writing); useEffect(() => { const lost = wrote.current && !writing; wrote.current = writing; if (lost && saving.state !== 'saving') { if (!work.waiting()) reload(); else kept(work.unsaved(), () => { work.forget(); reload(); }); } }, [writing]); // eslint-disable-line react-hooks/exhaustive-deps -- only at the moment the pen changes hands

  const done = () => { work.forget(); refresh(); reload(); };
  const changeTemplate = (templateId: string | null) => {
    const go = async () => { if (await save(false, { template_form_id: templateId, ...(templateId ? {} : { content: null }) })) reload(); else message.error('The template could not be changed.'); };
    if (Object.keys(content).length) modal.confirm({ title: 'Change template?', content: 'Sections that the new template does not have are hidden.', okText: 'Change template', onOk: go }); else if (templateId && !template && work.textOf('narrative')) modal.confirm({ title: 'Change template?', content: 'Your narrative moves to the first section of the template.', okText: 'Change template', onOk: go }); else void go();
  };
  const discard = async () => { const reason = await ask({ title: 'Delete draft', label: 'Reason', okText: 'Delete draft', required: true, intro: <p>The draft is removed from your list. It stays in the audit trail with this reason.</p> }); if (!reason) return; try { work.forget(); await act('delete_draft_note', { note_id: id, reason }); message.success('Draft deleted'); refresh(); void navigate('/notes'); } catch (e) { message.error(errorText(e)); } };
  const reopen = async () => { const reason = await ask({ title: 'Reopen note', label: 'Reason', okText: 'Reopen note', required: true }); if (!reason) return; try { await act('reopen_frozen_note', { note_id: id, reason }); message.success('Note reopened'); done(); } catch (e) { message.error(errorText(e)); } };
  const files = async (list: FileList | null) => {
    for (const file of list ?? []) try { const r = await uploadFile('/api/documents/upload', file, { on_duplicate: 'keep_both', object: 'note', record_id: id, member_id: note.member_id, description: `Attached to note ${note.number}` }, () => undefined).done; const d = (r.results ?? [])[0] as { document?: { id: string; name: string }; message?: string } | undefined; if (!d?.document) throw new Error(d?.message ?? 'The file could not be saved.'); set({ attached: [...(attached.current ?? []), { object: 'document', id: d.document.id, label: d.document.name }] }); } catch (e) { message.error(errorText(e)); }
  };
  const attached = useRef(note.attached); useEffect(() => { attached.current = note.attached; });
  const cosignNow = async () => { const comment = await ask({ title: 'Co-sign note', label: 'Comment', okText: 'Co-sign', intro: <p>Signing as {meta.user.name}{meta.membership.credentials ? `, ${meta.membership.credentials}` : ''}.</p> }); if (comment === null) return; setBusy(true); try { await cPost(`/notes/${id}/cosign`, { comment: comment || null }); message.success('Note co-signed'); done(); } catch (e) { message.error(errorText(e)); } finally { setBusy(false); } };
  const sendBack = async () => { const comment = await ask({ title: 'Return note', label: 'What needs to change', okText: 'Return', required: true }); if (!comment) return; setBusy(true); try { await cPost(`/notes/${id}/return`, { comment }); message.success('Note returned'); done(); } catch (e) { message.error(errorText(e)); } finally { setBusy(false); } };

  // What “Write with AI” may read of this note, unsaved words included.
  const around = useCallback(() => Object.fromEntries([...(!template ? [['Narrative', work.textOf('narrative')], ['Member response', work.textOf('member_response')]] : []), ['Plan', work.textOf('plan')], ...Object.entries(content).map(([k, v]) => [k, typeof v === 'string' ? work.textOf(`content.${k}`) : v])].filter((x): x is [string, string] => typeof x[1] === 'string' && x[1].trim() !== '')), [content, template, work]);
  const ticked = () => (note.goal_links ?? []).map((l) => ({ goal_id: l.goal_id, progress_note: l.progress_note ?? null, status: l.status ?? null, progress_pct: l.progress_pct ?? null }));
  const suggest = async () => { setSuggesting(true); try { const r = await act<{ steps: Array<Omit<Idea, 'key'>> }>('suggest_next_steps', { record_id: id, field: 'next_steps', label: 'Next steps', words: (note.next_steps ?? []).map((s) => s.text).join('\n') || null, around: around(), goals: ticked() }); if (r.steps.length) setIdeas(r.steps.map((s) => ({ ...s, key: crypto.randomUUID() }))); else void message.info('No next steps to suggest from this note.'); } catch (e) { message.error(errorText(e)); } finally { setSuggesting(false); } };
  const take = (list: Idea[]) => { set({ next_steps: [...(note.next_steps ?? []), ...list.map((s) => ({ id: crypto.randomUUID(), text: s.text, kind: 'staff' as const, assignee_id: note.author_id, due_date: null }))] }); setIdeas((was) => was.filter((x) => !list.includes(x))); };
  const cards: NoteCard[] = ideas.map((s) => ({ key: s.key, part: 'Next steps', node: <><header><Icon name="ai" /><b>Suggested by AI</b><span>Next steps</span></header><p>{s.from === 'goal' ? 'From a care plan goal' : 'From your note'}</p><p className="dc-quote">“{s.source}” {s.from === 'goal' ? 'Care plan' : 'This note'}</p><div className="dc-do"><Button size="small" onClick={() => take([s])}>Accept</Button><Button size="small" type="text" onClick={() => setIdeas((was) => was.filter((x) => x !== s))}>Reject</Button></div></> }));
  const bar = ideas.length > 0 ? <div className="dc-count pl-bar"><Icon name="ai" /><b>{ideas.length === 1 ? '1 suggestion' : `${ideas.length} suggestions`}</b><span className="pl-bar-from">for the next steps</span><span className="dc-do"><Button size="small" type="text" onClick={() => setIdeas([])}>Reject all</Button><Button size="small" onClick={() => take(ideas)}>Accept all</Button></span></div> : null;

  // Facts from the chart go into the text with the day they were read. They are ordinary words from then on.
  const insert = (title: string, lines: string[]) => {
    if (!core || core.isDestroyed) return; const here = core.state.selection.$from; const inPart = here.depth > 0 && here.node(1).type.name === 'part'; if (!inPart) toPart(core, partKey(id, template ? fieldOf(String(value.content?.find((n) => n.type === 'part')?.attrs?.key ?? '')) : 'narrative'));
    core.chain().focus().insertContent([{ type: 'paragraph', content: [{ type: 'text', text: `${title}, ${formatDate(agencyToday())}`, marks: [{ type: 'bold' }] }] }, { type: 'bulletList', content: (lines.length ? lines : ['None recorded']).map((text) => ({ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })) }, { type: 'paragraph' }]).run();
  };
  const c = chart.data; const vitals = c?.vitals.latest; const joined = (...v: unknown[]) => v.filter(Boolean).map(String).join(' ');
  const vital = vitals ? ([['Blood pressure', vitals.systolic && vitals.diastolic ? `${String(vitals.systolic)}/${String(vitals.diastolic)}` : null], ['Pulse', vitals.pulse], ['Weight', vitals.weight_lb ? `${String(vitals.weight_lb)} lb` : null], ['Temperature', vitals.temperature_f ? `${String(vitals.temperature_f)} °F` : null], ['Oxygen saturation', vitals.oxygen_saturation ? `${String(vitals.oxygen_saturation)}%` : null], ['Blood sugar', vitals.glucose ? `${String(vitals.glucose)} mg/dL` : null], ['A1C', vitals.a1c ? `${String(vitals.a1c)}%` : null]] as Array<[string, unknown]>).filter(([, v]) => v).map(([k, v]) => `${k}: ${String(v)}${vitals.taken_at ? `, ${formatDate(String(vitals.taken_at))}` : ''}`) : [];
  const inserts = [
    ...(!template && !plan && !work.textOf('plan') || (template && !templateHas(template, 'plan') && !plan && !work.textOf('plan')) ? [{ key: 'plan', label: 'Plan section', onClick: () => { setPlan(true); window.setTimeout(() => toPart(core, partKey(id, 'plan')), 100); } }] : []), { key: 'file', label: 'File', onClick: () => picker.current?.click() }, { key: 'form', label: 'Completed assessment', onClick: () => setOpen('assessment') },
    ...(c ? [{ key: 'problems', label: 'Problem list', onClick: () => insert('Problem list', c.problems.active.map((p) => joined(p.code, p.description))) }, { key: 'meds', label: 'Medication list', onClick: () => insert('Medication list', c.medications.active.map((m) => joined(m.name, m.dose, m.frequency))) }, { key: 'scores', label: 'Latest scores', onClick: () => insert('Latest scores', c.screenings.filter((s, i, all) => s.total_score !== null && all.findIndex((x) => x.form_key === s.form_key) === i).map((s) => `${s.form_name}: ${s.total_score}${s.score_band ? `, ${s.score_band}` : ''} (${formatDate(s.administered_on)})`)) }, { key: 'vitals', label: 'Latest vital signs', onClick: () => insert('Latest vital signs', vital) }] : []),
  ];

  const copied = note.copied_fields?.fields ?? []; const written = [...useAssistantAnswers('note', draft ? id : undefined, view.note.updated_at as string)]; const copyMark = `Copied from note ${note.copied_fields?.from_number ?? ''}. Check that it is still right.`;
  const marks: Record<string, ReactNode> = { ...Object.fromEntries((copied.includes('content') ? Object.keys(view.note.content ?? {}) : []).map((k) => [k, copyMark])), ...Object.fromEntries(copied.filter((f) => f !== 'content').map((f) => [f, copyMark])), ...Object.fromEntries(written.map((f) => [f, ASSISTANT_MARK])) };
  const tools: NoteTools = { view, note, edit, set, template, evaluation, showErrors: asked, today, goals: goals.data, marks, ideas, suggesting, stepFocus: null, suggest: aiOn && edit ? () => void suggest() : null, attach: { file: () => picker.current?.click(), assessment: () => setOpen('assessment') }, writer: edit ? { place: 'note', recordId: id, memberId: note.member_id, goals: ticked, around } : null };

  const back = useWayBack(note.member_id ? { to: memberPath(note.member_id), label: 'Member' } : { to: '/notes', label: 'Notes' }, !inside);
  const failed = saving.state === 'error' || saving.state === 'conflict'; const retry = () => { if (saving.state === 'conflict') kept(work.unsaved(), () => { work.forget(); reload(); }); else void save(); };
  const state = saving.state === 'saving' || saving.state === 'dirty' ? 'Saving…' : failed ? <span className="pl-unsaved"><Icon name="warning" />Not saved</span> : saving.state === 'kept' ? `No connection. Saved on this device ${formatClock(saving.at)}` : saving.at ? `Saved ${formatClock(saving.at)}` : null;
  const others = usePenSituation(pen, meta.user.id);
  const situations: Array<Situation | null | false | undefined | ''> = [
    proposedSituation(written.length),
    failed && { tone: 'warn', title: 'Your last changes are not saved', why: `${(saving.error ?? 'Check your connection').replace(/\.$/, '')}. Your words are still on this page.`, action: <Button size="small" onClick={retry}>{saving.state === 'conflict' ? 'Show saved version' : 'Try again'}</Button> },
    signature.data?.signed && signature.data.intact === false && { tone: 'bad', title: 'This note differs from its signed copy', why: 'Tell your privacy officer. The audit trail shows what changed.' },
    draft && note.returned_at && note.return_comment && { tone: 'warn', title: `Returned ${formatDateTime(note.returned_at)}`, why: note.return_comment }, corrections.situation, frozen && { tone: 'warn', title: 'This note is locked', why: frozen.message, action: frozen.canReopen ? <Button size="small" onClick={() => void reopen()}>Reopen</Button> : undefined }, mayEdit && others, mayEdit || !draft || frozen ? null : { tone: 'info', title: 'You can read this draft', why: 'Your role cannot change it.' },
  ];
  const lock = note.status === 'pending_cosign' ? 'Locked when the author signed it.' : ['signed', 'amended'].includes(note.status) ? `Locked when it was signed on ${formatDateTime(note.signed_at)}. Changes are added below the note.` : null; const title = label('note_type', note.type) || 'Note';
  const signTip = stopped ?? (failed ? 'Save the note first' : !view.can.sign ? 'Only the author can sign this note' : !can('notes.sign') && !cosign.required ? 'Your role cannot sign notes' : undefined);
  const sensitive = useSensitiveTags('note', { id, memberId: note.member_id, tags: (note as { sensitive_tags?: string[] | null }).sensitive_tags }, !draft);
  const signatureOf = useMemberSignature('note', id, !draft && Boolean(note.member_id));
  const toSession = async () => { if (!(await save())) return; setBusy(true); try { const r = await act<{ visit_id: string }>('open_note_session', { note_id: id }); navigate(`/visits/${r.visit_id}`); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); } };
  const actions = (
    <>
      {sensitive.dialog}<MoreActions items={[
        ...(phone && !inside ? [{ key: 'number', disabled: true, label: `${note.number}, ${formatDate(note.service_date)}` }, ...(note.member_id ? [{ key: 'member', label: <Link to={memberPath(note.member_id)}>Member's page</Link> }] : []), { type: 'divider' as const }] : []),
        ...(draft ? [] : [{ key: 'reference', label: 'Reference', onClick: () => setOpen('reference') }]), ...(can('feature.print') ? [{ key: 'print', label: <Link to={`/notes/${id}/print`}>{draft ? 'Preview and print' : 'Print'}</Link> }] : []), ...(draft ? [{ key: 'history', label: 'Earlier versions', onClick: () => void (edit ? save() : Promise.resolve(true)).then(() => setOpen('history')) }] : []),
        ...(can('referral_out.create') && note.member_id && draft ? [{ key: 'refer', label: 'Create referral', onClick: () => setOpen('refer') }] : []), ...(signatureOf.mayAsk ? [{ key: 'member-sign', label: 'Ask for member signature', onClick: () => setOpen('member-sign') }] : []), ...sensitive.items, { key: 'record', label: <Link to={`/o/note/${id}`}>Audit trail</Link> },
        ...(corrections.items.length || view.rules.delete.allowed ? [{ type: 'divider' as const }] : []), ...corrections.items, ...(view.rules.delete.allowed ? [{ key: 'delete', danger: true, label: 'Delete draft', onClick: () => void discard() }] : []),
      ]}>{draft ? <>{edit && note.member_id && note.author_id === meta.user.id && !note.group_session_id && !note.visit_id && can('calendar_event.view') && String(note.service_date ?? '').slice(0, 10) === agencyToday() && <Button icon={<Icon name="mic" />} loading={busy} onClick={() => void toSession()}>Record session</Button>}<Button onClick={() => setOpen('reference')}>Reference</Button></> : view.can.cosign && <Button loading={busy} onClick={() => void sendBack()}>Return</Button>}</MoreActions>
      {inside && !inside.sign ? null : draft ? (mayEdit || view.can.sign) && <Button className="nt-foot" type="primary" icon={<Icon name="signature" />} title={signTip} disabled={Boolean(signTip) || !edit} onClick={openSign}>Sign note</Button> : view.can.cosign ? <Button className="nt-foot" type="primary" icon={<Icon name="signature" />} loading={busy} onClick={() => void cosignNow()}>Co-sign</Button> : view.can.amend && <Button className="nt-foot" onClick={() => setOpen('amend')}>Amend note</Button>}
    </>
  );
  const root = { object: 'note', record_id: id }; const formatName = template ? tr(template.title) : templates.data?.forms.find((f) => f.id === note.template_form_id)?.name ?? null;
  const formatPick = edit ? <Dropdown trigger={['click']} menu={{ className: 'nt-menu', selectedKeys: [note.template_form_id ?? '-'], items: [{ key: '-', label: 'No template', onClick: () => changeTemplate(null) }, ...(templates.data?.forms ?? []).map((f) => ({ key: f.id, label: f.name, onClick: () => changeTemplate(f.id) }))] }}><Button type="link" size="small">Change</Button></Dropdown> : undefined;
  const comment = can('note.view') && (edit || !mayEdit);
  return (
    <div className={`pl nt${inside ? ' is-inside' : phone ? ' ss-inside' : ''}${edit && problems.some((x) => x.message === 'Narrative is required.') ? ' nt-no-words' : ''}`}>
      {inside ? <div className="nt-in"><span className="pg-who"><Status tone={noteTone(note)}>{draft && note.returned_at ? 'Returned' : label('note_status', note.status)}</Status>{edit && state && <span className="nt-saved" role="status">{state}</span>}<span>{note.number}, {formatDate(note.service_date)}</span>{note.sensitive && <Status tone="warn">Restricted</Status>}</span><span className="nt-in-do">{actions}</span></div> : (
        <Head title={title} status={<><Status tone={noteTone(note)}>{draft && note.returned_at ? 'Returned' : label('note_status', note.status)}</Status>{edit && state && <span className="nt-saved" role="status">{state}</span>}</>} back={back} actions={actions}
        about={<span className="pg-who"><Kept><b>{String(note._labels?.member_id ?? title)}</b><span>{title}, {formatDate(note.service_date)}</span>{edit && state && <span className="nt-saved">{state}</span>}</Kept>{note.member_id && <><MemberLink id={note.member_id} name={note._labels?.member_id} /><MemberFacts id={note.member_id} /></>}<span className="nt-number">{note.number}, {formatDate(note.service_date)}</span>{note.sensitive && <Status tone="warn">Restricted</Status>}</span>} />
      )}
      <Notice of={situations} />
      {edit && !asked && problems.length > 0 && <p className="nt-stops"><Icon name="warning" /><button type="button" className="pl-fix" onClick={() => { setAsked(true); window.setTimeout(() => document.querySelector('.nt :is(.dc-about, .dc-first)')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 50); }}>{problems.length === 1 ? '1 thing to finish before signing' : `${problems.length} things to finish before signing`}</button></p>}
      {lock && <p className="pl-lock"><Icon name="lock" /><span>{lock}</span></p>}
      <input ref={picker} type="file" multiple hidden aria-hidden tabIndex={-1} onChange={(e) => { void files(e.target.files); e.target.value = ''; }} />
      <NoteToolsContext value={tools}>
        <DocumentEditor quiet
          label="Note" value={value} editable={edit} me={meta.user.name} lang="en" onChange={work.onChange} bar={bar} notes={cards}
          parts={{ slot: [NoteSlot, phrases.extension], mine: (key) => edit && !work.isTheirs(fieldOf(key)), brought: work.start, ready: setCore, insert: inserts }}
          comments={comments.map((x) => ({ id: x.id, by: x.by, at: formatDateTime(x.at), text: x.words, mayResolve: x.mayResolve, replies: x.replies.map((r) => ({ id: r.id, by: r.by, at: formatDateTime(r.at), text: r.words })) }))} onReply={async (cid, words) => { await act('comment_on_document', { ...root, words, reply_to: cid }); refresh(); }} onResolve={async (cid) => { await act('resolve_comment', { ...root, id: cid }); refresh(); }}
          onComment={comment ? async (words, quote, _id, part) => { try { if (edit) await save(); await act('comment_on_document', { ...root, words, quote, part: { object: 'note', id, field: fieldOf(part!.key), doc: part!.doc } }); refresh(); } catch (e) { message.error(errorText(e)); throw e; } } : undefined}
          head={<ConfigProvider componentDisabled={mayEdit && !edit ? true : undefined}><NotePaperHead view={view} note={note} edit={edit} set={set} needed={needed} inside={Boolean(inside)} /></ConfigProvider>} foot={<div className="pl-foot"><NoteSignatures note={note} cosigner={cosigner} member={signatureOf} /><NoteAmendments list={note.amendments} /></div>}
          about={<><NoteSections of={shape} /><NoteNext view={view} note={note} problems={problems} cosigner={cosigner} warnings={work.warnings} asked={asked} billing={work.billing} onBilling={edit ? () => setOpen('billing') : undefined} /><CopiedText view={view} work={work} edit={edit} /><SafetyPlan view={view} /><NoteBilling note={note} billing={work.billing} unconfirmed={draft && note.billable === true && work.billing?.units !== null && !view.rules.units.confirmed} onEdit={edit ? () => setOpen('billing') : undefined} /></>}
          rest={<><Sharing view={view} onDone={done} /><OwnFields object="note" record={note} onSave={edit ? (patch) => set(patch as Partial<NoteRow>) : undefined} /><NoteRest view={view} note={note} edit={edit} assistant={written.filter((f) => HEADER_LABELS[f])} formatName={formatName} onFormat={formatPick} onRestrict={edit && can('phi.sensitive') ? () => setOpen('privacy') : undefined} /></>}
        />
      </NoteToolsContext>
      {phrases.list}{corrections.dialog}
      {draft && <SignDialog open={open === 'sign' && edit} onClose={shut} view={{ ...view, note }} template={template} cosign={cosign} flush={(extra) => save(false, extra)} onSigned={() => { shut(); done(); }} />}
      {/* A need found while writing the note: the referral starts here and keeps a link to this note. */}
      {open === 'refer' && note.member_id && <NewReferralDrawer open onClose={shut} member={{ id: String(note.member_id), name: String(view.note._labels?.member_id ?? '') }} from={{ noteId: id, episodeId: note.episode_id ? String(note.episode_id) : null }} />}
      <VersionsDrawer noteId={id} open={open === 'history'} onClose={shut} canRestore={edit} template={template} onRestored={done} />
      {note.member_id && <ReferenceDrawer open={open === 'reference'} onClose={shut} memberId={note.member_id} noteId={id} />}
      {open === 'billing' && <BillingModal view={view} note={note} set={set} onClose={shut} />}{open === 'privacy' && <PrivacyModal note={note} set={set} onClose={shut} />}{open === 'assessment' && <AttachAssessment note={note} onPick={(a) => set({ attached: [...(note.attached ?? []), a] })} onClose={shut} />}
      {open === 'member-sign' && <AskSignature object="note" recordId={id} signers={signatureOf.state?.signers ?? []} onClose={shut} />}
      <AmendModal open={open === 'amend'} onClose={shut} note={note} onDone={done} />
    </div>
  );
}

/** One note, to read, write and sign: the part that the note's own page and the page of a visit both show, so there is one note and not two.
 *  `inside` leaves out the title and the way back, which the page around it has; `sign: false` also leaves out Sign note, for a page that offers it itself.
 *  It holds from about 600 pixels of width: under that the editor puts what stands beside the text over and under it by itself. */
export function NotePart({ id, inside }: { id: string; inside?: { sign: boolean } }) {
  const query = useNote(id);
  // The editor keeps its own copy while typing. It starts again from the server's copy only when asked to (after signing, restoring a version or
  // changing the template), never because of a background refresh.
  const { meta } = useMeta(); const writes = query.data?.note.status === 'draft' && Boolean(query.data.can.edit); const pen = useDocumentPen('note', id, writes, query.refetch, query.data?.note.updated_at);
  if (query.isLoading) return <Skeleton active paragraph={{ rows: 12 }} />;
  if (query.error || !query.data) return <OrRestricted object="note" id={id} status={query.error}><LoadError page={!inside} error={query.error} onRetry={() => void query.refetch()} /></OrRestricted>;
  const view = query.data;
  return <NoteBody inside={inside} key={`${writes ? pen.copy : `${pen.copy}-read`}`} view={view} reload={pen.restart} tab={pen.pen.tab} writing={writes && pen.pen.state === 'mine'} stopped={penReason(pen.pen, meta.user.id)} pen={pen.pen} />;
}
