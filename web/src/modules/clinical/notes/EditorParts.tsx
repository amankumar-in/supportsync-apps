// Parts of the note editor: labelled fields, goals addressed, billing, the sign dialog, version history,
// the reference side panel and the amendment dialog.
import { WriteWithAi } from '../../ai/WriteWithAi';
import { HistoryOutlined, RollbackOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, AutoComplete, Button, Checkbox, Collapse, Drawer, Empty, Input, InputNumber, List, Modal, Progress, Radio, Skeleton, Slider, Switch, Tabs, Tag, Typography } from 'antd';
import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';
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

// ----- Goals addressed (the "golden thread" from care plan to note) -----
export function GoalLinksEditor({ memberId, value, onChange, disabled }: { memberId: string; value: GoalLink[]; onChange: (links: GoalLink[]) => void; disabled?: boolean }) {
  const goals = useMemberGoals(memberId);
  const label = usePickLabel();
  const find = (id: string) => value.find((l) => l.goal_id === id);
  const update = (id: string, patch: Partial<GoalLink>) => onChange(value.map((l) => (l.goal_id === id ? { ...l, ...patch } : l)));
  return (
    <Loadable
      query={goals} rows={3} isEmpty={(list) => !list.some((g) => g.current || find(g.id))}
      empty={<Blank action={<Link to={memberPath(memberId)}>Open chart</Link>}>No care plan goals</Blank>}
    >
      {(list) => (
        <div className="cln-goals">
          {list.filter((g) => g.current || find(g.id)).map((goal) => {
            const link = find(goal.id);
            const htmlId = `cln-goal-${goal.id}`;
            return (
              <div key={goal.id} className={`cln-goal${link ? ' cln-goal-on' : ''}`}>
                <Checkbox id={htmlId} disabled={disabled} checked={Boolean(link)} onChange={(e) => onChange(e.target.checked ? [...value, { goal_id: goal.id, intervention_ids: [], progress_pct: null, status: null, progress_note: null }] : value.filter((l) => l.goal_id !== goal.id))}>
                  <span className="cln-goal-text">{goal.goal}</span>
                </Checkbox>
                <div className="cln-goal-meta">
                  <PickTag list="care_domain" value={goal.domain} /><PickTag list="goal_status" value={goal.status} />
                  {goal.plan_status && goal.plan_status !== 'active' && <Tag variant="outlined">Plan not approved</Tag>}
                  <Progress percent={goal.progress_pct ?? 0} size="small" className="cln-goal-progress" aria-label="Progress" />
                </div>
                {link && (
                  <div className="cln-goal-detail">
                    {goal.interventions.length > 0 && (
                      <div role="group" aria-label="Interventions">
                        <div className="cln-field-label">Interventions</div>
                        <Checkbox.Group className="cln-goal-actions" disabled={disabled} value={link.intervention_ids ?? []} onChange={(ids) => update(goal.id, { intervention_ids: ids as string[] })} options={goal.interventions.map((a) => ({ value: a.id, label: a.description }))} />
                      </div>
                    )}
                    <div className="cln-goal-row">
                      <Field label="Progress (%)" id={`${htmlId}-pct`}>
                        <div className="cln-goal-pct">
                          <Slider disabled={disabled} min={0} max={100} step={5} value={link.progress_pct ?? goal.progress_pct ?? 0} onChange={(v) => update(goal.id, { progress_pct: v })} aria-label="Progress percent" />
                          <InputNumber id={`${htmlId}-pct`} disabled={disabled} min={0} max={100} value={link.progress_pct ?? null} onChange={(v) => update(goal.id, { progress_pct: v })} />
                        </div>
                      </Field>
                      <Field label="Goal status" id={`${htmlId}-status`} hint={`Current: ${label('goal_status', goal.status) || 'Not set'}`}>
                        <PicklistInput id={`${htmlId}-status`} disabled={disabled} picklist="goal_status" value={link.status ?? undefined} onChange={(v) => update(goal.id, { status: (v as string) ?? null })} />
                      </Field>
                    </div>
                    <Field label="Progress note" id={`${htmlId}-note`} wide>
                      <Input.TextArea id={`${htmlId}-note`} disabled={disabled} autoSize={{ minRows: 2, maxRows: 8 }} maxLength={2000} value={link.progress_note ?? ''} onChange={(e) => update(goal.id, { progress_note: e.target.value })} />
                    </Field>
                  </div>
                )}
              </div>
            );
          })}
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
      id={id} disabled={disabled} className="ss-full" allowClear value={value ?? ''} placeholder="Search diagnosis code"
      options={(query.data?.results ?? []).map((r) => ({ value: r.code, label: <span className="cln-icd"><strong>{r.code}</strong> {r.description}{!r.billable && <Tag variant="outlined">Not billable</Tag>}</span> }))}
      onSearch={setSearch} onChange={(v) => onChange(v ? String(v).toUpperCase() : null)}
      notFoundContent={search.trim().length >= 2 && !query.isFetching ? 'No matching codes' : null}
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
        <label htmlFor="cln-billable">Billable</label>
      </div>
      {notHappened && note.billable && <Alert type="warning" showIcon title="Billing is not allowed when Encounter status is not Completed or Attempted." />}
      {attempt && note.billable && <Alert type="info" showIcon title="Billed as an outreach attempt" description={note.type === 'outreach' ? 'Billed as outreach with modifier U8.' : 'An attempt can be billed only as outreach. Use an outreach note or turn off Billable.'} />}
      {note.billable && (
        <div className="cln-grid">
          <Field label="Procedure code" id="cln-code" mark={marks.service_code} hint={codes.data?.note ?? undefined}>
            <AutoComplete id="cln-code" className="ss-full" disabled={disabled} maxLength={10} value={note.service_code ?? ''} popupMatchSelectWidth={420}
              options={(codes.data?.options ?? []).filter((o) => !note.service_code || `${o.code} ${o.name}`.toLowerCase().includes(note.service_code.toLowerCase())).map((o) => ({ value: `${o.code}|${o.modifiers.join(' ')}`, label: <span><strong>{[o.code, ...o.modifiers].join(' ')}</strong> {o.name}{o.unit ? `, ${o.unit}` : ''}</span> }))}
              onSelect={(v) => { const [code, modifiers] = String(v).split('|'); set({ service_code: code || null, modifiers: modifiers || null }); }}
              onChange={(v) => { if (!String(v).includes('|')) set({ service_code: String(v).toUpperCase() || null }); }} />
          </Field>
          <Field label="Modifiers" id="cln-mod" mark={marks.modifiers}><Input id="cln-mod" disabled={disabled} maxLength={20} value={note.modifiers ?? ''} onChange={(e) => set({ modifiers: e.target.value.toUpperCase() || null })} /></Field>
          <Field label="Units" id="cln-units"><InputNumber id="cln-units" className="ss-full" disabled={disabled} min={0} max={999} value={note.units} onChange={(v) => set({ units: v })} /></Field>
          <Field label="Diagnosis code (ICD-10)" id="cln-dx" mark={marks.diagnosis_code}><DiagnosisInput id="cln-dx" disabled={disabled} value={note.diagnosis_code} onChange={(v) => set({ diagnosis_code: v })} /></Field>
          <Field label="Authorization" id="cln-auth" wide>
            <LookupInput key={note.authorization_id ?? 'none'} id="cln-auth" disabled={disabled} object="authorization" filters={[{ field: 'member_id', op: 'eq', value: note.member_id }]} initialLabel={note._labels?.authorization_id} value={note.authorization_id ?? undefined} onChange={(v) => set({ authorization_id: v ?? null })} placeholder="Search authorizations" />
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
      if (!saved) { setError('Changes could not be saved. The note was not signed.'); return; }
      const result = await cPost<{ note: NoteRow; cosign: { required: boolean; reason: string | null; cosigner: { id: string; name: string } | null } }>(`/notes/${note.id}/sign`, { cosignerId: willCosign ? cosignerId : null, lateEntryReason: note.late_entry ? lateReason.trim() : null });
      message.success(result.cosign.required ? `Signed. Sent to ${result.cosign.cosigner?.name ?? 'the co-signature queue'}.` : 'Note signed');
      onSigned();
    } catch (e) { setError(errorText(e, 'Could not sign the note.')); } finally { setBusy(false); }
  };
  return (
    <Modal
      open={open} onCancel={onClose} title="Sign note" width={820} destroyOnHidden centered className="cln-sign-modal"
      footer={[<Button key="back" onClick={onClose}>Cancel</Button>, <Button key="sign" type="primary" loading={busy} disabled={!ready} onClick={() => void sign()}>{willCosign ? 'Sign and request co-signature' : 'Sign note'}</Button>]}
    >
      <div className="cl-stack">
        {problems.length > 0 && (
          <Alert
            type="error" showIcon title="Resolve before signing"
            description={<ul className="cln-problems">{problems.map((p, i) => <li key={i}>{p.go ? <Button type="link" className="cln-link-button" onClick={() => { onClose(); window.setTimeout(p.go!, 300); }}>{p.message}</Button> : p.message}</li>)}</ul>}
          />
        )}
        {!view.can.sign && <Alert type="warning" showIcon title="Only the author can sign this note." />}
        {note.billable && !['clinical', 'non_clinical'].includes(String(meta.membership.preferences?.staff_classification ?? note.author_classification ?? '')) && (
          <Alert type="warning" showIcon title="Staff classification not set" description="The charge stays on hold until an administrator sets it on your staff profile." />
        )}
        {view.noPlan && <Alert type="warning" showIcon title="No active care plan" action={<Link to={`/o/member/${note.member_id}?group=care`} target="_blank"><Button size="small">Care plans</Button></Link>} />}
        {mayNotSign && view.can.sign && <Alert type="warning" showIcon title="Your role requires a co-signature to sign notes." />}
        <Typography.Text type="secondary">After signing, the note is locked. Changes are added as amendments.</Typography.Text>
        <div className="cln-sign-preview" tabIndex={0} aria-label="Note to sign">
          <NoteDocument note={note} template={template} goals={view.goals} signatures={false} idPrefix="sign" />
        </div>
        {note.late_entry && (
          <Field label="Late-entry reason" id="cln-late-reason" required>
            <Input id="cln-late-reason" maxLength={250} value={lateReason} onChange={(e) => setLateReason(e.target.value)} />
          </Field>
        )}
        {copied.length > 0 && (
          <Checkbox checked={reviewedCopy} onChange={(e) => setReviewedCopy(e.target.checked)}>
            I reviewed the fields copied from note {note.copied_fields?.from_number} ({copied.map((f) => HEADER_LABELS[f] ?? f).join(', ')}).
          </Checkbox>
        )}
        <div className="cln-cosign">
          {cosign.required
            ? <Alert type="info" showIcon title="Co-signature required" description={`${cosign.reason ?? ''} The note is not final until co-signed.`} />
            : <Checkbox checked={askCosign} onChange={(e) => setAskCosign(e.target.checked)}>Request co-signature</Checkbox>}
          {willCosign && (
            <Field label="Co-signer" id="cln-cosigner">
              <UserInput id="cln-cosigner" value={cosignerId ?? undefined} onChange={(v) => setCosignerId((v as string) ?? null)} />
            </Field>
          )}
        </div>
        <div className="cln-attest">
          <div>Signing as <strong>{meta.user.name}{credentials ? `, ${credentials}` : ''}</strong> · {formatDateTime(new Date().toISOString())}</div>
          <Checkbox checked={attest} onChange={(e) => setAttest(e.target.checked)}>I attest that I wrote this note and that it is accurate and complete.</Checkbox>
        </div>
        {error && <Alert type="error" showIcon title={error} />}
      </div>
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
    <Drawer open={open} onClose={onClose} title={<span><HistoryOutlined /> Versions</span>} size="large" destroyOnHidden>
      <Loadable query={versions} isEmpty={(d) => !d.versions.length} empty={<Blank>No versions yet</Blank>}>
        {(data) => (
          <Collapse
            accordion className="cln-versions"
            items={data.versions.map((v, index) => ({
              key: v.id,
              label: <div className="cln-version-head"><strong>Version {v.version}</strong>{index === 0 && <Tag color="green" variant="outlined">Latest</Tag>}<span>{reasonLabel(v.reason)}</span><span className="cl-muted">{formatDateTime(v.saved_at)}{v.saved_by_name ? ` · ${v.saved_by_name}` : ''}</span></div>,
              children: (
                <div className="cl-stack-sm">
                  <NoteDocument note={{ ...(v.snapshot as NoteRow), id: noteId, status: 'draft', _labels: {} } as NoteRow} template={template} billing={false} signatures={false} idPrefix={`v${v.version}`} />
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
        children: <div className="cl-stack-sm"><div className="cl-muted cl-small">{n.number} · {timeRange(n)}</div>{n.shared_section && <div className="cl-pre">{n.shared_section}</div>}<div className="cl-pre">{n.narrative || 'No text'}</div>{n.plan && <div className="cl-pre"><strong>Plan:</strong> {n.plan}</div>}<Link to={`/notes/${n.id}`} target="_blank">Open note</Link></div>,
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

export { NoteTags };
