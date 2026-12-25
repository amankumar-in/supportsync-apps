// Parts of the note editor: labelled fields, goals addressed, billing, the sign dialog, version history,
// the reference side panel and the amendment dialog.
import { AddAuthorization } from '../../members/AddAuthorization';
import { afterOutage } from '../../../platform/AfterOutage';
import { WriteWithAi } from '../../ai/WriteWithAi';
import { RollbackOutlined } from '@ant-design/icons';
import type { JSONContent } from '@tiptap/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, AutoComplete, type AutoCompleteProps, Button, Checkbox, Collapse, Drawer, Empty, Form, Input, InputNumber, List, Modal, Progress, Radio, Skeleton, Switch, Tabs, Tag, Typography } from 'antd';
import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { Link } from 'react-router';
import { api } from '../../../lib/api';
import { formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { LookupInput, UserInput } from '../../../platform/FieldInput';
import { cGet, cPost, errorText, useChart, useClinical } from '../api';
import type { FormDefinition } from '../forms-eval';
import { Icon } from '../../../ui/Icon';
import { act } from '../../cards/data';
import { useRecords } from '../../../lib/records';
import { Status } from '../../../ui/Page';
import { Blank, Loadable, PickTag, usePickLabel } from '../shared';
import { HEADER_LABELS, useMemberGoals, type NoteRow, type NoteRules, type NoteVersion, type NoteView } from './data';
import { NoteDocument, timeRange } from './NoteParts';

/** One labelled input. `mark` is shown under it (for carried-forward values). */
export function Field({ label, id, children, mark, hint, wide, required, ai }: { label: string; id?: string; children: ReactNode; mark?: ReactNode; hint?: ReactNode; wide?: boolean; required?: boolean; /** Puts “Write with AI” on the label row. */ ai?: Omit<ComponentProps<typeof WriteWithAi>, 'label' | 'name' | 'children'> }) {
  const head = <label className="cln-field-label" htmlFor={id}>{label}{required && <span className="cl-ff-req" aria-hidden> *</span>}</label>;
  return (
    <div className={`cln-field${wide ? ' cln-field-wide' : ''}`}>
      {ai ? <WriteWithAi {...ai} name={label} label={head}>{children}</WriteWithAi> : <>{head}{children}</>}
      {hint && <div className="cln-field-hint">{hint}</div>}
      {mark && <div className="cl-ff-mark">{mark}</div>}
    </div>
  );
}

// ----- Billing -----
interface FavoriteCode { code: string; description: string | null; billable: boolean; problem: string | null; mine: boolean; agency: boolean }
/** The member's own problems first, with their status and onset, then favorites, then the whole code list. Precedent: Epic's visit diagnosis picker. */
export function DiagnosisInput({ value, onChange, id, disabled, memberId }: { memberId: string; value: string | null; onChange: (code: string | null) => void; id: string; disabled?: boolean }) {
  const { can } = useMeta(); const [search, setSearch] = useState('');
  const label = usePickLabel(); const { message } = App.useApp(); const client = useQueryClient(); const key = ['clinical', 'favorite-diagnoses'];
  const favorites = useQuery({ queryKey: key, enabled: !disabled, staleTime: 5 * 60_000, queryFn: () => act<{ codes: FavoriteCode[] }>('list_favorite_diagnoses', {}) }).data?.codes ?? [];
  const problems = useRecords('diagnosis', { filters: [{ field: 'member_id', op: 'eq', value: memberId }, { field: 'status', op: 'eq', value: 'active' }], pageSize: 50 }, !disabled && can('diagnosis.view')).data?.records ?? [];
  const mine = favorites.some((f) => f.code === value && f.mine);
  const star = async () => { try { client.setQueryData(key, await act('set_favorite_diagnosis', { code: value, favorite: !mine })); } catch (e) { void message.error(errorText(e)); } };
  const own = [...problems].filter((p) => p.code).sort((a, b) => Number(b.is_primary === true) - Number(a.is_primary === true) || Number(a.rank ?? 99) - Number(b.rank ?? 99));
  const query = useQuery({ queryKey: ['clinical', 'icd10', search], enabled: search.trim().length >= 2, staleTime: 60_000, retry: false, queryFn: () => cGet<{ results: Array<{ code: string; description: string; billable: boolean }>; source: string }>(`/icd10?q=${encodeURIComponent(search.trim())}&limit=20`) });
  const line = (code: string, words: ReactNode, tags?: ReactNode) => ({ value: code, label: <span className="cln-icd"><strong>{code}</strong> {words} {tags}</span> }); const typed = search.trim().length >= 2;
  const options: AutoCompleteProps['options'] = typed ? (query.data?.results ?? []).map((r) => line(r.code, r.description, !r.billable && <Status tone="warn">Not billable</Status>)) : [
    ...(own.length ? [{ label: 'Problem list', options: own.map((p) => line(String(p.code), String(p.description ?? ''), <span className="cln-icd-facts">{[p.is_primary ? 'Primary' : null, label('diagnosis_status', p.status), p.onset_date ? `since ${formatDate(p.onset_date)}` : null].filter(Boolean).join(', ')}</span>)) }] : []),
    ...(favorites.length ? [{ label: 'Favorites', options: favorites.filter((f) => !own.some((p) => p.code === f.code)).map((f) => line(f.code, f.description, f.problem && <Status tone="warn">Not billable</Status>)) }] : []),
  ];
  return (
    <div className="cln-dx">
      <AutoComplete id={id} disabled={disabled} className="ss-full" allowClear value={value ?? ''} placeholder="Search diagnosis code" options={options} popupMatchSelectWidth={false}
        onSearch={setSearch} onChange={(v) => onChange(v ? String(v).toUpperCase() : null)} onSelect={() => setSearch('')} notFoundContent={typed && !query.isFetching ? 'No matching codes' : null} />
      {value && !disabled && /^[A-Z]\d/.test(value) && <Button type="text" aria-label={mine ? `Take ${value} off your favorites` : `Add ${value} to your favorites`} aria-pressed={mine} icon={<Icon name="star" />} className={mine ? 'cln-star is-on' : 'cln-star'} onClick={() => void star()} />}
    </div>
  );
}

export function BillingSection({ note, set, disabled, marks, codes: offered, units: counted }: { /** The codes this payer, program and author may use. */ codes?: NoteRules['codes']; units?: NoteRules['units']; note: NoteRow; set: (patch: Partial<NoteRow>) => void; disabled?: boolean; marks: Record<string, ReactNode> }) {
  const status = note.encounter_status ?? 'completed';
  const notHappened = !['completed', 'attempted'].includes(status);
  const attempt = status === 'attempted';
  // The codes to offer: for Community Supports, only the contracted service's rows.
  const where = note.episode_id ? `episode_id=${note.episode_id}` : note.program_id ? `program_id=${note.program_id}` : '';
  const day = String(note.service_date ?? '').slice(0, 10);
  const codes = useQuery({
    queryKey: ['billing', 'code-options', where, day], enabled: !offered && note.billable === true && /^\d{4}-\d{2}-\d{2}$/.test(day), staleTime: 5 * 60_000,
    queryFn: () => api<{ restricted: boolean; note: string | null; options: Array<{ code: string; modifiers: string[]; name: string; unit: string; amount_required: boolean }> }>(`/api/billing/code-options?date=${day}${where ? `&${where}` : ''}`),
  });
  return (
    <div className="cl-stack-sm">
      <div className="cln-switch-row">
        <Switch id="cln-billable" disabled={disabled} checked={note.billable === true} onChange={(v) => set({ billable: v })} />
        <label htmlFor="cln-billable">Billable</label>
      </div>
      {notHappened && note.billable && <Alert type="warning" showIcon title="Billing is not allowed when Encounter status is not Completed or Attempted." />}
      {attempt && note.billable && <Alert type="info" showIcon title="Billed as an outreach attempt" description={note.type === 'outreach' ? 'Billed as outreach with modifier U8.' : 'An attempt can be billed only as outreach. Use an outreach note or turn off Billable.'} />}
      {note.billable && (
        <div className="cln-grid">
          <Field label="Procedure code" id="cln-code" mark={marks.service_code} hint={offered?.note ?? codes.data?.note ?? undefined}>
            <AutoComplete id="cln-code" className="ss-full" disabled={disabled} maxLength={10} value={note.service_code ?? ''} popupMatchSelectWidth={420}
              options={(offered ? offered.options.map((o) => ({ ...o, unit: '' })) : codes.data?.options ?? []).filter((o) => !note.service_code || `${o.code} ${o.name}`.toLowerCase().includes(note.service_code.toLowerCase())).map((o) => ({ value: `${o.code}|${o.modifiers.join(' ')}`, label: <span><strong>{[o.code, ...o.modifiers].join(' ')}</strong> {o.name}{o.unit ? `, ${o.unit}` : ''}</span> }))}
              onSelect={(v) => { const [code, modifiers] = String(v).split('|'); set({ service_code: code || null, modifiers: modifiers || null }); }}
              onChange={(v) => { if (!String(v).includes('|')) set({ service_code: String(v).toUpperCase() || null }); }} />
          </Field>
          <Field label="Modifiers" id="cln-mod" mark={marks.modifiers}><Input id="cln-mod" disabled={disabled} maxLength={20} value={note.modifiers ?? ''} onChange={(e) => set({ modifiers: e.target.value.toUpperCase() || null })} /></Field>
          <Field label="Units" id="cln-units" hint={counted?.label}><InputNumber id="cln-units" className="ss-full" disabled={disabled} min={0} max={999} value={note.units} onChange={(v) => set({ units: v })} /></Field>
          <Field label="Diagnosis code (ICD-10)" id="cln-dx" mark={marks.diagnosis_code}><DiagnosisInput id="cln-dx" memberId={note.member_id} disabled={disabled} value={note.diagnosis_code} onChange={(v) => set({ diagnosis_code: v })} /></Field>
          <Field label="Authorization" id="cln-auth" wide>
            <LookupInput key={note.authorization_id ?? 'none'} id="cln-auth" disabled={disabled} object="authorization" filters={[{ field: 'member_id', op: 'eq', value: note.member_id }]} initialLabel={note._labels?.authorization_id} value={note.authorization_id ?? undefined} onChange={(v) => set({ authorization_id: v ?? null })} placeholder="Search authorizations" />
            {!disabled && !note.authorization_id && <AddAuthorization memberId={note.member_id} />}
          </Field>
        </div>
      )}
    </div>
  );
}

// ----- Signing -----
/** Reads the note once more, then signs it. What is missing is said beside the page, before this opens. */
export function SignDialog({ open, onClose, view, template, cosign, flush, onSigned }: {
  open: boolean; onClose: () => void; view: NoteView; template: FormDefinition | null; cosign: { required: boolean; reason: string | null }; flush: (extra?: Partial<NoteRow>) => Promise<boolean>; onSigned: () => void;
}) {
  const { meta, can } = useMeta(); const { message } = App.useApp(); const note = view.note; const outage = afterOutage(meta, 'note', { ...note }); const copied = note.copied_fields?.fields ?? []; const steps = (note.next_steps ?? []).filter((s) => s.text.trim()).length;
  const [attest, setAttest] = useState(false); const [reviewed, setReviewed] = useState(false); const [askCosign, setAskCosign] = useState(note.cosign_requested === true); const [cosignerId, setCosignerId] = useState<string | null>(null); const [lateReason, setLateReason] = useState(note.late_entry_reason ?? (outage ? `System outage from ${formatDateTime(outage.from)} to ${formatDateTime(outage.to)}` : '')); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const [was, setWas] = useState(open); if (was !== open) { setWas(open); if (open) { setAttest(false); setReviewed(false); setError(null); } }
  const willCosign = cosign.required || askCosign; const chosen = cosignerId ?? note.cosigner_id ?? view.supervisor?.id ?? null; const mayNotSign = !can('notes.sign') && !willCosign;
  const ready = attest && (Boolean(note.copied_fields?.sections?.length) || !copied.length || reviewed) && (!note.late_entry || lateReason.trim().length >= 3) && !mayNotSign;
  const sign = async () => {
    setBusy(true); setError(null);
    try {
      if (!(await flush(askCosign !== (note.cosign_requested === true) && !cosign.required ? { cosign_requested: askCosign } : undefined))) { setError('Your changes could not be saved. The note was not signed.'); return; }
      const r = await cPost<{ steps: number; cosign: { required: boolean; cosigner: { name: string } | null } }>(`/notes/${note.id}/sign`, { cosignerId: willCosign ? chosen : null, lateEntryReason: note.late_entry ? lateReason.trim() : null });
      message.success([r.cosign.required ? `Signed and sent to ${r.cosign.cosigner?.name ?? 'the co-signature queue'}` : 'Note signed', r.steps && `${r.steps} ${r.steps === 1 ? 'task' : 'tasks'} created`].filter(Boolean).join('. ')); onSigned();
    } catch (e) { setError(errorText(e, 'Could not sign the note.')); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onCancel={onClose} title="Sign note" width={720} destroyOnHidden className="nt-sign" okText={willCosign ? 'Sign and request co-signature' : 'Sign note'} okButtonProps={{ disabled: !ready }} confirmLoading={busy} onOk={() => void sign()}>
      <p className="nt-hint">After you sign, the note is locked. Changes are added as amendments.{steps > 0 && ` ${steps === 1 ? '1 next step becomes a task' : `${steps} next steps become tasks`}.`}</p>
      <div className="nt-preview" tabIndex={0} aria-label="Note to sign"><NoteDocument note={note} template={template} goals={view.goals} words={view.words.parts} signatures={false} idPrefix="sign" /></div>
      {cosign.required ? <div className="nt-why"><Icon name="info" /><div><b>Co-signature required</b><span>{cosign.reason}</span></div></div> : <Checkbox checked={askCosign} onChange={(e) => setAskCosign(e.target.checked)}>Request a co-signature</Checkbox>}
      <Form layout="vertical" className="nt-sign-form">
        {willCosign && <Form.Item label="Co-signer" htmlFor="cln-cosigner" required><UserInput reviewers={{ episode: note.episode_id }} id="cln-cosigner" value={chosen ?? undefined} onChange={(v) => setCosignerId((v as string) ?? null)} placeholder="Anyone who may co-sign" /></Form.Item>}
        {note.late_entry && <Form.Item label="Reason for late note" htmlFor="cln-late-reason" required><Input id="cln-late-reason" maxLength={250} value={lateReason} onChange={(e) => setLateReason(e.target.value)} /></Form.Item>}
      </Form>
      {mayNotSign && <p className="nt-need"><Icon name="warning" />Your role signs notes only with a co-signature.</p>}
      <p>Signing as <b>{meta.user.name}{meta.membership.credentials ? `, ${meta.membership.credentials}` : ''}</b></p>
      {copied.length > 0 && !note.copied_fields?.sections?.length && <Checkbox checked={reviewed} onChange={(e) => setReviewed(e.target.checked)}>I reviewed what was copied from note {note.copied_fields?.from_number}: {copied.map((f) => HEADER_LABELS[f] ?? f).join(', ')}.</Checkbox>}
      <Checkbox checked={attest} onChange={(e) => setAttest(e.target.checked)}>I attest that I wrote this note and that it is accurate and complete.</Checkbox>
      {error && <Alert type="error" showIcon title={error} />}
    </Modal>
  );
}

// ----- Version history -----
const REASONS: Record<string, string> = { created: 'Created', autosave: 'Autosaved', saved: 'Saved', signed: 'Signed', 'before restore': 'Before restore' };
const reasonLabel = (reason: string) => REASONS[reason] ?? (reason.startsWith('restored version') ? `Restored version ${reason.replace(/\D/g, '')}` : reason);

export function VersionsDrawer({ noteId, open, onClose, canRestore, template, onRestored }: { noteId: string; open: boolean; onClose: () => void; canRestore: boolean; template: FormDefinition | null; onRestored: () => void }) {
  const { modal, message } = App.useApp();
  const versions = useClinical<{ versions: NoteVersion[] }>(['note-versions', noteId, open], open ? `/notes/${noteId}/versions` : null);
  const restore = (version: NoteVersion) => modal.confirm({
    title: `Restore version ${version.version}?`, content: 'The current text is saved as a version first.', okText: 'Restore version',
    onOk: async () => {
      try { await cPost(`/notes/${noteId}/restore`, { versionId: version.id }); message.success(`Version ${version.version} restored`); onRestored(); onClose(); }
      catch (e) { message.error(errorText(e)); }
    },
  });
  return (
    <Drawer open={open} onClose={onClose} title="Earlier versions" size="large" destroyOnHidden>
      <Loadable query={versions} isEmpty={(d) => !d.versions.length} empty={<Blank>No versions yet</Blank>}>
        {(data) => (
          <Collapse
            accordion className="cln-versions"
            items={data.versions.map((v, index) => ({
              key: v.id,
              label: <div className="cln-version-head"><strong>Version {v.version}</strong>{index === 0 && <Tag color="green" variant="outlined">Latest</Tag>}<span>{reasonLabel(v.reason)}</span><span className="cl-muted">{formatDateTime(v.saved_at)}{v.saved_by_name ? `, ${v.saved_by_name}` : ''}</span></div>,
              children: (
                <div className="cl-stack-sm">
                  <NoteDocument note={{ ...(v.snapshot as NoteRow), id: noteId, status: 'draft', _labels: {} } as NoteRow} template={template} words={(v.snapshot as { words?: Record<string, JSONContent[]> }).words} billing={false} signatures={false} idPrefix={`v${v.version}`} />
                  {canRestore && index !== 0 && <div><Button icon={<RollbackOutlined />} onClick={() => restore(v)}>Restore version</Button></div>}
                </div>
              ),
            }))}
          />
        )}
      </Loadable>
    </Drawer>
  );
}

// ----- Reference side panel: earlier notes, the care plan, latest scores -----
function EarlierNotes({ memberId, exceptId }: { memberId: string; exceptId: string }) {
  const notes = useQuery({
    queryKey: ['records', 'note', 'earlier', memberId], retry: false,
    queryFn: () => api<{ records: NoteRow[] }>('/api/o/note/query', { json: { filters: [{ field: 'member_id', op: 'eq', value: memberId }, { field: 'status', op: 'in', value: ['signed', 'amended', 'pending_cosign'] }], sort: [{ field: 'service_date', dir: 'desc' }], pageSize: 8 } }),
  });
  if (notes.isLoading) return <Skeleton active />;
  const list = (notes.data?.records ?? []).filter((n) => n.id !== exceptId);
  if (!list.length) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No earlier notes" />;
  return (
    <Collapse
      defaultActiveKey={[list[0]!.id]} className="cln-versions"
      items={list.map((n) => ({
        key: n.id,
        label: <div className="cln-version-head"><strong>{formatDate(n.service_date)}</strong><PickTag list="note_type" value={n.type} /><span className="cl-muted">{n._labels?.author_id}</span></div>,
        children: <div className="cl-stack-sm"><div className="cl-muted cl-small">{[n.number, timeRange(n)].filter(Boolean).join(', ')}</div>{n.shared_section && <div className="cl-pre">{n.shared_section}</div>}<div className="cl-pre">{n.narrative || 'No text'}</div>{n.plan && <div className="cl-pre"><strong>Plan:</strong> {n.plan}</div>}<Link to={`/notes/${n.id}`} target="_blank">Open note</Link></div>,
      }))}
    />
  );
}
function PlanSummary({ memberId }: { memberId: string }) {
  const goals = useMemberGoals(memberId);
  return (
    <Loadable query={goals} isEmpty={(g) => !g.some((x) => x.current)} empty={<Blank>No care plan goals</Blank>}>
      {(list) => (
        <List
          dataSource={list.filter((g) => g.current)}
          renderItem={(g) => (
            <List.Item>
              <div className="cl-stack-sm cl-grow">
                <div>{g.goal}</div>
                <div className="cl-row"><PickTag list="care_domain" value={g.domain} /><PickTag list="goal_status" value={g.status} /></div>
                <Progress percent={g.progress_pct ?? 0} size="small" />
                {g.interventions.length > 0 && <ul className="cln-plain-list">{g.interventions.map((a) => <li key={a.id}>{a.description}</li>)}</ul>}
              </div>
            </List.Item>
          )}
        />
      )}
    </Loadable>
  );
}
function LatestScores({ memberId }: { memberId: string }) {
  const chart = useChart(memberId);
  return (
    <Loadable query={chart} isEmpty={(c) => !c.screenings.length && !c.problems.active.length && !c.medications.active.length} empty={<Blank>No screenings, problems, or medications</Blank>}>
      {(c) => (
        <div className="cl-stack">
          {c.screenings.length > 0 && <div><Typography.Text strong>Latest screenings</Typography.Text><ul className="cln-plain-list">{c.screenings.map((s) => <li key={s.id}>{s.form_name}: {s.total_score ?? 'no score'}{s.score_band && s.total_score !== ('Restricted' as unknown) ? ` (${s.score_band})` : ''} <span className="cl-muted">{formatDate(s.administered_on)}</span></li>)}</ul></div>}
          {c.problems.active.length > 0 && <div><Typography.Text strong>Active problems</Typography.Text><ul className="cln-plain-list">{c.problems.active.map((p: RecordRow) => <li key={p.id}>{String(p.code ?? '')} {String(p.description ?? '')}</li>)}</ul></div>}
          {c.medications.active.length > 0 && <div><Typography.Text strong>Current medications</Typography.Text><ul className="cln-plain-list">{c.medications.active.map((m: RecordRow) => <li key={m.id}>{[m.name, m.dose, m.frequency].filter(Boolean).join(' ')}</li>)}</ul></div>}
        </div>
      )}
    </Loadable>
  );
}
export function ReferenceDrawer({ open, onClose, memberId, noteId }: { open: boolean; onClose: () => void; memberId: string; noteId: string }) {
  return (
    <Drawer open={open} onClose={onClose} title="Reference" mask={false} size="large" className="cln-reference" destroyOnHidden>
      <Tabs
        items={[
          { key: 'notes', label: 'Earlier notes', children: <EarlierNotes memberId={memberId} exceptId={noteId} /> },
          { key: 'plan', label: 'Care plan', children: <PlanSummary memberId={memberId} /> },
          { key: 'chart', label: 'Scores and health', children: <LatestScores memberId={memberId} /> },
        ]}
      />
    </Drawer>
  );
}

// ----- Amendment and addendum -----
export function AmendModal({ open, onClose, note, onDone }: { open: boolean; onClose: () => void; note: NoteRow; onDone: () => void }) {
  const { meta } = useMeta();
  const { message } = App.useApp();
  const [kind, setKind] = useState<'amendment' | 'addendum'>('amendment');
  const [reason, setReason] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (open) { setKind('amendment'); setReason(''); setText(''); setError(null); } }, [open]);
  const save = async () => {
    setBusy(true); setError(null);
    try { await cPost(`/notes/${note.id}/amend`, { kind, reason: reason.trim(), text: text.trim() }); message.success(kind === 'addendum' ? 'Addendum added' : 'Amendment added'); onDone(); onClose(); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onCancel={onClose} title={`Amend note ${note.number}`} okText={`Sign ${kind}`} confirmLoading={busy} okButtonProps={{ disabled: reason.trim().length < 3 || !text.trim() }} onOk={() => void save()} destroyOnHidden width={620}>
      <div className="cl-stack">
        <Radio.Group value={kind} onChange={(e) => setKind(e.target.value)} className="cln-kind">
          <Radio value="amendment"><strong>Amendment</strong>: correction</Radio>
          <Radio value="addendum"><strong>Addendum</strong>: additional information</Radio>
        </Radio.Group>
        <Field label="Reason" id="cln-amend-reason" required><Input id="cln-amend-reason" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason for the change" /></Field>
        <Field label={kind === 'addendum' ? 'Addendum text' : 'Amendment text'} id="cln-amend-text" required><Input.TextArea id="cln-amend-text" autoSize={{ minRows: 4, maxRows: 14 }} maxLength={5000} value={text} onChange={(e) => setText(e.target.value)} /></Field>
        <div className="cl-muted">Signing as {meta.user.name}{meta.membership.credentials ? `, ${meta.membership.credentials}` : ''}</div>
        {error && <Alert type="error" showIcon title={error} />}
      </div>
    </Modal>
  );
}

