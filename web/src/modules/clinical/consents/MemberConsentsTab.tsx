// The Documents page of a member as drawn (design/member-pages, documents): what the member has to sign with the one button that gets it, what else the file still needs, the files, and beside
// them the consents with how each stands. What may be shared and what was shared stand behind the dots of the page. Precedents, looked at on Mobbin on 2026-12-28: Deel (documents to complete
// on top), Gusto (a person's papers as rows).
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Drawer, Form, Input, Skeleton } from 'antd';
import { Link, useNavigate } from 'react-router';
import { useState } from 'react';
import { api } from '../../../lib/api';
import { useAsked } from '../../../lib/asked';
import { agencyToday, dueWords, formatDate } from '../../../lib/format';
import { handOver } from '../../../lib/handed';
import { useRecords } from '../../../lib/records';
import { useMeta } from '../../../lib/meta';
import { DateInput } from '../../../platform/FieldInput';
import type { RecordRow } from '../../../lib/types';
import { PlaceActions } from '../../../platform/Places';
import { Rows, type RowItem } from '../../../ui/Cards';
import { Choose } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { MoreActions, Panel, Status } from '../../../ui/Page';
import { useSize } from '../../../ui/size';
import { act } from '../../cards/data';
import { useConsentOptions, type WaitingConsent } from '../../consents/data';
import { PaperSignature } from '../../consents/PaperSignature';
import { SendConsents } from '../../consents/SendConsents';
import { WithdrawElectronic } from '../../consents/WithdrawElectronic';
import { errorText as docError, printDocument } from '../../documents/api';
import { AskMember } from '../../documents/files/AskMember';
import { useChecklist } from '../../documents/files/data';
import { fileName, Sheet, shortDay } from '../../documents/files/MemberFiles';
import { RecordFiles } from '../../documents/files/RecordFiles';
import { ShareDialog } from '../../documents/files/Share';
import { Term } from '../../help/PlaceHelp';
import { Ask } from '../../programs/Ask';
import { useToday } from '../api';
import { LoadError } from '../shared';
import { ConsentDetail } from './ConsentDetail';
import { EndDialog, RevokeDialog } from './ConsentDialogs';
import { ConsentWizard } from './ConsentWizard';
import { isAscmiType, PERMISSION_LABEL, useConsentPanel, type ConsentPanel, type ConsentRow } from './data';
import { Limits, NewLimit } from './Limits';
import { DisclosureLog, NewDisclosureDrawer, type DisclosurePreset } from './DisclosureLog';
import { ShareCheckTool } from './ShareCheck';
import { ALLOWS, isLive, PermissionAnswer, untilWords, useConsentName } from './words';
import '../../../styles/member-papers.css';
import '../../../styles/documents-member.css';

const BASES = [{ value: 'member_consent', label: 'The member’s signed consent' }, { value: 'care', label: 'Treatment and care coordination' }, { value: 'member_request', label: 'The member asked for it' }, { value: 'law', label: 'A law or court order' }, { value: 'other', label: 'Another basis' }];
type Pair = NonNullable<ConsentPanel['programs']>[number];
/** Two programs of this agency, one member: why may one read what the other wrote? */
function PairDialog({ memberId, pair, onClose }: { memberId: string; pair: Pair; onClose: () => void }) {
  return (
    <Ask title={`Basis for sharing: ${pair.a.name} and ${pair.b.name}`} ok="Save basis" done="Basis saved" onClose={onClose} initial={{ basis: pair.basis ?? undefined, detail: pair.detail ?? undefined }}
      run={(v) => act('record_program_sharing', { member_id: memberId, program_a: pair.a.id, program_b: pair.b.id, basis: v.basis, detail: v.detail })}>
      <Form.Item name="basis" label="Basis" rules={[{ required: true, message: 'Basis is required.' }]}><Choose options={BASES} /></Form.Item>
      <Form.Item name="detail" label="What it rests on" extra="The form and its date, or who decided it. Ask your lawyer which bases your agency may use." rules={[{ required: true, whitespace: true, message: 'Say what it rests on.' }]}><Input.TextArea rows={2} maxLength={500} /></Form.Item>
    </Ask>
  );
}

