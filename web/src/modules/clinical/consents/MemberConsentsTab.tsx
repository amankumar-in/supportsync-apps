// The papers of a member: what is missing or ends soon with the one button that solves it, what was asked and is not back, the consents in plain words, what may be shared, and what was
// shared with whom. The files stand under it (documents/files/RecordFiles.tsx). Precedents, looked at on Mobbin on 2026-12-28: Deel (documents to complete on top), Gusto (a person's papers as rows).
import { useQueryClient } from '@tanstack/react-query';
import { App, Button, Drawer, Form, Input, Skeleton } from 'antd';
import { useState } from 'react';
import { useAsked } from '../../../lib/asked';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { PlaceActions } from '../../../platform/Places';
import { Band, Rows, type RowItem } from '../../../ui/Cards';
import { Choose } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { MoreActions, Nothing, Panel, Status } from '../../../ui/Page';
import { act } from '../../cards/data';
import { useConsentOptions } from '../../consents/data';
import { SendConsents } from '../../consents/SendConsents';
import { WithdrawElectronic } from '../../consents/WithdrawElectronic';
import { errorText as docError, printDocument } from '../../documents/api';
import { ShareDialog } from '../../documents/files/Share';
import { Term } from '../../help/PlaceHelp';
import { Ask } from '../../programs/Ask';
import { useToday } from '../api';
import { LoadError } from '../shared';
import { ConsentDetail } from './ConsentDetail';
import { EndDialog, RevokeDialog } from './ConsentDialogs';
import { ConsentWizard } from './ConsentWizard';
import { PERMISSION_LABEL, useConsentPanel, type ConsentPanel, type ConsentRow } from './data';
import { Limits, NewLimit } from './Limits';
import { DisclosureLog, NewDisclosureDrawer, type DisclosurePreset } from './DisclosureLog';
import { MissingPapers, unsigned, WaitingPapers } from './MissingPapers';
import { ShareCheckTool } from './ShareCheck';
import { ConsentStatus, isLive, PermissionAnswer, untilWords, useAllows, useConsentName } from './words';
import '../../../styles/member-papers.css';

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

