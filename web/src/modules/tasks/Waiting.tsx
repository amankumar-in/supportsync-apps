// What waits for this person and is no task: approval requests and billing fixes. They stand in the one list of My tasks, as rows like the tasks around them, each with its
// kind, its day and its own action. An approval or a fix that also has a task in this person's list is one row: the server names the task (`task_id`, matched by the record),
// the row opens it, and the list of tasks leaves it out. Precedent: Epic In Basket, where messages of different kinds share one list and each kind keeps its own buttons.
import { DownOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Button, Tag } from 'antd';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { agencyToday, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { place, type Fix } from '../billing/MyServices';
import { AgeTag } from '../billing/shared';
import { currentStep, DecideButtons, type ApprovalActions } from '../workflow/approvals/common';
import type { ApprovalRequest } from '../workflow/types';

export type Kind = 'all' | 'task' | 'approve' | 'fix';
type Request = ApprovalRequest & { task_id?: string | null };

const NONE_A: Request[] = []; const NONE_F: Fix[] = [];
/** The approvals and billing fixes that wait for this person, and the tasks that are the same work as one of them. */
export function useWaitingRows() {
  const approvals = useQuery({ queryKey: ['approvals', 'requests', 'to_me'], queryFn: () => api<{ requests: Request[] }>('/api/approvals/requests?scope=to_me').then((r) => r.requests), refetchInterval: 60_000 });
  const fixes = useQuery({ queryKey: ['billing', 'fixes', 'mine'], queryFn: () => api<{ fixes: Fix[] }>('/api/billing/fixes/mine').then((r) => r.fixes), refetchInterval: 60_000 });
  const a = approvals.data ?? NONE_A; const f = fixes.data ?? NONE_F;
  /** Tasks that one of these rows already stands for. */
  const same = useMemo(() => [...new Set([...a.map((r) => r.task_id), ...f.map((x) => x.task_id)].filter((id): id is string => Boolean(id)))], [a, f]);
  return { approvals: a, fixes: f, same, failed: approvals.error ?? fixes.error, again: () => { void approvals.refetch(); void fixes.refetch(); } };
}

const has = (term: string, ...words: Array<string | null | undefined>) => !term || words.some((w) => w && w.toLowerCase().includes(term));

/** What the search of the list leaves of them. */
export function matching(rows: { approvals: Request[]; fixes: Fix[] }, q: string) {
  const term = q.trim().toLowerCase();
  return { approvals: rows.approvals.filter((r) => has(term, r.record_label, r.process_name, r.submitted_by_name, r.comment)), fixes: rows.fixes.filter((f) => has(term, f.member_name, f.message, f.note_number, f.line_number)) };
}

/** The rows, as a section of the list, above the tasks in every layout. `kind` leaves one sort. */
export function WaitingRows({ rows, kind, openId, onTask, onRequest, actions }: { rows: { approvals: Request[]; fixes: Fix[] }; kind: Kind; openId: string | null; onTask: (id: string) => void; onRequest: (id: string) => void; actions: ApprovalActions }) {
  const { object } = useMeta(); const [closed, setClosed] = useState(false); const today = agencyToday();
  const approvals = kind === 'fix' ? [] : rows.approvals; const fixes = kind === 'approve' ? [] : rows.fixes;
  const n = approvals.length + fixes.length; if (!n) return null;
  const name = !fixes.length ? 'To approve' : !approvals.length ? 'To fix' : 'To approve and to fix';
  return (
    <div className="tk-list tk-list-my"><section className="tk-group tk-section tk-wait" aria-label={name}>
      <div className="tk-section-head">
        <button type="button" className="tk-section-toggle" aria-expanded={!closed} onClick={() => setClosed(!closed)}>
          <DownOutlined className={closed ? 'is-closed' : undefined} /> <span className="tk-section-name">{name}</span> <span className="tk-group-count">{n}</span>
        </button>
      </div>
      {!closed && approvals.map((r) => {
        const step = r.steps.length > 1 ? currentStep(r) : null; const open = () => (r.task_id ? onTask(r.task_id) : onRequest(r.id));
        return (
          <div key={r.id} className={`tk-row tk-row-wait${r.task_id && openId === r.task_id ? ' is-open' : ''}`}>
            <span className="tk-check-gap" aria-hidden />
            <button type="button" className="tk-main" onClick={open}>
              <span className="tk-subject" title={r.record_label ?? undefined}>{r.record_label ?? object(r.object)?.label ?? 'Record'}</span>
              <span className="tk-meta"><Tag className="tk-tag" color="blue">Approval</Tag><span>{r.process_name}</span>{step && <span>Step {r.current_step + 1} of {r.steps.length}: {step.label}</span>}<span>Asked by {r.submitted_by_name}</span>{r.comment && <span className="tk-wait-words">{r.comment}</span>}</span>
            </button>
            <span className="tk-wait-day">Asked {formatDate(r.submitted_at)}</span>
            <span className="tk-wait-act"><DecideButtons request={r} actions={actions} /></span>
          </div>
        );
      })}
      {!closed && fixes.map((f) => {
        const at = place(f); const label = at ? `${at.label}${at.label === 'Note' && f.note_number ? ` ${f.note_number}` : ''}` : 'Billing'; const title = f.member_name ?? `Charge ${f.line_number}`;
        const words = <><span className="tk-subject" title={title}>{title}</span><span className="tk-meta"><Tag className="tk-tag" color="gold">Billing fix</Tag><span className="tk-wait-words">{f.message}</span><span>Service {formatDate(f.service_date)}</span></span></>;
        return (
          <div key={`${f.line_id}:${f.code}`} className={`tk-row tk-row-wait${f.task_id && openId === f.task_id ? ' is-open' : ''}`}>
            <span className="tk-check-gap" aria-hidden />
            {f.task_id ? <button type="button" className="tk-main" onClick={() => onTask(f.task_id!)}>{words}</button> : at?.to ? <Link className="tk-main" to={at.to}>{words}</Link> : <span className="tk-main tk-main-still">{words}</span>}
            <span className="tk-wait-day">{String(f.since).slice(0, 10) >= today ? 'Held today' : <>Held <AgeTag since={f.since} /></>}</span>
            <span className="tk-wait-act">{at?.to ? <Link to={at.to}><Button>Fix in {label}</Button></Link> : <span className="tk-wait-day">{label}</span>}</span>
          </div>
        );
      })}
    </section></div>
  );
}
