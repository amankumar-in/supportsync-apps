// Parts of the note editor: labelled fields, goals addressed, billing, the sign dialog, version history,
// the reference side panel and the amendment dialog.
import { HistoryOutlined, RollbackOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, AutoComplete, Button, Checkbox, Collapse, Drawer, Empty, Input, InputNumber, List, Modal, Progress, Radio, Skeleton, Slider, Switch, Tabs, Tag, Typography } from 'antd';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { api } from '../../../lib/api';
import { formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { LookupInput, PicklistInput, UserInput } from '../../../platform/FieldInput';
import { cGet, cPost, errorText, useChart, useClinical } from '../api';
import type { FormDefinition } from '../forms-eval';
import { Blank, Loadable, PickTag, memberPath, usePickLabel } from '../shared';
import { HEADER_LABELS, useMemberGoals, type GoalLink, type NoteRow, type NoteVersion, type NoteView } from './data';
import { NoteDocument, NoteTags, timeRange } from './NoteParts';

/** One labelled input. `mark` is shown under it (for carried-forward values). */
export function Field({ label, id, children, mark, hint, wide, required }: { label: string; id?: string; children: ReactNode; mark?: ReactNode; hint?: ReactNode; wide?: boolean; required?: boolean }) {
  return (
    <div className={`cln-field${wide ? ' cln-field-wide' : ''}`}>
      <label className="cln-field-label" htmlFor={id}>{label}{required && <span className="cl-ff-req" aria-hidden> *</span>}</label>
      {children}
      {hint && <div className="cln-field-hint">{hint}</div>}
      {mark && <div className="cl-ff-mark">{mark}</div>}
    </div>
  );
}

// ----- Goals addressed (the "golden thread" from care plan to note) -----
export function GoalLinksEditor({ memberId, value, onChange, disabled }: { memberId: string; value: GoalLink[]; onChange: (links: GoalLink[]) => void; disabled?: boolean }) {
  const goals = useMemberGoals(memberId);
  const label = usePickLabel();
  const find = (id: string) => value.find((l) => l.goal_id === id);
  const update = (id: string, patch: Partial<GoalLink>) => onChange(value.map((l) => (l.goal_id === id ? { ...l, ...patch } : l)));
  return (
    <Loadable
      query={goals} rows={3} isEmpty={(list) => !list.length}
      empty={<Blank action={<Link to={memberPath(memberId)}>Open the member’s chart</Link>}>This member has no care plan goals yet. Goals are written on the care plan.</Blank>}
    >
      {(list) => (
        <div className="cln-goals">
          {list.map((goal) => {
            const link = find(goal.id);
            const htmlId = `cln-goal-${goal.id}`;
            return (
              <div key={goal.id} className={`cln-goal${link ? ' cln-goal-on' : ''}`}>
                <Checkbox id={htmlId} disabled={disabled} checked={Boolean(link)} onChange={(e) => onChange(e.target.checked ? [...value, { goal_id: goal.id, intervention_ids: [], progress_pct: null, status: null, progress_note: null }] : value.filter((l) => l.goal_id !== goal.id))}>
                  <span className="cln-goal-text">{goal.goal}</span>
                </Checkbox>
                <div className="cln-goal-meta">
                  <PickTag list="care_domain" value={goal.domain} /><PickTag list="goal_status" value={goal.status} />
                  {goal.plan_status && goal.plan_status !== 'active' && <Tag variant="outlined">Plan not approved yet</Tag>}
                  <Progress percent={goal.progress_pct ?? 0} size="small" className="cln-goal-progress" aria-label="Progress so far" />
                </div>
                {link && (
                  <div className="cln-goal-detail">
                    {goal.interventions.length > 0 && (
                      <div role="group" aria-label="Actions worked on">
                        <div className="cln-field-label">Actions worked on in this contact</div>
                        <Checkbox.Group className="cln-goal-actions" disabled={disabled} value={link.intervention_ids ?? []} onChange={(ids) => update(goal.id, { intervention_ids: ids as string[] })} options={goal.interventions.map((a) => ({ value: a.id, label: a.description }))} />
                      </div>
                    )}
                    <div className="cln-goal-row">
                      <Field label="Progress after this contact (%)" id={`${htmlId}-pct`} hint="Leave empty to keep the goal’s progress as it is.">
                        <div className="cln-goal-pct">
                          <Slider disabled={disabled} min={0} max={100} step={5} value={link.progress_pct ?? goal.progress_pct ?? 0} onChange={(v) => update(goal.id, { progress_pct: v })} aria-label="Progress percent" />
                          <InputNumber id={`${htmlId}-pct`} disabled={disabled} min={0} max={100} value={link.progress_pct ?? null} onChange={(v) => update(goal.id, { progress_pct: v })} />
                        </div>
                      </Field>
                      <Field label="Goal status" id={`${htmlId}-status`} hint={`Now: ${label('goal_status', goal.status) || 'not set'}`}>
                        <PicklistInput id={`${htmlId}-status`} disabled={disabled} picklist="goal_status" value={link.status ?? undefined} onChange={(v) => update(goal.id, { status: (v as string) ?? null })} />
                      </Field>
                    </div>
                    <Field label="What was done toward this goal" id={`${htmlId}-note`} wide>
                      <Input.TextArea id={`${htmlId}-note`} disabled={disabled} autoSize={{ minRows: 2, maxRows: 8 }} maxLength={2000} value={link.progress_note ?? ''} onChange={(e) => update(goal.id, { progress_note: e.target.value })} />
                    </Field>
                  </div>
                )}
              </div>
            );
          })}
          <Typography.Text type="secondary" className="cl-small">Progress is written to the goals when the note is signed (and co-signed where needed).</Typography.Text>
        </div>
      )}
    </Loadable>
  );
}

// ----- Billing -----
export function DiagnosisInput({ value, onChange, id, disabled }: { value: string | null; onChange: (code: string | null) => void; id: string; disabled?: boolean }) {
  const [search, setSearch] = useState('');
  const query = useQuery({ queryKey: ['clinical', 'icd10', search], enabled: search.trim().length >= 2, staleTime: 60_000, retry: false, queryFn: () => cGet<{ results: Array<{ code: string; description: string; billable: boolean }>; source: string }>(`/icd10?q=${encodeURIComponent(search.trim())}&limit=20`) });
  return (
    <AutoComplete
      id={id} disabled={disabled} className="ss-full" allowClear value={value ?? ''} placeholder="Type a code or a word, such as F32 or housing"
      options={(query.data?.results ?? []).map((r) => ({ value: r.code, label: <span className="cln-icd"><strong>{r.code}</strong> {r.description}{!r.billable && <Tag variant="outlined">Not billable</Tag>}</span> }))}
      onSearch={setSearch} onChange={(v) => onChange(v ? String(v).toUpperCase() : null)}
      notFoundContent={search.trim().length >= 2 && !query.isFetching ? 'No matching code in the list that is loaded. You can still type the code.' : null}
    />
  );
}

export function BillingSection({ note, set, disabled, marks }: { note: NoteRow; set: (patch: Partial<NoteRow>) => void; disabled?: boolean; marks: Record<string, ReactNode> }) {
  const status = note.encounter_status ?? 'completed';
  const notHappened = !['completed', 'attempted'].includes(status);
  const attempt = status === 'attempted';
  // The codes to offer: for Community Supports, only the contracted service's rows.
  const where = note.episode_id ? `episode_id=${note.episode_id}` : note.program_id ? `program_id=${note.program_id}` : '';
  const day = String(note.service_date ?? '').slice(0, 10);
  const codes = useQuery({
    queryKey: ['billing', 'code-options', where, day], enabled: note.billable === true && /^\d{4}-\d{2}-\d{2}$/.test(day), staleTime: 5 * 60_000,
    queryFn: () => api<{ restricted: boolean; note: string | null; options: Array<{ code: string; modifiers: string[]; name: string; unit: string; amount_required: boolean }> }>(`/api/billing/code-options?date=${day}${where ? `&${where}` : ''}`),
  });
  return (
    <div className="cl-stack-sm">
      <div className="cln-switch-row">
        <Switch id="cln-billable" disabled={disabled} checked={note.billable === true} onChange={(v) => set({ billable: v })} />
        <label htmlFor="cln-billable">This contact can be billed</label>
      </div>
      {notHappened && note.billable && <Alert type="warning" showIcon title="A contact that did not happen cannot be billed. Turn billing off or change the outcome above." />}
      {attempt && note.billable && <Alert type="info" showIcon title="Billed as an outreach attempt" description={note.type === 'outreach' ? 'An attempt that reached no one is billed as outreach (code with modifier U8), as DHCS allows for ECM.' : 'An attempt that reached no one can be billed only as outreach. Use an outreach note, or turn billing off.'} />}
      {note.billable && (
        <div className="cln-grid">
          <Field label="Procedure code" id="cln-code" mark={marks.service_code} hint={codes.data?.note ?? (codes.data?.restricted ? 'Only the codes contracted for this service are offered.' : 'Leave empty to let billing choose it from the contact. For example G9008.')}>
            <AutoComplete id="cln-code" className="ss-full" disabled={disabled} maxLength={10} value={note.service_code ?? ''} popupMatchSelectWidth={420}
              options={(codes.data?.options ?? []).filter((o) => !note.service_code || `${o.code} ${o.name}`.toLowerCase().includes(note.service_code.toLowerCase())).map((o) => ({ value: `${o.code}|${o.modifiers.join(' ')}`, label: <span><strong>{[o.code, ...o.modifiers].join(' ')}</strong> {o.name}{o.unit ? `, ${o.unit}` : ''}</span> }))}
              onSelect={(v) => { const [code, modifiers] = String(v).split('|'); set({ service_code: code || null, modifiers: modifiers || null }); }}
              onChange={(v) => { if (!String(v).includes('|')) set({ service_code: String(v).toUpperCase() || null }); }} />
          </Field>
          <Field label="Modifiers" id="cln-mod" mark={marks.modifiers} hint="Separate with spaces, such as U1 GQ."><Input id="cln-mod" disabled={disabled} maxLength={20} value={note.modifiers ?? ''} onChange={(e) => set({ modifiers: e.target.value.toUpperCase() || null })} /></Field>
          <Field label="Units" id="cln-units" hint="Typed by you. Billing checks it against the plan’s unit rule."><InputNumber id="cln-units" className="ss-full" disabled={disabled} min={0} max={999} value={note.units} onChange={(v) => set({ units: v })} /></Field>
          <Field label="Diagnosis code (ICD-10)" id="cln-dx" mark={marks.diagnosis_code}><DiagnosisInput id="cln-dx" disabled={disabled} value={note.diagnosis_code} onChange={(v) => set({ diagnosis_code: v })} /></Field>
          <Field label="Authorization" id="cln-auth" wide hint="The plan’s approval this service counts against.">
            <LookupInput key={note.authorization_id ?? 'none'} id="cln-auth" disabled={disabled} object="authorization" filters={[{ field: 'member_id', op: 'eq', value: note.member_id }]} initialLabel={note._labels?.authorization_id} value={note.authorization_id ?? undefined} onChange={(v) => set({ authorization_id: v ?? null })} placeholder="Search this member’s authorizations" />
          </Field>
        </div>
      )}
    </div>
  );
}

// ----- Signing -----
export interface SignProblem { message: string; go?: () => void }
export function SignDialog({ open, onClose, view, template, problems, cosign, flush, onSigned }: {
  open: boolean; onClose: () => void; view: NoteView; template: FormDefinition | null; problems: SignProblem[];
  cosign: { required: boolean; reason: string | null }; flush: (extra?: Partial<NoteRow>) => Promise<boolean>; onSigned: () => void;
}) {
  const { meta, can } = useMeta();
  const { message } = App.useApp();
  const note = view.note;
  const [attest, setAttest] = useState(false);
  const [reviewedCopy, setReviewedCopy] = useState(false);
  const [askCosign, setAskCosign] = useState(false);
  const [cosignerId, setCosignerId] = useState<string | null>(note.cosigner_id);
  const [lateReason, setLateReason] = useState(note.late_entry_reason ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (open) { setAttest(false); setReviewedCopy(false); setError(null); } }, [open]);
  const copied = note.copied_fields?.fields ?? [];
  const willCosign = cosign.required || askCosign;
  const credentials = meta.membership.credentials;
  const mayNotSign = !can('notes.sign') && !willCosign;
  const ready = !problems.length && attest && (!copied.length || reviewedCopy) && (!note.late_entry || lateReason.trim().length >= 3) && !mayNotSign && view.can.sign;
  const sign = async () => {
    setBusy(true); setError(null);
    try {
      const saved = await flush(askCosign && !cosign.required ? { cosign_requested: true } : undefined);
      if (!saved) { setError('The latest changes could not be saved, so the note was not signed. Try again.'); return; }
      const result = await cPost<{ note: NoteRow; cosign: { required: boolean; reason: string | null; cosigner: { id: string; name: string } | null } }>(`/notes/${note.id}/sign`, { cosignerId: willCosign ? cosignerId : null, lateEntryReason: note.late_entry ? lateReason.trim() : null });
      message.success(result.cosign.required ? `Signed. Sent to ${result.cosign.cosigner?.name ?? 'the co-signature queue'} for co-signature.` : 'Note signed and locked.');
      onSigned();
    } catch (e) { setError(errorText(e, 'The note could not be signed.')); } finally { setBusy(false); }
  };
  return (
    <Modal
      open={open} onCancel={onClose} title="Sign this note" width={820} destroyOnHidden centered className="cln-sign-modal"
      footer={[<Button key="back" onClick={onClose}>Keep editing</Button>, <Button key="sign" type="primary" loading={busy} disabled={!ready} onClick={() => void sign()}>{willCosign ? 'Sign and send for co-signature' : 'Sign and lock'}</Button>]}
    >
      <div className="cl-stack">
        {problems.length > 0 && (
          <Alert
            type="error" showIcon title="Finish these before signing"
            description={<ul className="cln-problems">{problems.map((p, i) => <li key={i}>{p.go ? <Button type="link" className="cln-link-button" onClick={() => { onClose(); window.setTimeout(p.go!, 300); }}>{p.message}</Button> : p.message}</li>)}</ul>}
          />
        )}
        {!view.can.sign && <Alert type="warning" showIcon title="Only the person who wrote a note can sign it." />}
        {note.billable && !['clinical', 'non_clinical'].includes(String(meta.membership.preferences?.staff_classification ?? note.author_classification ?? '')) && (
          <Alert type="warning" showIcon title="Billing cannot code this note yet" description="Your staff type (clinical or non-clinical) is not set, and the procedure code and modifier depend on it. The note still signs; its charge waits on hold until an administrator sets your staff type under Setup, Users and teams." />
        )}
        {mayNotSign && view.can.sign && <Alert type="warning" showIcon title="Your role does not allow you to sign notes on your own. Ask for a co-signature below, or ask an administrator." />}
        <Typography.Text type="secondary">This is exactly what you are signing. After signing it cannot be changed; corrections are added as amendments.</Typography.Text>
        <div className="cln-sign-preview" tabIndex={0} aria-label="The note you are signing">
          <NoteDocument note={note} template={template} goals={view.goals} signatures={false} idPrefix="sign" />
        </div>
        {note.late_entry && (
          <Field label="Why was this note entered late?" id="cln-late-reason" required hint={`The service was on ${formatDate(note.service_date)} and the note was entered on ${formatDateTime(note.entered_at)}. Both dates stay on the note.`}>
            <Input id="cln-late-reason" maxLength={250} value={lateReason} onChange={(e) => setLateReason(e.target.value)} />
          </Field>
        )}
        {copied.length > 0 && (
          <Checkbox checked={reviewedCopy} onChange={(e) => setReviewedCopy(e.target.checked)}>
            I reviewed the parts carried forward from note {note.copied_fields?.from_number} ({copied.map((f) => HEADER_LABELS[f] ?? f).join(', ')}) and they are right for this contact.
          </Checkbox>
        )}
        <div className="cln-cosign">
          {cosign.required
            ? <Alert type="info" showIcon title="This note needs a supervisor’s co-signature" description={`${cosign.reason ?? ''} It is not final until it is co-signed.`} />
            : <Checkbox checked={askCosign} onChange={(e) => setAskCosign(e.target.checked)}>Ask a supervisor to co-sign this note</Checkbox>}
          {willCosign && (
            <Field label="Send to" id="cln-cosigner" hint="Leave empty to use your supervisor on file, or the shared co-signature queue.">
              <UserInput id="cln-cosigner" value={cosignerId ?? undefined} onChange={(v) => setCosignerId((v as string) ?? null)} />
            </Field>
          )}
        </div>
        <div className="cln-attest">
          <div>Signing as <strong>{meta.user.name}{credentials ? `, ${credentials}` : ''}</strong> on {formatDateTime(new Date().toISOString())}.</div>
          <Checkbox checked={attest} onChange={(e) => setAttest(e.target.checked)}>I wrote this note. It is accurate and complete, and I am signing it myself.</Checkbox>
        </div>
        {error && <Alert type="error" showIcon title={error} />}
      </div>
    </Modal>
  );
}