function Papers({ panel, upload, called }: { panel: ConsentPanel; upload: () => void; /** How the member is called. */ called: string }) {
  const { can, option } = useMeta(); const { message } = App.useApp(); const today = useToday(); const client = useQueryClient(); const id = panel.member.id; const allows = useAllows(); const nameOf = useConsentName(); const options = useConsentOptions(id).data;
  const canCreate = can('consent.create'); const canEdit = can('consent.edit'); const canSend = canCreate && can('signature_request.create');
  const [asking, stopAsking, askNow] = useAsked('consent');
  const [wizard, setWizard] = useState<{ type: string | null } | null>(null); const [sending, setSending] = useState<{ type: string | null } | null>(null); const [withdrawing, setWithdrawing] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null); const [revoking, setRevoking] = useState<ConsentRow | null>(null); const [ending, setEnding] = useState<ConsentRow | null>(null); const [pair, setPair] = useState<Pair | null>(null);
  const [copying, setCopying] = useState<ConsentRow | null>(null); const [checking, setChecking] = useState(false); const [limiting, setLimiting] = useState(false); const [disclosure, setDisclosure] = useState<DisclosurePreset | null | false>(false); const [older, setOlder] = useState(false);
  const waiting = options?.waiting ?? []; const asked = new Set((options?.forms ?? []).filter((f) => f.waiting).flatMap((f) => f.types)); const missing = unsigned(panel, options?.forms ?? []); 
  /** What one press can send: the forms the agency's program expects, that are ready to be sent. The window opens with exactly these ticked. */
  const sendable = (options?.forms ?? []).filter((f) => f.expected && !f.on_file && !f.waiting && ready(f));
  /** Whoever may send asks for a signature; whoever may only record writes down a paper that was signed. The agreement to electronic papers is never sent, because it comes before them. */
  const ask = canCreate ? (type: string | null) => (canSend && type !== 'electronic_records' ? setSending({ type }) : setWizard({ type })) : undefined;
  const live = panel.consents.filter(isLive); const past = panel.consents.filter((c) => !isLive(c)); const open = panel.consents.find((c) => c.id === openId) ?? null; const band = Boolean(canSend && sendable.length && options && !options.nobody);
  const print = (c: ConsentRow) => void printDocument(c.document_id!, 'Printing a signed consent').catch((e) => void message.error(docError(e)));
  const row = (c: ConsentRow): RowItem => ({
    key: c.id, icon: isLive(c) ? 'signature' : 'history', tone: c.status === 'active' ? 'good' : c.status === 'expiring' ? 'warn' : 'none', title: nameOf(c.type), onClick: () => setOpenId(c.id),
    note: <>{allows(c)}{panel.sud_notes[c.id] && <strong className="mpp-warn"> {panel.sud_notes[c.id]}</strong>}{c.signed_on && <span className="mpp-line">Signed {formatDate(c.signed_on)}{c.signer_name ? ` by ${c.signer_name}` : ''}</span>}</>,
    end: c.status === 'active' ? untilWords(c, today) : c.status === 'expiring' ? <Status tone="warn">{untilWords(c, today)}</Status> : <ConsentStatus value={c.status} />,
    actions: <MoreActions label={`More actions for ${nameOf(c.type)}`} items={[
      { key: 'open', label: 'Read it', onClick: () => setOpenId(c.id) }, ...(ask && !asked.has(c.type) ? [{ key: 'again', label: isLive(c) ? 'Renew' : 'Ask again', onClick: () => ask(c.type) }] : []),
      ...(c.document_id && can('feature.print') ? [{ key: 'print', label: 'Print', onClick: () => print(c) }] : []), ...(c.document_id && can('document.edit') ? [{ key: 'copy', label: 'Send a copy', onClick: () => setCopying(c) }] : []),
      ...(canEdit && isLive(c) ? [{ type: 'divider' as const }, { key: 'end', label: 'End consent', onClick: () => setEnding(c) }, { key: 'revoke', label: 'Record revocation', danger: true, onClick: () => setRevoking(c) }] : []),
    ]} />,
  });
  const ascmi = panel.consents.find((c) => c.id === panel.ascmi.id); const releases = live.filter((c) => c.type === 'release_of_information');
  const signers = options ? (options.member_only ? options.signers.filter((s) => s.kind === 'member') : options.signers) : [];
  const kept = !panel.ascmi.id && panel.ascmi.status === 'active';
  return (
    <div className="plc-stack">
      <PlaceActions>
        {can('document.create') && <Button icon={<Icon name="upload" />} onClick={upload}>Upload</Button>}
        {canCreate && !band && <Button data-saves type="primary" icon={<Icon name="signature" />} onClick={askNow}>{canSend ? 'Ask for a signature' : 'Record a signed paper'}</Button>}
        <MoreActions label="More actions for documents" items={[
          ...(canCreate && band ? [{ key: 'ask', label: 'Ask for another signature', onClick: askNow }] : []),
          ...(canCreate && canSend ? [{ key: 'paper', label: 'Record a signed paper', onClick: () => setWizard({ type: null }) }] : []), { key: 'check', label: 'Check what may be shared', onClick: () => setChecking(true) },
          ...(can('records_request.create') ? [{ key: 'limit', label: 'Record a request to limit sharing', onClick: () => setLimiting(true) }] : []),
          ...(can('disclosure.create') ? [{ key: 'log', label: 'Log a disclosure', onClick: () => setDisclosure(null) }] : []),
          ...(canEdit && panel.consents.some((c) => c.type === 'electronic_records' && c.signed_on && isLive(c)) ? [{ key: 'withdraw', label: 'Record that the member wants paper', onClick: () => setWithdrawing(true) }] : []),
        ]} />
      </PlaceActions>
      {band && <Band mark={<Icon name="signature" size={24} />} title={sendable.length === 1 ? `Not signed yet: ${sendable[0]!.name}` : `${sendable.length} papers can be signed now`} actions={<Button data-saves type="primary" onClick={() => setSending({ type: null })}>{sendable.length === 1 ? 'Ask for the signature' : 'Ask for all of them'}</Button>}>{`${called} can sign ${sendable.length === 1 ? 'it' : 'them in one go'}: here with you, from a private link, or on paper.`}</Band>}
      <MissingPapers panel={panel} today={today} missing={missing} asked={asked} onAsk={ask} blocked={(type) => { const f = canSend ? options?.forms.find((x) => x.types.includes(type)) : undefined; return f && !ready(f) ? { form: f.key, blanks: f.languages.english.blanks } : null; }} onRecord={canCreate ? (type) => setWizard({ type }) : undefined} />
      <WaitingPapers memberId={id} waiting={waiting} />

      <Panel className="mpp-rows" title="Consents" count={panel.consents.length || undefined}>
        {live.length > 0 ? <Rows label="Consents in effect" items={live.map(row)} /> : <Nothing title={past.length ? 'No consent is in effect.' : `${called} has not signed a consent yet.`} action={ask && !panel.consents.length ? <Button data-saves onClick={() => setWizard({ type: null })}>Record a signed paper</Button> : undefined} />}
        {past.length > 0 && <><Button type="link" className="mpp-all" aria-expanded={older} onClick={() => setOlder(!older)}>{older ? 'Hide the older ones' : `Show ${past.length} older ${past.length === 1 ? 'one' : 'ones'}`}</Button>{older && <Rows label="Older consents" items={past.map(row)} />}</>}
        {(panel.restricted ?? []).length > 0 && <Rows label="Restricted consents" items={panel.restricted!.map((c, i) => ({ key: `r${i}`, icon: 'lock', tone: 'warn', title: 'Restricted consent', note: `${c.signed_on ? `Signed ${formatDate(c.signed_on)}. ` : c.declined_on ? `Declined ${formatDate(c.declined_on)}. ` : ''}${c.ended_on ? `Ended ${formatDate(c.ended_on)}. ` : c.expires_on ? `Until ${formatDate(c.expires_on)}. ` : 'No end date. '}Ask someone who can open it before you share information or offer a new form.`, end: <ConsentStatus value={c.status} /> }))} />}
      </Panel>

      {(panel.medications ?? []).length > 0 && <Panel title="Medication authorizations" count={panel.medications!.length}><Medications rows={panel.medications!} /></Panel>}

      <Panel className="mpp-rows" title="What may be shared" extra={<Button type="link" onClick={() => setChecking(true)}>Check before you share</Button>}>
        <Limits limits={panel.limits} />
        {ascmi?.choices ? <p className="mpp-intro">What {called} said on the <Term of="ascmi" /> form, signed {formatDate(ascmi.signed_on)}:</p> : <p className="mpp-intro">{kept ? panel.ascmi.message : <>Without an <Term of="ascmi" /> form or a <Term of="release">release of information</Term>, ask first what the law allows: press Check before you share.</>}</p>}
        {ascmi?.choices && <Rows label="Answers on the ASCMI form" items={Object.entries(ascmi.choices).map(([k, v]) => ({ key: k, title: PERMISSION_LABEL[k] ?? k, end: <PermissionAnswer value={panel.ascmi.status === 'revoked' ? 'No (revoked)' : isLive(ascmi) ? v : `${v}, not in effect`} /> }))} />}
        <Rows label="Sharing" items={[
          ...releases.map((c): RowItem => ({ key: c.id, icon: 'referrals', tone: 'good', title: c.recipient_name ?? 'Release of information', note: `Release of ${(c.categories ?? []).map((k) => (option('disclosure_category', k)?.label ?? k).toLowerCase()).join(', ')}`, end: untilWords(c, today), onClick: () => setOpenId(c.id) })),
          ...(panel.programs ?? []).map((p): RowItem => ({ key: `${p.a.id}${p.b.id}`, icon: 'swap', tone: p.basis ? 'good' : 'warn', title: `${p.a.name} and ${p.b.name}`, note: p.basis ? `${BASES.find((b) => b.value === p.basis)?.label}: ${p.detail ?? ''}${p.by ? `. ${p.by}, ${formatDate(p.at)}` : ''}` : 'Two programs of this agency. Why may one read what the other wrote?', end: p.basis ? undefined : <Status tone="warn">Not recorded</Status>, ...(canCreate ? { onClick: () => setPair(p) } : {}) })),
          ...(options ? [{ key: 'signers', icon: 'person' as const, tone: options.nobody ? 'warn' as const : 'none' as const, title: 'Who may sign', note: options.nobody ?? <>{signers.map((s) => <span key={s.contact_id ?? 'member'} className="mpp-line">{s.basis ?? `${s.kind === 'helper' ? `${s.name}: cannot sign. ` : ''}${s.blocked ?? ''}`}</span>)}{options.member_only && <span className="mpp-line">{options.member_only}</span>}</> }] : []),
        ]} />
      </Panel>
      <DisclosureLog memberId={id} memberName={panel.member.name} onNew={() => setDisclosure(null)} />

      <Drawer title={open ? nameOf(open.type) : ''} open={Boolean(open)} onClose={() => setOpenId(null)} size={640} rootClassName="clc-drawer">
        {open && <ConsentDetail note={panel.sud_notes[open.id]} consent={open} today={today} canEdit={canEdit} onRevoke={() => setRevoking(open)} onEnd={() => setEnding(open)} onAgain={ask && !asked.has(open.type) ? () => { setOpenId(null); ask(open.type); } : undefined}
          paper={open.document_id ? <>{can('feature.print') && <Button icon={<Icon name="print" />} onClick={() => print(open)}>Print</Button>}{can('document.edit') && <Button icon={<Icon name="send" />} onClick={() => { setOpenId(null); setCopying(open); }}>Send a copy</Button>}</> : undefined} />}
      </Drawer>
      <Drawer title="Check what may be shared" open={checking} onClose={() => setChecking(false)} size={640} destroyOnHidden><ShareCheckTool memberId={id} onLog={(q) => { setChecking(false); setDisclosure(q); }} onAsk={ask ? () => { setChecking(false); ask(null); } : undefined} /></Drawer>
      {withdrawing && <WithdrawElectronic memberId={id} name={panel.member.name} onClose={() => setWithdrawing(false)} />}
      {(sending || (asking && canSend)) && <SendConsents memberId={id} preset={sending?.type ?? null} onClose={() => { setSending(null); stopAsking(); void client.invalidateQueries({ queryKey: ['consent-options', id] }); }} />}
      <ConsentWizard open={Boolean(wizard) || (asking && canCreate && !canSend)} onClose={() => { setWizard(null); if (asking) stopAsking(); }} panel={panel} presetType={wizard?.type} next={missing.map((m) => m.type)} onNext={(type) => { setWizard(null); if (asking) stopAsking(); ask?.(type); }} onOpen={(made) => { setWizard(null); if (asking) stopAsking(); setOpenId(made); }} />
      <RevokeDialog consent={revoking} onClose={() => setRevoking(null)} />
      <EndDialog consent={ending} onClose={() => setEnding(null)} />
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
