// The review queue: co-signatures, care plan approvals and assessments to review, with keyboard-friendly approve and return. A review opens with what
// changed since the last one and the agency's checklist. Precedent: a pull request on GitHub, where the reviewer sees the changes since their last look.
import { Icon } from '../../../ui/Icon';
import { recordPath as pageOfRecord } from '../../../platform/FieldValue';
import { quoted } from '../../../lib/quote';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Grid, Modal, Segmented, Select, Skeleton, Typography } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { formatDate, formatDateTime, formatTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { UserInput } from '../../../platform/FieldInput';
import { Facts, Fold, MoreActions, Nothing, Notice, Section, Status } from '../../../ui/Page';
import { act } from '../../cards/data';
import '../../../styles/supervision.css';
import { cPost, errorText, useClinical, useRefreshClinical, type ResponseView } from '../api';
import { FormRenderer, ScoreDisplay } from '../FormRenderer';
import type { FormDefinition } from '../forms-eval';
import { Blank, Facts as PaperFacts, Loadable, LoadError, MemberLink, PickTag, useAsk, usePickLabel } from '../shared';

export interface ReviewItem {
  id: string; number: string; type: string; object: string; record_id: string; summary: string | null; status: string; round: number | null; requested_at: string; requested_by: string;
  requested_by_name: string | null; reviewer_id: string | null; reviewer_name: string | null; due_date: string | null; decided_at: string | null; comment: string | null; member_id: string | null;
  /** The name the member goes by, then the family name: ready from the server. */ member_name: string | null; episode_id: string | null; days_waiting: number | null;
  history: Array<{ at?: string; by_name?: string; action?: string; comment?: string | null; decision?: string }> | null;
}
interface QueueView { scope: string; items: ReviewItem[]; counts: Record<string, number>; total: number }
type Scope = 'mine' | 'all' | 'sent';

export const recordPath = (object: string, id: string, item?: { episode_id?: string | null; member_id?: string | null }) => (object === 'case_closing' && item?.episode_id ? `/closing/${item.episode_id}` : object === 'authorization' && item?.member_id ? `/o/member/${item.member_id}?tab=case-authorization` : object === 'note' ? `/notes/${id}` : object === 'care_plan' ? `/care-plans/${id}` : object === 'form_response' ? `/forms/responses/${id}` : object === 'plan_form' ? `/plan-forms/${id}` : pageOfRecord(object, id));
const waitingTone = (days: number) => (days >= 7 ? 'bad' as const : days >= 3 ? 'warn' as const : 'none' as const);
const HISTORY_WORDS: Record<string, string> = { sent: 'Submitted', requested: 'Submitted', submitted: 'Submitted', resubmitted: 'Resubmitted', approved: 'Approved', returned: 'Returned', reassigned: 'Reassigned', cancelled: 'Canceled' };

// ----- What is being reviewed -----
interface NoteView { note: RecordRow; template: { definition: FormDefinition; version: number } | null; goals: Array<{ id: string; goal?: string; _name?: string }>; warnings: Array<{ message?: string } | string> }
function NotePreview({ id }: { id: string }) {
  const query = useClinical<NoteView>(['note', id], `/notes/${id}`);
  const label = usePickLabel();
  return (
    <Loadable query={query}>
      {({ note, template, warnings }) => (
        <div className="cl-stack">
          <PaperFacts columns={3} items={[
            { label: 'Note', value: `${String(note.number ?? '')} ${label('note_type', note.type)}` },
            { label: 'Date of service', value: formatDate(note.service_date) },
            { label: 'Time', value: note.start_time ? `${formatTime(String(note.start_time).slice(0, 5))}${note.end_time ? ` to ${formatTime(String(note.end_time).slice(0, 5))}` : ''}${note.duration_minutes ? ` (${String(note.duration_minutes)} min)` : ''}` : null },
            { label: 'Contact method', value: label('outreach_method', note.contact_method) },
            { label: 'Place of service', value: label('place_of_service', note.place_of_service) },
            { label: 'Encounter status', value: <PickTag list="encounter_status" value={note.encounter_status} /> },
            { label: 'Author', value: `${String(note.signer_name ?? note._labels?.author_id ?? '')}${note.signature_credentials ? `, ${String(note.signature_credentials)}` : ''}` },
            { label: 'Signed', value: formatDateTime(note.signed_at) },
            { label: 'ECM core services', value: Array.isArray(note.core_services) && note.core_services.length ? (note.core_services as string[]).map((v) => label('ecm_core_service', v)).join('; ') : null },
            note.participants ? { label: 'Participants', value: String(note.participants) } : null,
            note.billable !== null ? { label: 'Billing', value: note.billable ? `Billable${note.service_code ? ` · ${String(note.service_code)}` : ''}${note.units ? ` · ${String(note.units)} units` : ''}` : 'Not billable' } : null,
          ]} />
          {note.late_entry === true && <p className="sv-said">Late entry, written {formatDateTime(note.entered_at)}{note.late_entry_reason ? `: ${String(note.late_entry_reason)}` : ''}</p>}
          {note.sensitive === true && <p className="sv-said">Restricted note</p>}
          {note.cosign_reason ? <Typography.Text type="secondary">Co-signature reason: {String(note.cosign_reason)}</Typography.Text> : null}
          {warnings.length > 0 && <ul className="cls-warnings">{warnings.map((w, i) => <li key={i}>{typeof w === 'string' ? w : w.message}</li>)}</ul>}
          {note.shared_section ? <section><h3>Shared group section</h3><p className="l-m0 l-any l-preline">{String(note.shared_section)}</p></section> : null}
          {template && note.content
            ? <FormRenderer def={template.definition} answers={(note.content ?? {}) as Record<string, unknown>} readOnly idPrefix={`rq-${id}`} />
            : <section><h3>Narrative</h3><p className="l-m0 l-any l-preline">{String(note.narrative ?? '') || 'No text'}</p></section>}
          {!template && note.member_response ? <section><h3>Member response</h3><p className="l-m0 l-any l-preline">{String(note.member_response)}</p></section> : null}
          {!template && note.plan ? <section><h3>Plan</h3><p className="l-m0 l-any l-preline">{String(note.plan)}</p></section> : null}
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
          <PaperFacts columns={3} items={[
            { label: 'Care plan', value: `${String(plan.number ?? '')} v${String(plan.version ?? 1)}` },
            { label: 'Plan start', value: formatDate(plan.start_date) },
            { label: 'Author', value: plan._labels?.author_id },
            { label: 'Goals', value: goals.length },
            { label: 'Actions', value: goals.reduce((n, g) => n + (g.interventions?.length ?? 0), 0) },
            { label: 'Care team', value: team.length },
            { label: 'Member participated', value: plan.member_participated === true ? 'Yes' : plan.member_participated === false ? 'No' : null },
            { label: 'Member signature', value: plan.member_signed_at ? `Signed ${formatDate(plan.member_signed_at)}` : plan.member_declined_signature ? 'Member declined to sign' : 'Not signed' },
            plan.change_reason ? { label: 'Change reason', value: String(plan.change_reason) } : null,
          ]} />
          {problems.length > 0 && <ul className="cls-warnings">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
          {domainCoverage.some((d) => d.state === 'missing') && <Typography.Text type="secondary">Domains without a goal or “no need”: {domainCoverage.filter((d) => d.state === 'missing').map((d) => d.label).join(', ')}</Typography.Text>}
          <section>
            <h3>Goals</h3>
            {goals.length === 0 ? <Blank>No goals</Blank> : (
              <ol className="sv-goals">
                {goals.map((g) => (
                  <li key={g.id}>
                    <div><b>{String(g.goal ?? '')}</b> <span>({label('care_domain', g.domain)})</span>{g.target_date ? <Typography.Text type="secondary"> by {formatDate(g.target_date)}</Typography.Text> : null}</div>
                    {g.member_words ? <div className="l-faint">Member’s words: {quoted(g.member_words)}</div> : null}
                    {(g.interventions ?? []).length > 0 && <ul>{g.interventions.map((i) => <li key={i.id}>{String(i.description ?? '')}{i.frequency ? ` · ${String(i.frequency)}` : ''}{i.due_date ? ` · due ${formatDate(i.due_date)}` : ''}</li>)}</ul>}
                  </li>
                ))}
              </ol>
            )}
          </section>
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
            {watermark && <Status tone="bad">{watermark}</Status>}
            <PaperFacts columns={3} items={[
              { label: 'Form', value: `${response.number} ${response.form_name}` },
              { label: 'Date administered', value: formatDate(response.administered_on) },
              { label: 'Status', value: <PickTag list="form_response_status" value={response.status} /> },
              { label: 'Completed by', value: <PickTag list="form_fill_source" value={response.fill_source} /> },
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

interface ChangeLine { field: string; label: string; from: string | null; to: string | null; inside?: string[] }
interface CheckItem { label: string; done: boolean; ask?: boolean; by?: string | null; at?: string | null }
interface Review { checklist: CheckItem[]; changes: { at: string; by: string | null; decision: string; comment: string | null; lines: ChangeLine[] } | null; facts: ChangeLine[] }

const Changed = ({ lines }: { lines: ChangeLine[] }) => (
  <dl className="sv-changes l-grid l-g12 l-m0">{lines.map((l, i) => <div key={`${l.field}-${i}`}><dt>{l.label}</dt><dd>{l.inside ? l.inside.join('\n') : <>{l.from && <del>{l.from}</del>}{l.from && l.to && ' '}{l.to ? <ins>{l.to}</ins> : 'Removed'}</>}</dd></div>)}</dl>
);

function Detail({ item, canDecide, onApprove, onReturn, onReassign, busy }: { item: ReviewItem; canDecide: boolean; onApprove: () => void; onReturn: () => void; onReassign: () => void; busy: boolean }) {
  const { meta } = useMeta(); const { message } = App.useApp(); const client = useQueryClient(); const navigate = useNavigate(); const label = usePickLabel();
  const own = item.requested_by === meta.user.id; const pending = item.status === 'pending'; const key = ['clinical', 'review', item.id, item.round];
  const review = useQuery({ queryKey: key, queryFn: () => act<Review>('show_review', { id: item.id }) });
  const checks = review.data?.checklist ?? []; const left = checks.filter((c) => c.ask && !c.done).length; const changes = review.data?.changes;
  const tick = async (line: number, done: boolean) => { try { const r = await act<{ checklist: CheckItem[] }>('tick_review_item', { id: item.id, line, done }); client.setQueryData(key, (was: Review | undefined) => was && { ...was, checklist: r.checklist }); } catch (e) { void message.error(errorText(e)); } };
  const open = recordPath(item.object, item.record_id, item);
  return (
    <article className="sv-item l-min0">
      <header className="sv-head">
        <div><h2>{item.member_name && item.type !== 'other' ? `${item.member_name}’s ${label('review_item_type', item.type).toLowerCase()}` : item.summary || item.number} {!pending && <PickTag list="review_item_status" value={item.status} />}</h2>
          <p>{item.member_name && item.type !== 'other' ? item.summary || item.number : label('review_item_type', item.type)}{item.member_id && <>, <MemberLink id={item.member_id} name={item.member_name ? `${item.member_name}’s record` : null} /></>}. Sent by {item.requested_by_name ?? 'somebody who left'} on {formatDateTime(item.requested_at)}. Reviewer: {item.reviewer_name ?? 'nobody yet'}{item.due_date ? `. Due ${formatDate(item.due_date)}` : ''}.</p></div>
        <div className="sv-do">
          {pending && canDecide && !own && <><Button disabled={busy} onClick={onReturn}>Return</Button><Button type="primary" loading={busy} disabled={left > 0 || !review.data} onClick={onApprove}>{item.type === 'cosign' ? 'Co-sign' : 'Approve'}</Button></>}
          <MoreActions items={[{ key: 'open', label: 'Open record', onClick: () => void navigate(open) }, ...(pending && canDecide ? [{ key: 'swap', label: 'Reassign', disabled: busy, onClick: onReassign }] : [])]} />
        </div>
      </header>
      <Notice of={[
        review.error && { tone: 'bad', title: 'The checklist and the changes could not be loaded', why: pending && canDecide && !own ? 'It can be approved once they show.' : undefined, action: <Button size="small" onClick={() => void review.refetch()}>Try again</Button> },
        pending && canDecide && own && { tone: 'info', title: 'You sent this. Somebody else decides.' },
        pending && canDecide && !own && left > 0 && { tone: 'info', title: `Tick the checklist before you ${item.type === 'cosign' ? 'co-sign' : 'approve'}` },
        !pending && item.comment && { tone: 'info', title: `Comment of the reviewer: ${item.comment}` },
      ]} />
      {changes && <Section title={changes.decision === 'returned' ? 'Changed since it was returned' : 'Changed since the approved version'} count={changes.lines.length}>
        {changes.at && <p className="sv-said">{changes.decision === 'returned' ? 'Returned' : 'Approved'}{changes.by ? ` by ${changes.by}` : ''} on {formatDateTime(changes.at)}{changes.comment ? <>: {quoted(changes.comment)}</> : '.'}</p>}
        {changes.lines.length ? <Changed lines={changes.lines} /> : <p className="sv-said">Nothing changed.</p>}
      </Section>}
      {checks.length > 0 && <Section title="Checklist">
        <ul className="sv-checks l-list l-grid l-g8">{checks.map((c, i) => <li key={i}>{c.ask ? <Checkbox checked={c.done} disabled={!pending || !canDecide || own} onChange={(e) => void tick(i, e.target.checked)}>{c.label}</Checkbox> : c.label}{c.ask && c.done && c.by && <small>{c.by}, {formatDateTime(c.at)}</small>}</li>)}</ul>
      </Section>}
      <Section title={item.object === 'note' ? 'Note' : item.object === 'care_plan' ? 'Care plan' : item.object === 'form_response' ? 'Form' : item.object === 'case_closing' ? 'Closure' : 'Record'}>
        {item.object === 'note' ? <NotePreview id={item.record_id} /> : item.object === 'care_plan' ? <PlanPreview id={item.record_id} /> : item.object === 'form_response' ? <ResponsePreview id={item.record_id} />
          : review.isLoading ? <Skeleton active /> : <><Facts items={(review.data?.facts ?? []).map((f) => [f.label, <span key="v" className="l-m0 l-any l-preline">{f.to}</span>])} /><Link to={open}>Open record</Link></>}
      </Section>
      {(item.history ?? []).length > 0 && <Fold title="History" summary={`${(item.history ?? []).length} entries`}>
        <ul className="sv-past l-list l-grid l-g8">{(item.history ?? []).map((h, i) => <li key={i}><b>{HISTORY_WORDS[h.action ?? h.decision ?? ''] ?? 'Updated'}</b>{h.by_name ? ` by ${h.by_name}` : ''}{h.at ? `, ${formatDateTime(h.at)}` : ''}{h.comment && <span>{quoted(h.comment)}</span>}</li>)}</ul>
      </Fold>}
    </article>
  );
}

export function ReviewQueue() {
  const { can, meta, picklist } = useMeta();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const screens = Grid.useBreakpoint();
  const ask = useAsk(); const pickLabel = usePickLabel();
  const refresh = useRefreshClinical();
  const supervisor = can('notes.cosign');
  const [scope, setScope] = useState<Scope>(supervisor ? 'mine' : 'sent');
  const [type, setType] = useState<string | undefined>();
  const [status, setStatus] = useState('pending');
  const [asked] = useSearchParams(); const [selectedId, setSelectedId] = useState<string | null>(asked.get('item'));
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
    if (item.requested_by === meta.user.id) { message.warning('You submitted this item. Another reviewer must decide.'); return; }
    dialogOpen.current = true;
    const approving = decision === 'approved';
    const comment = await ask(approving
      ? { title: item.type === 'cosign' ? `Co-sign ${item.summary ?? 'this note'}?` : `Approve ${item.summary ?? 'this item'}?`, label: 'Comment', okText: item.type === 'cosign' ? 'Co-sign' : 'Approve', rows: 3, intro: item.type === 'cosign' ? undefined : <Typography.Paragraph type="secondary">Approving doesn’t sign the plan form.</Typography.Paragraph> }
      : { title: `Return ${item.summary ?? 'this item'}`, label: 'Comments', okText: 'Return', required: true });
    dialogOpen.current = false;
    if (comment === null) return;
    setBusy(true);
    try {
      await cPost(`/review-queue/${item.id}/decide`, { decision, comment: comment || null });
      message.success(approving ? (item.type === 'cosign' ? 'Note co-signed' : 'Approved') : 'Returned');
      const index = items.findIndex((i) => i.id === item.id);
      setSelectedId(items[index + 1]?.id ?? items[index - 1]?.id ?? null);
      refresh();
    } catch (e) { message.error(errorText(e, 'Could not save the decision.')); }
    finally { setBusy(false); }
  }, [ask, items, message, meta.user.id, refresh]);

  const saveReassign = async () => {
    if (!reassign?.reviewerId) return;
    setBusy(true);
    try { await cPost(`/review-queue/${reassign.item.id}/reassign`, { reviewerId: reassign.reviewerId }); message.success('Reassigned'); setReassign(null); refresh(); }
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
    <div className="sv-list" role="listbox" aria-label="Review items" tabIndex={0}>
      {items.map((item) => (
        <button key={item.id} id={`cls-item-${item.id}`} type="button" role="option" aria-selected={selected?.id === item.id} onClick={() => setSelectedId(item.id)}>
          <span><b>{item.member_name || item.summary || item.number}</b>{item.days_waiting !== null ? <Status tone={waitingTone(item.days_waiting)}>{item.days_waiting === 0 ? 'Today' : `${item.days_waiting} day${item.days_waiting === 1 ? '' : 's'}`}</Status> : <PickTag list="review_item_status" value={item.status} />}</span>
          {item.member_name && <small className="sv-what">{item.summary || item.number}</small>}
          <small>{pickLabel('review_item_type', item.type)} · {item.requested_by_name ?? 'Unknown'}, {formatDate(item.requested_at)}{(item.round ?? 1) > 1 ? ', sent again' : ''}{scope !== 'mine' && item.reviewer_name ? `. Reviewer: ${item.reviewer_name}` : ''}</small>
        </button>
      ))}
    </div>
  );

  return (
    <div>
      <div className={`sv-bar${selected && !wide ? ' is-away' : ''}`}>
        <Segmented<Scope>
          value={scope} onChange={(v) => { setScope(v); setSelectedId(null); }} aria-label="Scope"
          options={[...(supervisor ? [{ value: 'mine' as const, label: 'Assigned to me' }, { value: 'all' as const, label: 'All' }] : []), { value: 'sent' as const, label: 'Submitted by me' }]}
        />
        <Select aria-label="Review type" allowClear placeholder="Review type" value={type} onChange={(v) => { setType(v); setSelectedId(null); }} options={typeOptions.map((o) => ({ ...o, label: status === 'pending' && counts[o.value] ? `${o.label} (${counts[o.value]})` : o.label }))} />
        <Select aria-label="Status" value={status} onChange={(v) => { setStatus(v); setSelectedId(null); }} options={[{ value: 'pending', label: 'Pending' }, { value: 'approved', label: 'Approved' }, { value: 'returned', label: 'Returned' }]} />
        {supervisor && wide && status === 'pending' && (
          <span className="sv-keys" aria-label="Keyboard shortcuts"><kbd className="ss-kbd">J</kbd><kbd className="ss-kbd">K</kbd> move <kbd className="ss-kbd">A</kbd> approve <kbd className="ss-kbd">R</kbd> return <kbd className="ss-kbd">Enter</kbd> open</span>
        )}
      </div>
      {query.error && !query.data ? <LoadError error={query.error} onRetry={() => void query.refetch()} />
        : query.isLoading ? <Skeleton active />
          : items.length === 0 ? <Nothing title={status === 'pending' ? 'No pending reviews' : 'No reviews'} />
            : wide ? (
              <div className="sv-split">
                {list}
                <div>{selected && <Detail key={selected.id} item={selected} canDecide={supervisor} busy={busy} onApprove={() => void decide(selected, 'approved')} onReturn={() => void decide(selected, 'returned')} onReassign={() => setReassign({ item: selected, reviewerId: null })} />}</div>
              </div>
            ) : (
              <div className="cl-stack">
                {selected
                  ? <><Button type="text" className="sv-back" icon={<Icon name="back" />} onClick={() => setSelectedId(null)}>Review queue ({items.length})</Button><Detail key={selected.id} item={selected} canDecide={supervisor} busy={busy} onApprove={() => void decide(selected, 'approved')} onReturn={() => void decide(selected, 'returned')} onReassign={() => setReassign({ item: selected, reviewerId: null })} /></>
                  : list}
              </div>
            )}
      <Modal
        title="Reassign reviewer" open={Boolean(reassign)} onCancel={() => setReassign(null)} okText="Reassign" confirmLoading={busy} okButtonProps={{ disabled: !reassign?.reviewerId }} onOk={() => void saveReassign()} destroyOnHidden
      >
        <div className="l-grid l-g8">
          <Typography.Text type="secondary">{reassign?.item.summary}</Typography.Text>
          <label className="cl-ask-label" htmlFor="cls-reassign">New reviewer</label>
          <UserInput reviewers={{ episode: reassign?.item.episode_id }} id="cls-reassign" value={reassign?.reviewerId ?? undefined} onChange={(v) => setReassign((r) => (r ? { ...r, reviewerId: (v as string) ?? null } : r))} />
        </div>
      </Modal>
    </div>
  );
}