/** Which papers of the agency's list nobody signed and nobody was asked for yet. */
const unsigned = (panel: ConsentPanel, forms: Array<{ types: string[]; waiting: WaitingConsent | null }>) => {
  const asked = new Set(forms.filter((f) => f.waiting).flatMap((f) => f.types)); return panel.checklist.filter((i) => !['active', 'expiring', 'declined'].includes(i.status) && !asked.has(i.type));
};

/** Whether a form can be sent in one language at least: a form with blanks that the agency did not fill in cannot. */
const ready = (f: { languages: Record<string, { problem: string | null }> }) => Object.values(f.languages).some((l) => !l.problem);

export function MemberConsentsTab({ member }: { member?: RecordRow }) {
  const { can } = useMeta(); const id = member ? String(member.id) : undefined; const see = can('consent.view');
  const query = useConsentPanel(see ? id : undefined); const [, , upload] = useAsked('file');
  if (!member || !id || !see) return null;
  // The place's buttons stand at once; the papers arrive after them.
  if (query.isLoading) return <><PlaceActions>{can('document.create') && <Button icon={<Icon name="upload" />} onClick={upload}>Upload</Button>}</PlaceActions><Skeleton active paragraph={{ rows: 6 }} /></>;
  if (query.error || !query.data) return <LoadError error={query.error} onRetry={() => void query.refetch()} />;
  return <Papers panel={query.data} upload={upload} called={String(member.preferred_name || member.first_name || 'the member')} />;
}

/** A short name of a kind of consent, as it stands in the list beside the files. */
const SHORT: Record<string, string> = { privacy_notice: 'Privacy notice', services: 'Services', telehealth_video: 'Video visits', telehealth_audio: 'Phone visits', text_messaging: 'Text messages', electronic_records: 'Electronic papers', recording: 'Recording', ai_assistance: 'Help from AI', photo: 'Photos', medication_history: 'Medicine history', part2_own: 'Substance use records' };

interface Todo { id: string; kind: string; title: string; due_on: string | null; status: string }

