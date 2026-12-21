// The review queue: co-signatures, care plan approvals and assessments to review, with keyboard-friendly approve and return.
import { CheckOutlined, ExportOutlined, RollbackOutlined, SwapOutlined } from '@ant-design/icons';
import { App, Button, Card, Empty, Grid, Modal, Segmented, Select, Tag, Timeline, Typography } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { formatDate, formatDateTime, formatTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { UserInput } from '../../../platform/FieldInput';
import { cPost, errorText, useClinical, useRefreshClinical, type ResponseView } from '../api';
import { FormRenderer, ScoreDisplay } from '../FormRenderer';
import type { FormDefinition } from '../forms-eval';
import { Blank, Facts, Loadable, LoadError, MemberLink, PickTag, StatTile, useAsk, usePickLabel } from '../shared';

export interface ReviewItem {
  id: string; number: string; type: string; object: string; record_id: string; summary: string | null; status: string; round: number | null; requested_at: string; requested_by: string;
  requested_by_name: string | null; reviewer_id: string | null; reviewer_name: string | null; due_date: string | null; decided_at: string | null; comment: string | null; member_id: string | null;
  first_name: string | null; last_name: string | null; episode_id: string | null; days_waiting: number | null;
  history: Array<{ at?: string; by_name?: string; action?: string; comment?: string | null; decision?: string }> | null;
}
interface QueueView { scope: string; items: ReviewItem[]; counts: Record<string, number>; total: number }
type Scope = 'mine' | 'all' | 'sent';

const memberName = (r: { first_name: string | null; last_name: string | null }) => [r.last_name, r.first_name].filter(Boolean).join(', ');
export const recordPath = (object: string, id: string, item?: { episode_id?: string | null; member_id?: string | null }) => (object === 'case_closing' && item?.episode_id ? `/closing/${item.episode_id}` : object === 'authorization' && item?.member_id ? `/o/member/${item.member_id}?tab=case#authorization` : object === 'note' ? `/notes/${id}` : object === 'care_plan' ? `/care-plans/${id}` : object === 'form_response' ? `/forms/responses/${id}` : object === 'plan_form' ? `/plan-forms/${id}` : `/o/${object}/${id}`);
const waitingTone = (days: number | null) => (days === null ? undefined : days >= 7 ? 'red' : days >= 3 ? 'gold' : undefined);
const HISTORY_WORDS: Record<string, string> = { sent: 'Sent for review', requested: 'Sent for review', submitted: 'Sent for review', resubmitted: 'Sent again', approved: 'Approved', returned: 'Returned for changes', reassigned: 'Moved to another reviewer', cancelled: 'Cancelled' };

// ----- What is being reviewed -----
interface NoteView { note: RecordRow; template: { definition: FormDefinition; version: number } | null; goals: Array<{ id: string; goal?: string; _name?: string }>; warnings: Array<{ message?: string } | string> }
function NotePreview({ id }: { id: string }) {
  const query = useClinical<NoteView>(['note', id], `/notes/${id}`);
  const label = usePickLabel();
  return (
    <Loadable query={query}>
      {({ note, template, warnings }) => (
        <div className="cl-stack">
          <Facts columns={3} items={[
            { label: 'Note', value: `${String(note.number ?? '')} ${label('note_type', note.type)}` },
            { label: 'Date of service', value: formatDate(note.service_date) },
            { label: 'Time', value: note.start_time ? `${formatTime(String(note.start_time).slice(0, 5))}${note.end_time ? ` to ${formatTime(String(note.end_time).slice(0, 5))}` : ''}${note.duration_minutes ? ` (${String(note.duration_minutes)} min)` : ''}` : null },
            { label: 'How', value: label('outreach_method', note.contact_method) },
            { label: 'Place of service', value: label('place_of_service', note.place_of_service) },
            { label: 'Did the contact happen?', value: <PickTag list="encounter_status" value={note.encounter_status} /> },
            { label: 'Written by', value: `${String(note.signer_name ?? note._labels?.author_id ?? '')}${note.signature_credentials ? `, ${String(note.signature_credentials)}` : ''}` },
            { label: 'Signed by the author', value: formatDateTime(note.signed_at) },
            { label: 'ECM core services', value: Array.isArray(note.core_services) && note.core_services.length ? (note.core_services as string[]).map((v) => label('ecm_core_service', v)).join('; ') : null },
            note.participants ? { label: 'Who took part', value: String(note.participants) } : null,
            note.billable !== null ? { label: 'Billing', value: note.billable ? `Billable${note.service_code ? `, ${String(note.service_code)}` : ''}${note.units ? `, ${String(note.units)} units` : ''}` : 'Not billable' } : null,
          ]} />
          {note.late_entry === true && <Tag color="gold" variant="outlined" className="cls-inline-tag">Late entry: written {formatDateTime(note.entered_at)}{note.late_entry_reason ? `. ${String(note.late_entry_reason)}` : ''}</Tag>}
          {note.sensitive === true && <Tag color="purple" variant="outlined" className="cls-inline-tag">Restricted note</Tag>}
          {note.cosign_reason ? <Typography.Text type="secondary">Why it needs a co-signature: {String(note.cosign_reason)}</Typography.Text> : null}
          {warnings.length > 0 && <ul className="cls-warnings">{warnings.map((w, i) => <li key={i}>{typeof w === 'string' ? w : w.message}</li>)}</ul>}
          {note.shared_section ? <section><Typography.Title level={5} className="cls-sub">What the group did</Typography.Title><p className="cl-pre">{String(note.shared_section)}</p></section> : null}
          {template && note.content
            ? <FormRenderer def={template.definition} answers={(note.content ?? {}) as Record<string, unknown>} readOnly idPrefix={`rq-${id}`} />
            : <section><Typography.Title level={5} className="cls-sub">Note</Typography.Title><p className="cl-pre">{String(note.narrative ?? '') || 'Nothing was written.'}</p></section>}
          {!template && note.member_response ? <section><Typography.Title level={5} className="cls-sub">Member’s response</Typography.Title><p className="cl-pre">{String(note.member_response)}</p></section> : null}
          {!template && note.plan ? <section><Typography.Title level={5} className="cls-sub">Plan</Typography.Title><p className="cl-pre">{String(note.plan)}</p></section> : null}
        </div>
      )}
    </Loadable>
  );
}

interface PlanView { plan: RecordRow; goals: Array<RecordRow & { interventions: RecordRow[] }>; team: RecordRow[]; problems: string[]; domainCoverage: Array<{ key: string; label: string; state: string }> }
function PlanPreview({ id }: { id: string }) {
  const query = useClinical<PlanView>(['care-plan', id], `/care-plans/${id}`);
  const label = usePickLabel();
  return (
    <Loadable query={query}>
      {({ plan, goals, team, problems, domainCoverage }) => (
        <div className="cl-stack">
          <Facts columns={3} items={[
            { label: 'Care plan', value: `${String(plan.number ?? '')} version ${String(plan.version ?? 1)}` },
            { label: 'Plan start', value: formatDate(plan.start_date) },
            { label: 'Written by', value: plan._labels?.author_id },
            { label: 'Goals', value: goals.length },
            { label: 'Actions', value: goals.reduce((n, g) => n + (g.interventions?.length ?? 0), 0) },
            { label: 'Care team', value: team.length },
            { label: 'Member took part', value: plan.member_participated === true ? 'Yes' : plan.member_participated === false ? 'No' : null },
            { label: 'Member signature', value: plan.member_signed_at ? `Signed ${formatDate(plan.member_signed_at)}` : plan.member_declined_signature ? 'Member declined to sign' : 'Not signed yet' },
            plan.change_reason ? { label: 'Why this version was started', value: String(plan.change_reason) } : null,
          ]} />
          {problems.length > 0 && <ul className="cls-warnings">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
          {domainCoverage.some((d) => d.state === 'missing') && <Typography.Text type="secondary">Areas with no goal and no “no need” recorded: {domainCoverage.filter((d) => d.state === 'missing').map((d) => d.label).join(', ')}.</Typography.Text>}
          <section>
            <Typography.Title level={5} className="cls-sub">Goals</Typography.Title>
            {goals.length === 0 ? <Blank>No goals on this plan.</Blank> : (
              <ol className="cls-goals">
                {goals.map((g) => (
                  <li key={g.id}>
                    <div><Typography.Text strong>{String(g.goal ?? '')}</Typography.Text> <Tag variant="outlined">{label('care_domain', g.domain)}</Tag>{g.target_date ? <Typography.Text type="secondary"> by {formatDate(g.target_date)}</Typography.Text> : null}</div>
                    {g.member_words ? <div className="cl-muted">In the member’s words: “{String(g.member_words)}”</div> : null}
                    {(g.interventions ?? []).length > 0 && <ul>{g.interventions.map((i) => <li key={i.id}>{String(i.description ?? '')}{i.frequency ? `, ${String(i.frequency)}` : ''}{i.due_date ? `, due ${formatDate(i.due_date)}` : ''}</li>)}</ul>}
                  </li>
                ))}
              </ol>
            )}
          </section>
          <Typography.Text type="secondary">Open the care plan to read every section and to see what changed since the last version.</Typography.Text>
        </div>
      )}
    </Loadable>
  );
}

function ResponsePreview({ id }: { id: string }) {
  const query = useClinical<ResponseView>(['response', id], `/responses/${id}`);
  return (
    <Loadable query={query}>
      {({ response, definition, evaluation, watermark }) => {
        const scoreKey = Object.keys(evaluation?.scores ?? {})[0];
        return (
          <div className="cl-stack">
            {watermark && <Tag color="red" variant="outlined" className="cls-inline-tag">{watermark}</Tag>}
            <Facts columns={3} items={[
              { label: 'Form', value: `${response.number} ${response.form_name}` },
              { label: 'Date given', value: formatDate(response.administered_on) },
              { label: 'Status', value: <PickTag list="form_response_status" value={response.status} /> },
              { label: 'Filled in by', value: <PickTag list="form_fill_source" value={response.fill_source} /> },
              { label: 'Completed', value: formatDateTime(response.completed_at) },
              { label: 'Signed', value: response.signed_at ? `${response.signer_name ?? ''} ${formatDateTime(response.signed_at)}` : null },
            ]} />
            {scoreKey && <ScoreDisplay evaluation={evaluation} scoreKey={scoreKey} />}
            {evaluation?.stop && <Typography.Text type="warning">{evaluation.stop.message}</Typography.Text>}
            {(evaluation?.alerts ?? []).length > 0 && <ul className="cls-warnings">{evaluation!.alerts.map((a) => <li key={a.key}>{a.message}</li>)}</ul>}
            <FormRenderer def={definition} answers={response.answers ?? {}} evaluation={evaluation} readOnly idPrefix={`rq-${id}`} />
          </div>
        );
      }}
    </Loadable>
  );
}

function Detail({ item, canDecide, onApprove, onReturn, onReassign, busy }: { item: ReviewItem; canDecide: boolean; onApprove: () => void; onReturn: () => void; onReassign: () => void; busy: boolean }) {
  const { meta } = useMeta();
  const own = item.requested_by === meta.user.id;
  const pending = item.status === 'pending';
  return (
    <Card
      className="cl-card cls-detail" size="small"
      title={<span className="cls-detail-title"><PickTag list="review_item_type" value={item.type} /> <span>{item.summary || item.number}</span></span>}
      extra={<Link to={recordPath(item.object, item.record_id, item)}><Button size="small" icon={<ExportOutlined />}>Open</Button></Link>}
    >
      <div className="cl-stack">
        <Facts columns={4} items={[
          { label: 'Member', value: item.member_id ? <MemberLink id={item.member_id} name={memberName(item)} /> : null },
          { label: 'Sent by', value: item.requested_by_name },
          { label: 'Sent', value: formatDateTime(item.requested_at) },
          { label: 'Reviewer', value: item.reviewer_name ?? 'Anyone who can review' },
          item.round && item.round > 1 ? { label: 'Round', value: `${item.round} (sent again after changes)` } : null,
          item.due_date ? { label: 'Due', value: formatDate(item.due_date) } : null,
          !pending ? { label: 'Decision', value: <PickTag list="review_item_status" value={item.status} /> } : null,
          !pending && item.comment ? { label: 'Reviewer comment', value: item.comment } : null,
        ]} />
        {pending && canDecide && (
          <div className="cls-decide">
            {own
              ? <Typography.Text type="secondary">You sent this, so someone else must review it.</Typography.Text>
              : <>
                <Button type="primary" icon={<CheckOutlined />} loading={busy} onClick={onApprove}>{item.type === 'cosign' ? 'Co-sign' : 'Approve'}</Button>
                <Button icon={<RollbackOutlined />} disabled={busy} onClick={onReturn}>Return with comments</Button>
              </>}
            <Button type="text" icon={<SwapOutlined />} disabled={busy} onClick={onReassign}>Give to another reviewer</Button>
          </div>
        )}
        <div className="cls-preview">
          {item.object === 'note' ? <NotePreview id={item.record_id} />
            : item.object === 'care_plan' ? <PlanPreview id={item.record_id} />
              : item.object === 'form_response' ? <ResponsePreview id={item.record_id} />
                : item.object === 'plan_form' ? <Typography.Text type="secondary">This is the health plan’s own assessment form. Open it to read every page, then approve it or return it here or on the form.</Typography.Text>
                  : item.object === 'case_closing' ? <Typography.Text type="secondary">A case closure. Open it to read the reasons, the discussion with the member, the handoff and what happened to each open task, then approve it or return it here or there.</Typography.Text>
                    : item.object === 'authorization' ? <Typography.Text type="secondary">A renewal packet. Open the member’s case to see the checklist, the decision that the member still needs the service and the care plan form, then approve it or return it.</Typography.Text>
                      : <Typography.Text type="secondary">Open the record to see what is being reviewed.</Typography.Text>}
        </div>
        {(item.history ?? []).length > 0 && (
          <section>
            <Typography.Title level={5} className="cls-sub">Review history</Typography.Title>
            <Timeline className="cls-history" items={(item.history ?? []).map((h) => ({ content: <span>{HISTORY_WORDS[h.action ?? h.decision ?? ''] ?? h.action ?? 'Updated'}{h.by_name ? ` by ${h.by_name}` : ''}{h.at ? `, ${formatDateTime(h.at)}` : ''}{h.comment ? <span className="cls-history-comment">“{h.comment}”</span> : null}</span> }))} />
          </section>
        )}
      </div>
    </Card>
  );
}

export function ReviewQueue() {
  const { can, meta, picklist } = useMeta();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const screens = Grid.useBreakpoint();
  const ask = useAsk();
  const refresh = useRefreshClinical();
  const supervisor = can('notes.cosign');
  const [scope, setScope] = useState<Scope>(supervisor ? 'mine' : 'sent');
  const [type, setType] = useState<string | undefined>();
  const [status, setStatus] = useState('pending');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reassign, setReassign] = useState<{ item: ReviewItem; reviewerId: string | null } | null>(null);
  const dialogOpen = useRef(false);
  const query = useClinical<QueueView>(['review-queue', scope, type, status], `/review-queue?scope=${scope}&status=${status}${type ? `&type=${type}` : ''}`, { keep: true });
  const items = useMemo(() => query.data?.items ?? [], [query.data]);
  const wide = Boolean(screens.lg);
  const selected = items.find((i) => i.id === selectedId) ?? (wide ? items[0] : undefined);
  const typeOptions = (picklist('review_item_type')?.options ?? []).map((o) => ({ value: o.value, label: o.label }));

  const decide = useCallback(async (item: ReviewItem, decision: 'approved' | 'returned') => {
    if (dialogOpen.current) return;
    if (item.requested_by === meta.user.id) { message.warning('You sent this, so someone else must review it.'); return; }
    dialogOpen.current = true;
    const approving = decision === 'approved';
    const comment = await ask(approving
      ? { title: item.type === 'cosign' ? `Co-sign ${item.summary ?? 'this note'}?` : `Approve ${item.summary ?? 'this item'}?`, label: 'Comment for the author', okText: item.type === 'cosign' ? 'Co-sign' : 'Approve', rows: 3, intro: <Typography.Paragraph type="secondary">{item.type === 'cosign' ? 'Your name, credentials and the time are stored with the note. Read the note before you co-sign.' : 'Your name and the time are stored with the approval. An approval is not a signature on a plan form.'}</Typography.Paragraph> }
      : { title: `Return ${item.summary ?? 'this item'} for changes`, label: 'What needs to change?', okText: 'Return', required: true, intro: <Typography.Paragraph type="secondary">The author gets a task with your comments and can send it again.</Typography.Paragraph> });
    dialogOpen.current = false;
    if (comment === null) return;
    setBusy(true);
    try {
      await cPost(`/review-queue/${item.id}/decide`, { decision, comment: comment || null });
      message.success(approving ? (item.type === 'cosign' ? 'Note co-signed' : 'Approved') : 'Returned to the author');
      const index = items.findIndex((i) => i.id === item.id);
      setSelectedId(items[index + 1]?.id ?? items[index - 1]?.id ?? null);
      refresh();
    } catch (e) { message.error(errorText(e, 'The decision could not be saved.')); }
    finally { setBusy(false); }
  }, [ask, items, message, meta.user.id, refresh]);

  const saveReassign = async () => {
    if (!reassign?.reviewerId) return;
    setBusy(true);
    try { await cPost(`/review-queue/${reassign.item.id}/reassign`, { reviewerId: reassign.reviewerId }); message.success('Moved to the new reviewer'); setReassign(null); refresh(); }
    catch (e) { message.error(errorText(e)); }
    finally { setBusy(false); }
  };

  // Keyboard: J/K or arrows move, A approves, R returns, Enter opens. Never while typing or while a dialog is open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey || dialogOpen.current || reassign) return;
      if (target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.closest('.ant-select, .ant-modal, .ant-drawer, .ant-picker, [role="tab"], [role="radio"]'))) return;
      if (!items.length) return;
      const index = selected ? items.findIndex((i) => i.id === selected.id) : -1;
      const go = (next: number) => {
        const item = items[Math.max(0, Math.min(items.length - 1, next))];
        if (!item) return;
        setSelectedId(item.id);
        document.getElementById(`cls-item-${item.id}`)?.scrollIntoView({ block: 'nearest' });
      };
      const key = e.key.toLowerCase();
      if (key === 'j' || e.key === 'ArrowDown') { e.preventDefault(); go(index + 1); }
      else if (key === 'k' || e.key === 'ArrowUp') { e.preventDefault(); go(index < 0 ? 0 : index - 1); }
      else if (selected && key === 'enter' && !(target && target.closest('button, a'))) { e.preventDefault(); navigate(recordPath(selected.object, selected.record_id, selected)); }
      else if (selected && supervisor && status === 'pending' && key === 'a') { e.preventDefault(); void decide(selected, 'approved'); }
      else if (selected && supervisor && status === 'pending' && key === 'r') { e.preventDefault(); void decide(selected, 'returned'); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [items, selected, supervisor, status, decide, navigate, reassign]);

  const counts = query.data?.counts ?? {};
  const list = (
    <div className="cls-queue-list" role="listbox" aria-label="Items waiting for review" tabIndex={0}>
      {items.map((item) => (
        <button
          key={item.id} id={`cls-item-${item.id}`} type="button" role="option" aria-selected={selected?.id === item.id}
          className={`cls-item${selected?.id === item.id ? ' cls-item-selected' : ''}`} onClick={() => setSelectedId(item.id)}
        >
          <span className="cls-item-top"><PickTag list="review_item_type" value={item.type} />{item.round && item.round > 1 ? <Tag variant="outlined">Round {item.round}</Tag> : null}
            {item.days_waiting !== null && <Tag color={waitingTone(item.days_waiting)} variant="outlined" className="cls-item-age">{item.days_waiting === 0 ? 'Today' : `${item.days_waiting} day${item.days_waiting === 1 ? '' : 's'} waiting`}</Tag>}
            {item.status !== 'pending' && <PickTag list="review_item_status" value={item.status} />}
          </span>
          <span className="cls-item-summary">{item.summary || item.number}</span>
          <span className="cls-item-meta">{memberName(item) || 'No member'} · sent by {item.requested_by_name ?? 'someone'} {formatDate(item.requested_at)}{scope !== 'mine' && item.reviewer_name ? ` · reviewer ${item.reviewer_name}` : ''}</span>
        </button>
      ))}
    </div>
  );

  return (
    <div className="cls-queue">
      <div className="cl-toolbar">
        <Segmented<Scope>
          value={scope} onChange={(v) => { setScope(v); setSelectedId(null); }} aria-label="Whose items"
          options={[...(supervisor ? [{ value: 'mine' as const, label: 'For me to review' }, { value: 'all' as const, label: 'Everyone’s' }] : []), { value: 'sent' as const, label: 'Sent by me' }]}
        />
        <Select aria-label="Type of review" className="cls-filter" allowClear placeholder="All types" value={type} onChange={(v) => { setType(v); setSelectedId(null); }} options={typeOptions} />
        <Select aria-label="Status" className="cls-filter" value={status} onChange={(v) => { setStatus(v); setSelectedId(null); }} options={[{ value: 'pending', label: 'Waiting' }, { value: 'approved', label: 'Approved' }, { value: 'returned', label: 'Returned for changes' }]} />
        {supervisor && wide && status === 'pending' && (
          <span className="cls-legend" aria-label="Keyboard shortcuts"><kbd className="ss-kbd">J</kbd><kbd className="ss-kbd">K</kbd> move <kbd className="ss-kbd">A</kbd> approve <kbd className="ss-kbd">R</kbd> return <kbd className="ss-kbd">Enter</kbd> open</span>
        )}
      </div>
      {status === 'pending' && Object.keys(counts).length > 0 && (
        <div className="cl-tiles">
          <StatTile label="Waiting in all" value={query.data?.total ?? 0} onClick={() => setType(undefined)} active={!type} />
          {Object.entries(counts).map(([key, count]) => <StatTile key={key} label={typeOptions.find((o) => o.value === key)?.label ?? key} value={count} onClick={() => setType(type === key ? undefined : key)} active={type === key} />)}
        </div>
      )}
      {query.error && !query.data ? <LoadError error={query.error} onRetry={() => void query.refetch()} />
        : query.isLoading ? <Card loading className="cl-card" />
          : items.length === 0 ? <Card className="cl-card"><Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={status === 'pending' ? (scope === 'sent' ? 'Nothing you sent is waiting for review.' : 'Nothing is waiting for review. You are all caught up.') : 'Nothing matches these filters.'} /></Card>
            : wide ? (
              <div className="cls-split">
                {list}
                <div className="cls-split-detail">{selected && <Detail key={selected.id} item={selected} canDecide={supervisor} busy={busy} onApprove={() => void decide(selected, 'approved')} onReturn={() => void decide(selected, 'returned')} onReassign={() => setReassign({ item: selected, reviewerId: null })} />}</div>
              </div>
            ) : (
              <div className="cl-stack">
                {selected
                  ? <><Button className="cls-back" onClick={() => setSelectedId(null)}>Back to the list ({items.length})</Button><Detail key={selected.id} item={selected} canDecide={supervisor} busy={busy} onApprove={() => void decide(selected, 'approved')} onReturn={() => void decide(selected, 'returned')} onReassign={() => setReassign({ item: selected, reviewerId: null })} /></>
                  : list}
              </div>
            )}
      <Modal
        title="Give to another reviewer" open={Boolean(reassign)} onCancel={() => setReassign(null)} okText="Move" confirmLoading={busy} okButtonProps={{ disabled: !reassign?.reviewerId }} onOk={() => void saveReassign()} destroyOnHidden
      >
        <div className="cl-ask">
          <Typography.Text type="secondary">{reassign?.item.summary}. Choose someone who can review and co-sign; the person who sent it cannot review it.</Typography.Text>
          <label className="cl-ask-label" htmlFor="cls-reassign">New reviewer</label>
          <UserInput id="cls-reassign" value={reassign?.reviewerId ?? undefined} onChange={(v) => setReassign((r) => (r ? { ...r, reviewerId: (v as string) ?? null } : r))} />
        </div>
      </Modal>
    </div>
  );
}
