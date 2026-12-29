// The head and the foot of the paper of a note. The facts of the contact are changed where they stand; a missing one says so. Signatures are what the
// record proves: who and when. No drawn handwriting stands in for one.
import { useSize } from '../../../ui/size';
import { METHOD_OF_TYPE } from './NewNote';
import { afterOutage } from '../../../platform/AfterOutage';
import { SignatureLines, type useMemberSignature } from '../MemberSignature';
import { Button, Checkbox, Input, InputNumber, Select, Switch } from 'antd';
import { useState, type ReactNode } from 'react';
import { formatDate, formatDateTime, formatTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DateInput, TimeInput } from '../../../platform/FieldInput';
import { Icon } from '../../../ui/Icon';
import { Status } from '../../../ui/Page';
import { useMemberEpisodes } from '../api';
import { usePickLabel } from '../shared';
import { formatMinutes, minutesBetween, type Amendment, type NoteRow, type NoteView, participantsOf } from './data';
import { Picks } from './NoteRules';
import { Chip } from './NoteSlots';

export function timeWords(note: Partial<NoteRow>): string {
  const [a, b] = [note.start_time, note.end_time].map((t) => (t ? formatTime(String(t).slice(0, 5)) : '')); const same = a && b && a.slice(-2) === b.slice(-2); const span = a && b ? `${same ? a.slice(0, -3) : a} to ${b}` : a ? `From ${a}` : b ? `Until ${b}` : ''; return [span, formatMinutes(note.duration_minutes).replace(/ /g, '\u00a0')].filter(Boolean).join(', ');
}
export function NotePaperHead({ view, note, edit, draft, set, needed }: { view: NoteView; note: NoteRow; edit: boolean; /** A draft: its facts stand under the text. */ draft: boolean; set: (patch: Partial<NoteRow>) => void; /** Facts that signing asks for and that are missing. */ needed: Set<string> }) {
  const phone = useSize() === 'phone';
  const { picklist, meta } = useMeta(); const outage = afterOutage(meta, 'note', { ...note }); const label = usePickLabel(); const episodes = useMemberEpisodes(edit ? note.member_id : undefined); const [time, setTime] = useState(false); const [date, setDate] = useState(false); const [who, setWho] = useState(false); const [ecm, setEcm] = useState(false); const [ep, setEp] = useState(false); const [used, setUsed] = useState(false); const [how, setHow] = useState(false);
  const list = (key: string, pick: (v: string) => void, none?: string) => [...(picklist(key)?.options ?? []).filter((o) => o.active !== false).map((o) => ({ key: o.value, label: o.label, onClick: () => pick(o.value) })), ...(none ? [{ type: 'divider' as const }, { key: '-', label: none, onClick: () => pick('') }] : [])];
  const open = (key: string, words: string) => <span className={needed.has(key) ? 'pl-open' : 'pl-none'}>{needed.has(key) && <Icon name="warning" />}{words}</span>;
  const times = (patch: { start_time?: string | null; end_time?: string | null }) => { const minutes = minutesBetween((patch.start_time === undefined ? note.start_time : patch.start_time)?.slice(0, 5), (patch.end_time === undefined ? note.end_time : patch.end_time)?.slice(0, 5)); set({ ...patch, ...(minutes !== null ? { duration_minutes: minutes } : {}) }); };
  /** How long both were connected. It becomes the time of the note only when the author takes it over. */ const f = note.visit_facts; const measured = f?.ended_at && f.start_time && f.end_time && minutesBetween(f.start_time, f.end_time) ? { start: f.start_time, end: f.end_time } : null;
  const expected = minutesBetween(note.start_time?.slice(0, 5), note.end_time?.slice(0, 5)); const wrong = note.start_time && note.end_time && expected === null; const services = note.core_services ?? []; const isEcm = note.episode_id ? view.ecmEpisodes.includes(note.episode_id) : view.ecmEpisodes.length > 0; const h = view.head; const status = note.encounter_status ?? 'completed';
  const episode = episodes.data?.find((e) => e.id === note.episode_id); const caseWords = (e: { _name?: string | null; _labels?: unknown; closed_on?: unknown }) => `${(e._labels as Record<string, string> | undefined)?.program_id ?? 'Case'}, ${e._name ?? ''}${e.closed_on ? ' (closed)' : ''}`;
  const facts: Array<[string, ReactNode] | null> = [
    // While writing on a phone the head just above names the member, the date of birth and the allergies: the paper does not say them again before the first field.
    ...(edit && phone ? [] : [['Member', h.member ?? 'No member'] as [string, ReactNode], h.born ? ['Date of birth', formatDate(h.born)] as [string, ReactNode] : null, h.allergies ? ['Allergies', h.allergies] as [string, ReactNode] : null]),
    ['Date of service', <Chip key="d" id="nt-date" label="Date of service" on={edit} open={date} onOpen={setDate} content={<DateInput open value={note.service_date?.slice(0, 10)} onChange={(v) => { if (v) set({ service_date: v }); setDate(false); }} />}>{note.service_date ? formatDate(note.service_date) : open('service_date', 'Choose the date')}</Chip>],
    !view.rules.logTimes && !note.start_time && !note.duration_minutes ? null : ['Time', <><Chip key="t" id="nt-time" label="Time" on={edit} open={time} onOpen={setTime} content={<div className="nt-times"><label htmlFor="nt-start">Start</label><TimeInput id="nt-start" value={note.start_time?.slice(0, 5)} onChange={(v) => times({ start_time: v })} /><label htmlFor="nt-end">End</label><TimeInput id="nt-end" value={note.end_time?.slice(0, 5)} onChange={(v) => times({ end_time: v })} /><label htmlFor="nt-minutes">Minutes</label><InputNumber id="nt-minutes" className="ss-full" min={0} max={1440} inputMode="numeric" value={note.duration_minutes} onChange={(v) => set({ duration_minutes: v })} />{view.booked && !note.start_time && !note.end_time && <Button size="small" className="nt-booked" onClick={() => times({ start_time: view.booked!.start, end_time: view.booked!.end })}>Use the booked time, {formatTime(view.booked.start)} to {formatTime(view.booked.end)}</Button>}{wrong ? <p className="nt-need"><Icon name="warning" />The end time is before the start time.</p> : expected !== null && note.duration_minutes !== null && note.duration_minutes !== expected && <p className="nt-hint">Start and end give {expected} minutes.</p>}</div>}>{timeWords(note) || open('time', edit ? 'Add the time' : 'Not recorded')}</Chip>{edit && measured && !note.start_time && !note.end_time && !note.duration_minutes && <Button key="m" type="link" size="small" onClick={() => times({ start_time: measured.start, end_time: measured.end })}>Use visit time, {formatTime(measured.start)} to {formatTime(measured.end)}</Button>}</>],
    ['Contact', <Chip key="c" id="nt-method" label="Contact method" on={edit} menu={list('outreach_method', (v) => set({ contact_method: v }))}>{note.contact_method ? label('outreach_method', note.contact_method) : open('contact_method', edit ? 'Choose how' : 'Not recorded')}</Chip>],
    edit || note.place_of_service ? ['Place of service', <Chip key="p" id="nt-place" label="Place of service" on={edit} menu={list('place_of_service', (v) => set({ place_of_service: v || null }), 'No place')}>{note.place_of_service ? label('place_of_service', note.place_of_service) : open('place_of_service', 'Choose the place')}</Chip>] : null,
    note.mobile_team || (edit && ['in_person', 'street'].includes(note.contact_method ?? '')) ? ['Mobile team', <Chip key="m" id="nt-mobile" label="Mobile team" on={edit} menu={[{ key: 'yes', label: 'Went to the member', onClick: () => set({ mobile_team: true, ...(note.place_of_service ? {} : { place_of_service: '15' }) }) }, { key: 'no', label: 'No', onClick: () => set({ mobile_team: false }) }]}>{note.mobile_team ? 'Went to the member' : 'No'}</Chip>] : null,
    edit || status !== 'completed' ? ['Outcome', <Chip key="o" id="nt-outcome" label="Encounter status" on={edit} menu={list('encounter_status', (v) => set({ encounter_status: v, ...(v !== 'completed' ? { billable: false } : {}) }))}>{label('encounter_status', status)}</Chip>] : null,
    edit || note.participants || note.member_present === false ? ['Participants', <Chip key="w" id="nt-who" label="Participants" on={edit} open={who} onOpen={setWho} content={<div className="nt-who"><label><Switch size="small" checked={note.member_present !== false} onChange={(v) => set({ member_present: v })} />Member present</label><label htmlFor="nt-participants">Others</label><Input id="nt-participants" maxLength={500} autoComplete="off" value={note.participants ?? ''} onChange={(e) => set({ participants: e.target.value || null })} onPressEnter={() => setWho(false)} /></div>}>{participantsOf(note)}</Chip>] : null,
    note.episode_id || (edit && (episodes.data?.length ?? 0) > 0) ? ['Case', <Chip key="e" id="nt-episode" label="Case" on={edit} open={ep} onOpen={setEp} content={<Select className="ss-full" allowClear defaultOpen autoFocus loading={episodes.isLoading} value={note.episode_id ?? undefined} onChange={(v) => { set({ episode_id: v ?? null }); setEp(false); }} options={(episodes.data ?? []).map((e) => ({ value: e.id, label: caseWords(e) }))} />}>{episode ? episode._name : note._labels?.episode_id ?? open('episode_id', 'Choose the case')}</Chip>] : null,
    (note.type && view.note.member_id && edit) || note.interventions?.length ? ['Interventions', <Chip key="i" id="nt-used" label="Interventions used" on={edit} open={used} onOpen={setUsed} content={<Picks list="clinical_intervention" value={note.interventions ?? []} onChange={(v) => set({ interventions: v })} />}>{note.interventions?.length ? note.interventions.map((v) => label('clinical_intervention', v)).join(', ') : open('interventions', 'Choose what you did')}</Chip>] : null,
    (note.type && view.note.member_id && edit) || note.responses?.length ? ['Response', <Chip key="r" id="nt-response" label="How the member responded" on={edit} open={how} onOpen={setHow} content={<Picks list="member_response_type" value={note.responses ?? []} onChange={(v) => set({ responses: v })} />}>{note.responses?.length ? note.responses.map((v) => label('member_response_type', v)).join(', ') : open('member_response', 'Select the member’s response')}</Chip>] : null,
    isEcm || services.length ? ['ECM core services', <Chip key="s" id="nt-core" label="ECM core services" on={edit} open={ecm} onOpen={setEcm} content={<Checkbox.Group className="nt-checks" value={services} onChange={(v) => set({ core_services: v as string[] })} options={(picklist('ecm_core_service')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} />}>{services.length ? services.map((s) => label('ecm_core_service', s)).join(', ') : open('core_services', edit ? 'Choose what it was' : 'Not recorded')}</Chip>] : null,
  ];
  const marks = <>
    {outage && <p className="nt-late"><Status tone="info">Entered after outage</Status>Outage {formatDateTime(outage.from)} to {formatDateTime(outage.to)}. Entered {formatDateTime(note.entered_at)}</p>}
    {note.late_entry && <p className="nt-late"><Status tone="warn">Late entry</Status>Entered {formatDateTime(note.entered_at)}{note.late_entry_reason ? `. Reason: ${note.late_entry_reason}` : ''}</p>}
  </>;
  return (
    // While the note is written, the page's head names it and the facts stand after the text (NoteDetails.tsx): the paper begins with the words.
    edit || draft ? (outage || note.late_entry ? <header className="pl-letter nt-writing">{marks}</header> : null) : <header className="pl-letter">
      <p className="pl-letterhead"><b>{h.agency}</b><span>{h.program}</span></p>
      <div className="pl-title nt-title"><Chip id="nt-type" label="Note type" on={edit} menu={list('note_type', (v) => { const m = METHOD_OF_TYPE[v]; set({ type: v, ...(m && !note.contact_method ? { contact_method: m.method } : {}), ...(m?.place && !note.place_of_service ? { place_of_service: m.place } : {}) }); })}>{label('note_type', note.type) || 'Note'}</Chip></div>
      <dl>{facts.filter((f): f is [string, ReactNode] => Boolean(f)).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {marks}
    </header>
  );
}

const withCredentials = (name: string | null | undefined, credentials: string | null | undefined) => `${name ?? ''}${credentials ? `, ${credentials}` : ''}`;
const asWhat = (meaning: string | null | undefined) => (meaning ? ` as ${meaning}` : '');
export function NoteSignatures({ note, cosigner, member }: { note: NoteRow; /** Who will co-sign, while nobody has. */ cosigner: string | null; member?: ReturnType<typeof useMemberSignature> }) {
  const { personName, meta } = useMeta(); if (note.status === 'closed_unsigned') return null; const signed = Boolean(note.signed_at); const mine = note.author_id === meta.user.id; const waiting = note.status === 'pending_cosign';
  return (
    <section className="pl-signatures">
      <h2>Signatures</h2>
      <div>
        <div className={signed ? 'is-signed' : undefined}><b>{signed ? withCredentials(note.signer_name, note.signature_credentials) : withCredentials(personName(note.author_id), mine ? meta.membership.credentials : null)}</b><span>Author</span><span>{signed ? `Signed ${formatDateTime(note.signed_at)}${asWhat(note.signed_as)}` : 'Not signed'}</span></div>
        {(note.cosigned_at || waiting || cosigner) && <div className={note.cosigned_at ? 'is-signed' : undefined}><b>{note.cosigned_at ? withCredentials(note.cosigner_name, note.cosigner_credentials) : note._labels?.cosigner_id ?? cosigner ?? 'A supervisor'}</b><span>Co-signature</span><span>{note.cosigned_at ? `Signed ${formatDateTime(note.cosigned_at)}${asWhat(note.cosigned_as)}` : waiting ? 'Waiting' : 'After the author'}</span>{note.cosign_comment && <span>{note.cosign_comment}</span>}</div>}
        {member?.state && <SignatureLines lines={member.state.lines} may={member.state.may} />}
      </div>
    </section>
  );
}
export function NoteAmendments({ list }: { list: Amendment[] | null | undefined }) {
  if (!list?.length) return null;
  return <section className="nt-amended"><h2>Added after signing</h2>{list.map((a) => <article key={a.id}><p><b>{a.kind === 'addendum' ? 'Addendum' : 'Amendment'}</b> <span>{withCredentials(a.by_name, a.credentials)}, {formatDateTime(a.at)}</span></p><p className="cl-pre l-any l-pre">{a.text}</p><p><span>Reason: {a.reason}</span></p></article>)}</section>;
}