function Papers({ panel, upload, called }: { panel: ConsentPanel; upload: () => void; /** How the member is called. */ called: string }) {
  const { can, option } = useMeta(); const { message } = App.useApp(); const today = useToday(); const client = useQueryClient(); const id = panel.member.id; const nameOf = useConsentName(); const options = useConsentOptions(id).data;
  const phone = useSize() === 'phone'; const navigate = useNavigate();
  const canCreate = can('consent.create'); const canEdit = can('consent.edit'); const canSend = canCreate && can('signature_request.create'); const manage = can('signature_request.edit') || can('signature_request.create');
  const [asking, stopAsking, askNow] = useAsked('consent');
  const [wizard, setWizard] = useState<{ type: string | null } | null>(null); const [sending, setSending] = useState<{ type: string | null } | null>(null); const [withdrawing, setWithdrawing] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null); const [revoking, setRevoking] = useState<ConsentRow | null>(null); const [ending, setEnding] = useState<ConsentRow | null>(null); const [pair, setPair] = useState<Pair | null>(null);
  const [copying, setCopying] = useState<ConsentRow | null>(null); const [checking, setChecking] = useState(false); const [limiting, setLimiting] = useState(false); const [disclosure, setDisclosure] = useState<DisclosurePreset | null | false>(false); const [older, setOlder] = useState(false);
  const [sharing, setSharing] = useState<'may' | 'was' | null>(null); const [allFiles, setAllFiles] = useState(false); const [wanted, setWanted] = useState<string | null>(null); const [paper, setPaper] = useState<WaitingConsent | { id: string; signer_id: string } | null>(null); const [busy, setBusy] = useState<string | null>(null);
  const waiting = options?.waiting ?? []; const asked = new Set((options?.forms ?? []).filter((f) => f.waiting).flatMap((f) => f.types)); const missing = unsigned(panel, options?.forms ?? []);
  /** Whoever may send asks for a signature; whoever may only record writes down a paper that was signed. The agreement to electronic papers is never sent, because it comes before them. */
  const sendsIt = (type: string | null) => canSend && type !== 'electronic_records';
  const ask = canCreate ? (type: string | null) => (sendsIt(type) ? setSending({ type }) : setWizard({ type })) : undefined;
  const live = panel.consents.filter(isLive); const past = panel.consents.filter((c) => !isLive(c)); const open = panel.consents.find((c) => c.id === openId) ?? null;
  const print = (c: ConsentRow) => void printDocument(c.document_id!, 'Printing a signed consent').catch((e) => void message.error(docError(e)));
  const run = async (key: string, task: () => Promise<unknown>, ok?: string) => { setBusy(key); try { await task(); if (ok) void message.success(ok); } catch (e) { void message.error(docError(e)); } finally { setBusy(null); } };

  // Everything that waits for a signature: consent forms and any other paper that was sent to be signed.
  const requests = useRecords('signature_request', { filters: [{ field: 'member_id', op: 'eq', value: id }, { field: 'status', op: 'in', value: ['sent', 'viewed', 'partly_signed'] }], sort: [{ field: 'sent_at', dir: 'asc' }], pageSize: 50 }, can('signature_request.view')).data?.records ?? [];
  const sent = [...waiting.map((w) => ({ id: w.id, title: w.title, sent_at: w.sent_at, w: w as WaitingConsent | null })), ...requests.filter((r) => !waiting.some((w) => w.id === r.id)).map((r) => ({ id: r.id, title: String(r.title ?? r._name), sent_at: r.sent_at ? String(r.sent_at) : null, w: null as WaitingConsent | null }))];
  /** Why a signature is needed and by when, where somebody said so. */
  const needOf = (rid: string) => { const r = requests.find((x) => x.id === rid); return { reason: r?.needed_reason ? String(r.needed_reason) : null, by: r?.needed_by ? String(r.needed_by).slice(0, 10) : null }; };
  const [when, setWhen] = useState<string | null>(null);
  const here = (rid: string) => void run(rid, async () => { handOver((await act<{ sign_path: string }>('open_signing_in_person', { request_id: rid })).sign_path); });
  /** The one solid button of the page: the first paper that can be signed here. */
  const first = sent.find((s) => !s.w?.wants_paper)?.id;
  const stuck = (type: string) => { const f = canSend ? options?.forms.find((x) => x.types.includes(type)) : undefined; return f && !ready(f) ? f.key : null; };
  const needed = [...(panel.ascmi.status !== 'active' && panel.ascmi.status !== 'expiring' && !asked.has('ascmi_ab133') && !asked.has('ascmi_non_ab133') ? [{ type: 'ascmi_ab133' }] : []), ...missing.filter((i) => !isAscmiType(i.type))];
  // Only what can be signed now stands under "has to sign"; a form that still has blanks stands with the consents, as not signed.
  const signable = ask ? needed.filter((i) => !stuck(i.type)) : []; const toSign = sent.length + signable.length > 0;

  // What else the file still needs: files the program asks for, files the member was asked to send, and what else is out of order.
  const listed = useChecklist(can('document.view') ? { object: 'member', id, label: panel.member.name } : undefined).data ?? []; const mayAskFile = can('document.create');
  const todos = useQuery({ queryKey: ['member-app', id, 'asked'], queryFn: () => api<{ todos: Todo[] }>(`/api/members/${id}/portal`), enabled: can('document.view') && can('member.view'), retry: false }).data?.todos ?? [];
  const sentFor = todos.filter((t) => t.kind === 'upload' && ['open', 'returned', 'call_requested', 'reported'].includes(t.status)); const late = (t: Todo) => Boolean(t.due_on && t.due_on < agencyToday());
  const also: RowItem[] = [
    ...sentFor.map((t): RowItem => ({ key: t.id, title: t.title, note: `Asked from ${called}${t.due_on ? `, due ${shortDay(t.due_on)}` : ''}`, to: `/o/member/${id}?tab=person&sub=member-app`, end: <Status tone={t.status === 'reported' ? 'good' : late(t) ? 'bad' : 'warn'}>{t.status === 'reported' ? 'Sent, not checked yet' : t.status === 'call_requested' ? 'Asked for a call' : t.status === 'returned' ? 'Returned to the member' : late(t) ? 'Late' : 'Waiting for the member'}</Status> })),
    ...listed.filter((f) => f.state !== 'present').map((f): RowItem => ({ key: `file-${f.id}`, title: f.label, note: f.help ?? undefined, end: f.state === 'missing' ? undefined : <Status tone={f.state === 'expiring' ? 'warn' : 'bad'}>{f.state === 'expiring' ? `Ends ${formatDate(f.document?.expires_on)}` : `Ended ${formatDate(f.document?.expires_on)}`}</Status>, actions: mayAskFile ? <Button onClick={() => setWanted(f.label)}>Ask for it</Button> : undefined })),
    ...(panel.plain ?? []).map((p): RowItem => ({ key: `plain-${p.number}`, title: `${p.name} was signed without its choices`, note: `${p.signed_on ? `Signed ${formatDate(p.signed_on)}. ` : ''}No consent is on record`, actions: ask ? <Button onClick={() => ask(p.type)}>Ask again</Button> : undefined })),
    ...(panel.medications ?? []).filter((m) => m.state === 'expired').map((m): RowItem => ({ key: `med-${m.id}`, title: `Authorization for ${m.medication}`, note: option('med_authorization', m.authorization)?.label, end: <Status tone="bad">Expired{m.expires ? ` ${formatDate(m.expires)}` : ''}</Status>, to: `/medications/orders/${m.id}` })),
  ];

  const ascmi = panel.consents.find((c) => c.id === panel.ascmi.id); const releases = live.filter((c) => c.type === 'release_of_information');
  const signers = options ? (options.member_only ? options.signers.filter((s) => s.kind === 'member') : options.signers) : [];
  const kept = !panel.ascmi.id && panel.ascmi.status === 'active';
  const short = (c: { type: string; recipient_name?: string | null }) => (c.type === 'release_of_information' ? (c.recipient_name ? `Sharing with ${c.recipient_name}` : 'Release of information') : isAscmiType(c.type) ? 'Data sharing' : SHORT[c.type] ?? nameOf(c.type));
  const given = (c: ConsentRow) => (c.signed_on ? `${c.type === 'privacy_notice' ? 'Given' : 'Signed'} ${shortDay(c.signed_on)}` : c.declined_on ? `Declined ${shortDay(c.declined_on)}` : 'On file');
  interface Line { key: string; name: string; words: string; tone: 'good' | 'warn' | 'none'; open?: () => void }
  const liveLine = (c: ConsentRow): Line => ({ key: c.id, name: short(c), words: c.status === 'expiring' && c.expires_on ? `Ends ${formatDate(c.expires_on)}` : given(c), tone: c.status === 'active' && !c.declined ? 'good' : 'warn', open: () => setOpenId(c.id) });
  /** The kind of consent that a waiting paper is, so that it has one name here and among the consents. */
  const typeOf = (w: WaitingConsent | null) => (w ? options?.forms.find((f) => f.waiting?.id === w.id)?.types[0] ?? null : null);
  const beingSigned = new Set(sent.map((x) => typeOf(x.w)).filter((t): t is string => Boolean(t))); const sameKind = (a: string, b: string) => a === b || (isAscmiType(a) && isAscmiType(b));
  const inEffect = (type: string | null) => (type ? live.find((c) => sameKind(c.type, type)) : undefined);
  const lines: Line[] = [
    // A consent that is being signed again stands once, in the card above, with the day the one in effect ends.
    ...live.filter((c) => ![...beingSigned].some((t) => inEffect(t)?.id === c.id)).map(liveLine),
    ...needed.filter((i) => !signable.includes(i) && !panel.consents.some((c) => isLive(c) && c.type === i.type)).map((i): Line => { const form = stuck(i.type); return { key: i.type, name: short(i), words: form ? `Not signed. ${can('setup.customize') ? 'The form has blanks to fill in first' : 'An administrator fills in the form first'}` : 'Not signed', tone: 'warn', open: form && can('setup.customize') ? () => void navigate(`/admin/consent-forms/${form}?fill=english`) : undefined }; }),
    ...(panel.restricted ?? []).map((c, n): Line => ({ key: `r${n}`, name: 'Restricted consent', words: `${c.signed_on ? `Signed ${shortDay(c.signed_on)}` : c.declined_on ? `Declined ${shortDay(c.declined_on)}` : option('consent_status', c.status)?.label ?? c.status}${c.ended_on ? `, ended ${shortDay(c.ended_on)}` : c.expires_on ? `, until ${shortDay(c.expires_on)}` : ''}`, tone: 'none' })),
  ];
  const oldLines = past.map((c): Line => ({ key: c.id, name: short(c), words: `${option('consent_status', c.status)?.label ?? c.status}${c.signed_on ? `, signed ${shortDay(c.signed_on)}` : ''}`, tone: 'none', open: () => setOpenId(c.id) }));
  const line = (l: Line) => (
    <li key={l.key}>
      <button type="button" disabled={!l.open} onClick={l.open}>
        <span className={`dm-mark is-${l.tone}`} aria-hidden>{l.tone === 'good' ? <Icon name="check" size={12} /> : l.tone === 'warn' ? '!' : <Icon name="lock" size={12} />}</span>
        <span className="dm-said"><b>{l.name}</b><small className={l.tone === 'warn' ? 'is-warn' : undefined}>{l.words}</small></span>
        {l.open && <Icon name="right" size={16} />}
      </button>
    </li>
  );
  const sign = (s: (typeof sent)[number]) => {
    const wants = s.w?.wants_paper; const why = wants ? 'Wants to sign on paper' : s.w?.staff_explain_needed ? 'Wants it explained first' : null;
    const need = needOf(s.id); const due = dueWords(need.by, agencyToday()); const kind = typeOf(s.w); const held = inEffect(kind);
    const other = s.w && s.w.signer_name !== options?.signers.find((x) => x.kind === 'member')?.name ? `${s.w.signer_name} signs` : null;
    const rest = [need.reason, held?.expires_on ? `The one in effect ends ${shortDay(held.expires_on)}` : null, !need.by && !need.reason && s.sent_at ? `Waiting since ${shortDay(s.sent_at)}` : null, other].filter(Boolean).join('. ');
    return (
      <li key={s.id}>
        <Sheet />
        <span className="dm-said"><b><Link to={`/documents/signing/${s.id}`}>{kind ? short({ type: kind }) : fileName(s.title)}</Link></b><small>{need.by && <strong className={due.look ? 'dm-due is-now' : due.words === 'Tomorrow' ? 'dm-due is-now' : 'dm-due'}>{due.look === 'is-late' ? due.words : `Due ${due.words === 'Today' || due.words === 'Tomorrow' ? due.words.toLowerCase() : due.words}`}</strong>}{need.by && rest ? ' · ' : ''}{rest}{why && <strong className="mpp-warn"> {why}</strong>}</small></span>
        {manage && (wants && s.w ? <Button data-saves onClick={() => setPaper(s.w)}>{phone ? 'Record' : 'Record paper signature'}</Button> : <Button data-saves type={s.id === first ? 'primary' : 'default'} loading={busy === s.id} onClick={() => here(s.id)}>{phone ? 'Sign' : 'Sign on this device'}</Button>)}
        {manage && <MoreActions label={`More for ${s.title}`} items={[
          ...(wants ? [{ key: 'screen', label: 'Sign on this device', onClick: () => here(s.id) }] : [{ key: 'remind', label: 'Send reminder', onClick: () => void run(s.id, () => api(`/api/esign/requests/${s.id}/remind`, { json: {} }), 'Reminder sent') }, ...(s.w ? [{ key: 'paper', label: 'Record paper signature', onClick: () => setPaper(s.w) }] : [])]),
          ...(can('signature_request.edit') && requests.some((r) => r.id === s.id) ? [{ key: 'when', label: 'When it is needed', onClick: () => setWhen(s.id) }] : []),
          ...(held ? [{ key: 'held', label: 'Open the consent in effect', onClick: () => setOpenId(held.id) }] : []),
          ...(s.w && can('feature.print') ? [{ key: 'print', label: 'Print', onClick: () => void run(s.id, () => printDocument(s.w!.document_id)) }] : []),
        ]} />}
      </li>
    );
  };
  const want = (i: { type: string }) => {
    const name = short(i);
    const words = i.type === 'ascmi_ab133' ? (panel.ascmi.status === 'revoked' ? 'Taken back. Every yes on it now counts as no' : 'Needed before protected information is shared') : ALLOWS[i.type];
    return (
      <li key={i.type}>
        <Sheet />
        <span className="dm-said"><b>{name}</b><small>{words}</small></span>
        {ask && <Button data-saves onClick={() => ask(i.type)}>{sendsIt(i.type) ? (phone ? 'Send' : 'Send link') : 'Record'}</Button>}
        {canCreate && <MoreActions label={`More for ${name}`} items={[{ key: 'paper', label: 'Record a signed paper', onClick: () => setWizard({ type: i.type }) }]} />}
      </li>
    );
  };

  return (
    <div className="dm-record">
      <PlaceActions>
        {can('document.create') && <Button icon={<Icon name={phone ? 'plus' : 'upload'} />} onClick={upload}>Upload</Button>}
        <MoreActions label="More actions for documents" items={[
          ...(canCreate ? [{ key: 'ask', label: canSend ? 'Ask for a signature' : 'Record a signed paper', onClick: askNow }] : []),
          ...(canCreate && canSend ? [{ key: 'paper', label: 'Record a signed paper', onClick: () => setWizard({ type: null }) }] : []),
          { key: 'may', label: 'What may be shared', onClick: () => setSharing('may') },
          ...(can('disclosure.view') ? [{ key: 'was', label: 'What was shared, and with whom', onClick: () => setSharing('was') }] : []),
          { key: 'check', label: 'Check what may be shared', onClick: () => setChecking(true) },
          ...(can('records_request.create') ? [{ key: 'limit', label: 'Record a request to limit sharing', onClick: () => setLimiting(true) }] : []),
          ...(can('disclosure.create') ? [{ key: 'log', label: 'Log a disclosure', onClick: () => setDisclosure(null) }] : []),
          ...(can('document.view') ? [{ key: 'files', label: 'All files, folders and filters', onClick: () => setAllFiles(true) }] : []),
          ...(canEdit && panel.consents.some((c) => c.type === 'electronic_records' && c.signed_on && isLive(c)) ? [{ key: 'withdraw', label: 'Record that the member wants paper', onClick: () => setWithdrawing(true) }] : []),
        ]} />
      </PlaceActions>
      <div className="dm-main">
        <Limits limits={panel.limits} />
        {toSign && (
          <section className="pg-panel dm-card" aria-label={`${called} has to sign`}>
            <h2>{called} has to sign</h2>
            <ul className="dm-sign">{sent.map(sign)}{signable.map(want)}</ul>
          </section>
        )}
        {also.length > 0 && <Panel title="Also needed"><Rows label="Also needed" items={also} /></Panel>}
        {can('document.view') && <RecordFiles object="member" id={id} label={panel.member.name} drawn />}
      </div>
      <aside className="dm-side" aria-label="Consents">
        <section className="pg-panel dm-card">
          <h2>Consents</h2>
          {!lines.length && <p className="dm-none">{past.length ? 'No consent is in effect' : `${called} has not signed a consent yet`}</p>}
          <ul className="dm-consents">{lines.map(line)}{older && oldLines.map(line)}</ul>
          {oldLines.length > 0 && <Button className="dm-more" aria-expanded={older} onClick={() => setOlder(!older)}>{older ? 'Hide older' : `Show ${oldLines.length} older`}</Button>}
        </section>
        {(panel.medications ?? []).length > 0 && <Panel title="Medication authorizations"><Medications rows={panel.medications!} /></Panel>}
      </aside>

      <Drawer title="What may be shared" open={sharing === 'may'} onClose={() => setSharing(null)} size={640}>
        {ascmi?.choices ? <p className="mpp-intro">What {called} said on the <Term of="ascmi" /> form, signed {formatDate(ascmi.signed_on)}:</p> : <p className="mpp-intro">{kept ? panel.ascmi.message : <>Without an <Term of="ascmi" /> form or a <Term of="release">release of information</Term>, ask first what the law allows: press Check what may be shared.</>}</p>}
        {Object.entries(panel.sud_notes).map(([k, v]) => <p key={k} className="mpp-intro"><strong className="mpp-warn">{v}</strong></p>)}
        {ascmi?.choices && <Rows label="Answers on the ASCMI form" items={Object.entries(ascmi.choices).map(([k, v]) => ({ key: k, title: PERMISSION_LABEL[k] ?? k, end: <PermissionAnswer value={panel.ascmi.status === 'revoked' ? 'No (revoked)' : isLive(ascmi) ? v : `${v}, not in effect`} /> }))} />}
        <Rows label="Sharing" items={[
          ...releases.map((c): RowItem => ({ key: c.id, icon: 'referrals', tone: 'good', title: c.recipient_name ?? 'Release of information', note: `Release of ${(c.categories ?? []).map((k) => (option('disclosure_category', k)?.label ?? k).toLowerCase()).join(', ')}`, end: untilWords(c, today), onClick: () => setOpenId(c.id) })),
          ...(panel.programs ?? []).map((p): RowItem => ({ key: `${p.a.id}${p.b.id}`, icon: 'swap', tone: p.basis ? 'good' : 'warn', title: `${p.a.name} and ${p.b.name}`, note: p.basis ? `${BASES.find((b) => b.value === p.basis)?.label}: ${p.detail ?? ''}${p.by ? `. ${p.by}, ${formatDate(p.at)}` : ''}` : 'Two programs of this agency. Why may one read what the other wrote?', end: p.basis ? undefined : <Status tone="warn">Not recorded</Status>, ...(canCreate ? { onClick: () => setPair(p) } : {}) })),
          ...(options ? [{ key: 'signers', icon: 'person' as const, tone: options.nobody ? 'warn' as const : 'none' as const, title: 'Who may sign', note: options.nobody ?? <>{signers.map((s) => <span key={s.contact_id ?? 'member'} className="mpp-line">{s.basis ?? `${s.kind === 'helper' ? `${s.name}: cannot sign. ` : ''}${s.blocked ?? ''}`}</span>)}{options.member_only && <span className="mpp-line">{options.member_only}</span>}</> }] : []),
        ]} />
      </Drawer>
      <Drawer title="What was shared" open={sharing === 'was'} onClose={() => setSharing(null)} size={640} destroyOnHidden><DisclosureLog memberId={id} memberName={panel.member.name} onNew={() => setDisclosure(null)} /></Drawer>
      <Drawer title="All files" open={allFiles} onClose={() => setAllFiles(false)} size={960} destroyOnHidden><RecordFiles object="member" id={id} label={panel.member.name} full /></Drawer>
      <Drawer title={open ? nameOf(open.type) : ''} open={Boolean(open)} onClose={() => setOpenId(null)} size={640} rootClassName="clc-drawer">
        {open && <ConsentDetail note={panel.sud_notes[open.id]} consent={open} today={today} canEdit={canEdit} onRevoke={() => setRevoking(open)} onEnd={() => setEnding(open)} onAgain={ask && !asked.has(open.type) ? () => { setOpenId(null); ask(open.type); } : undefined}
          paper={open.document_id ? <>{can('feature.print') && <Button icon={<Icon name="print" />} onClick={() => print(open)}>Print</Button>}{can('document.edit') && <Button icon={<Icon name="send" />} onClick={() => { setOpenId(null); setCopying(open); }}>Send a copy</Button>}</> : undefined} />}
      </Drawer>
      <Drawer title="Check what may be shared" open={checking} onClose={() => setChecking(false)} size={640} destroyOnHidden><ShareCheckTool memberId={id} onLog={(q) => { setChecking(false); setDisclosure(q); }} onAsk={ask ? () => { setChecking(false); ask(null); } : undefined} /></Drawer>
      {wanted !== null && <AskMember member={id} wanted={wanted} onClose={() => setWanted(null)} />}
      {paper && <PaperSignature requestId={paper.id} signerId={paper.signer_id} onClose={() => setPaper(null)} />}
      {withdrawing && <WithdrawElectronic memberId={id} name={panel.member.name} onClose={() => setWithdrawing(false)} />}
      {(sending || (asking && canSend)) && <SendConsents memberId={id} preset={sending?.type ?? null} onClose={() => { setSending(null); stopAsking(); void client.invalidateQueries({ queryKey: ['consent-options', id] }); }} />}
      <ConsentWizard open={Boolean(wizard) || (asking && canCreate && !canSend)} onClose={() => { setWizard(null); if (asking) stopAsking(); }} panel={panel} presetType={wizard?.type} next={missing.map((m) => m.type)} onNext={(type) => { setWizard(null); if (asking) stopAsking(); ask?.(type); }} onOpen={(made) => { setWizard(null); if (asking) stopAsking(); setOpenId(made); }} />
      <RevokeDialog consent={revoking} onClose={() => setRevoking(null)} />
      <EndDialog consent={ending} onClose={() => setEnding(null)} />
      {when && (
        <Ask title="When it is needed" ok="Save" done="Saved" onClose={() => setWhen(null)} initial={{ needed_reason: needOf(when).reason ?? undefined, needed_by: needOf(when).by ?? undefined }}
          run={(v) => api(`/api/o/signature_request/${when}`, { method: 'PATCH', json: { needed_reason: String(v.needed_reason ?? '').trim() || null, needed_by: v.needed_by ?? null } })}>
          <Form.Item name="needed_reason" label="Why it is needed"><Input maxLength={200} placeholder="Needed before the visit" /></Form.Item>
          <Form.Item name="needed_by" label="Needed by"><DateInput /></Form.Item>
        </Ask>
      )}
      {pair && <PairDialog memberId={id} pair={pair} onClose={() => setPair(null)} />}
      {limiting && <NewLimit memberId={id} memberName={panel.member.name} onClose={() => setLimiting(false)} />}
      {copying && <ShareDialog target={{ type: 'file', id: copying.document_id!, name: `${nameOf(copying.type)}, signed copy` }} onClose={() => setCopying(null)} />}
      <NewDisclosureDrawer open={disclosure !== false} onClose={() => setDisclosure(false)} memberId={id} preset={disclosure || null} />
    </div>
  );
}

/** Who authorized a child's psychotropic medication, and until when. The order itself is worked in Medications. */
function Medications({ rows }: { rows: NonNullable<ConsentPanel['medications']> }) {
  const { option } = useMeta();
  return <Rows items={rows.map((r) => ({ key: r.id, icon: 'pill', tone: r.state === 'active' ? 'good' : 'none', title: r.medication, to: `/medications/orders/${r.id}`, note: `${option('med_authorization', r.authorization)?.label ?? r.authorization}${r.on ? `, ${formatDate(r.on)}` : ''}. ${r.expires ? `Until ${formatDate(r.expires)}` : 'No end date'}. ${r.document_id ? 'The document is on file.' : 'No document is on file.'}`,
    end: r.state === 'expired' ? <Status tone="bad">Expired</Status> : r.state === 'stopped' ? <Status tone="none">Order stopped</Status> : <Status tone="good">In effect</Status>, actions: r.document_id ? <a href={`/documents?doc=${r.document_id}`} target="_blank" rel="noreferrer">Document</a> : undefined }))} />;
}