// ----- Version history -----
const REASONS: Record<string, string> = { created: 'Note started', autosave: 'Saved automatically', saved: 'Saved by you', signed: 'Signed', 'before restore': 'Kept before going back to an earlier version' };
const reasonLabel = (reason: string) => REASONS[reason] ?? (reason.startsWith('restored version') ? `Went back to version ${reason.replace(/\D/g, '')}` : reason);

export function VersionsDrawer({ noteId, open, onClose, canRestore, template, onRestored }: { noteId: string; open: boolean; onClose: () => void; canRestore: boolean; template: FormDefinition | null; onRestored: () => void }) {
  const { modal, message } = App.useApp();
  const versions = useClinical<{ versions: NoteVersion[] }>(['note-versions', noteId, open], open ? `/notes/${noteId}/versions` : null);
  const restore = (version: NoteVersion) => modal.confirm({
    title: `Go back to version ${version.version}?`, content: 'The text and contact details go back to how they were then. What you have now is kept in the history first, so nothing is lost.', okText: 'Go back to this version',
    onOk: async () => {
      try { await cPost(`/notes/${noteId}/restore`, { versionId: version.id }); message.success(`Version ${version.version} restored`); onRestored(); onClose(); }
      catch (e) { message.error(errorText(e)); }
    },
  });
  return (
    <Drawer open={open} onClose={onClose} title={<span><HistoryOutlined /> Saved versions</span>} size="large" destroyOnHidden>
      <Loadable query={versions} isEmpty={(d) => !d.versions.length} empty={<Blank>No saved versions yet. A copy is kept every few minutes while you write.</Blank>}>
        {(data) => (
          <Collapse
            accordion className="cln-versions"
            items={data.versions.map((v, index) => ({
              key: v.id,
              label: <div className="cln-version-head"><strong>Version {v.version}</strong>{index === 0 && <Tag color="green" variant="outlined">Latest</Tag>}<span>{reasonLabel(v.reason)}</span><span className="cl-muted">{formatDateTime(v.saved_at)}{v.saved_by_name ? ` · ${v.saved_by_name}` : ''}</span></div>,
              children: (
                <div className="cl-stack-sm">
                  <NoteDocument note={{ ...(v.snapshot as NoteRow), id: noteId, status: 'draft', _labels: {} } as NoteRow} template={template} billing={false} signatures={false} idPrefix={`v${v.version}`} />
                  {canRestore && index !== 0 && <div><Button icon={<RollbackOutlined />} onClick={() => restore(v)}>Go back to this version</Button></div>}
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
  if (!list.length) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No earlier signed notes for this member" />;
  return (
    <Collapse
      defaultActiveKey={[list[0]!.id]} className="cln-versions"
      items={list.map((n) => ({
        key: n.id,
        label: <div className="cln-version-head"><strong>{formatDate(n.service_date)}</strong><PickTag list="note_type" value={n.type} /><span className="cl-muted">{n._labels?.author_id}</span></div>,
        children: <div className="cl-stack-sm"><div className="cl-muted cl-small">{n.number} · {timeRange(n)}</div>{n.shared_section && <div className="cl-pre">{n.shared_section}</div>}<div className="cl-pre">{n.narrative || 'No text.'}</div>{n.plan && <div className="cl-pre"><strong>Plan:</strong> {n.plan}</div>}<Link to={`/notes/${n.id}`} target="_blank">Open in a new tab</Link></div>,
      }))}
    />
  );
}
function PlanSummary({ memberId }: { memberId: string }) {
  const goals = useMemberGoals(memberId);
  return (
    <Loadable query={goals} isEmpty={(g) => !g.length} empty={<Blank>No care plan goals yet.</Blank>}>
      {(list) => (
        <List
          dataSource={list}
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
    <Loadable query={chart} isEmpty={(c) => !c.screenings.length && !c.problems.active.length && !c.medications.active.length} empty={<Blank>No screenings, problems or medications recorded yet.</Blank>}>
      {(c) => (
        <div className="cl-stack">
          {c.screenings.length > 0 && <div><Typography.Text strong>Latest screenings</Typography.Text><ul className="cln-plain-list">{c.screenings.map((s) => <li key={s.id}>{s.form_name}: {s.total_score ?? '—'}{s.score_band ? ` (${s.score_band})` : ''} <span className="cl-muted">{formatDate(s.administered_on)}</span></li>)}</ul></div>}
          {c.problems.active.length > 0 && <div><Typography.Text strong>Active problems</Typography.Text><ul className="cln-plain-list">{c.problems.active.map((p: RecordRow) => <li key={p.id}>{String(p.code ?? '')} {String(p.description ?? '')}</li>)}</ul></div>}
          {c.medications.active.length > 0 && <div><Typography.Text strong>Current medications</Typography.Text><ul className="cln-plain-list">{c.medications.active.map((m: RecordRow) => <li key={m.id}>{[m.name, m.dose, m.frequency].filter(Boolean).join(' ')}</li>)}</ul></div>}
        </div>
      )}
    </Loadable>
  );
}
export function ReferenceDrawer({ open, onClose, memberId, noteId }: { open: boolean; onClose: () => void; memberId: string; noteId: string }) {
  return (
    <Drawer open={open} onClose={onClose} title="Look something up" mask={false} size="large" className="cln-reference" destroyOnHidden>
      <Typography.Paragraph type="secondary">Read here while you write. Nothing is copied into your note.</Typography.Paragraph>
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

// ----- Amendment -----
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
    <Modal open={open} onCancel={onClose} title={`Add to signed note ${note.number}`} okText="Sign and add" confirmLoading={busy} okButtonProps={{ disabled: reason.trim().length < 3 || !text.trim() }} onOk={() => void save()} destroyOnHidden width={620}>
      <div className="cl-stack">
        <Typography.Text type="secondary">The signed note is never changed. What you write here is added beneath it with your name, the time and the reason.</Typography.Text>
        <Radio.Group value={kind} onChange={(e) => setKind(e.target.value)} className="cln-kind">
          <Radio value="amendment"><strong>Amendment</strong>: correct something that was wrong</Radio>
          <Radio value="addendum"><strong>Addendum</strong>: add information that was missing</Radio>
        </Radio.Group>
        <Field label="Reason" id="cln-amend-reason" required><Input id="cln-amend-reason" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: wrong visit time recorded" /></Field>
        <Field label={kind === 'addendum' ? 'What to add' : 'The correction'} id="cln-amend-text" required><Input.TextArea id="cln-amend-text" autoSize={{ minRows: 4, maxRows: 14 }} maxLength={5000} value={text} onChange={(e) => setText(e.target.value)} /></Field>
        <div className="cl-muted">Signing as {meta.user.name}{meta.membership.credentials ? `, ${meta.membership.credentials}` : ''}.</div>
        {error && <Alert type="error" showIcon title={error} />}
      </div>
    </Modal>
  );
}

export { NoteTags };
