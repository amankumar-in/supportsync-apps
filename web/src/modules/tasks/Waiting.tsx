// What waits for this person and is no task: approval requests and billing fixes. They stand in the one list of My tasks, as rows like the tasks around them, each with its
// kind, its day and its own action. An approval or a fix that also has a task in this person's list is one row: the server names the task (`task_id`, matched by the record),
// the row opens it, and the list of tasks leaves it out. Precedent: Epic In Basket, where messages of different kinds share one list and each kind keeps its own buttons.
import { DownOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Button } from 'antd';
import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { inSales } from '../../lib/sales-home';
import { api } from '../../lib/api';
import { agencyToday, count, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { Face } from '../../ui/Face';
import { Icon } from '../../ui/Icon';
import { place, type Fix } from '../billing/MyServices';
import { AgeTag } from '../billing/shared';
import { currentStep, DecideButtons, type ApprovalActions } from '../workflow/approvals/common';
import type { ApprovalRequest } from '../workflow/types';
import { useNarrow } from './TaskRowView';

export type Kind = 'all' | 'task' | 'approve' | 'fix';
type Request = ApprovalRequest & { task_id?: string | null };

const NONE_A: Request[] = []; const NONE_F: Fix[] = [];
/** The approvals and billing fixes that wait for this person, and the tasks that are the same work as one of them. */
export function useWaitingRows() {
  const approvals = useQuery({ queryKey: ['approvals', 'requests', 'to_me'], queryFn: () => api<{ requests: Request[] }>('/api/approvals/requests?scope=to_me').then((r) => r.requests), refetchInterval: 60_000 });
  const fixes = useQuery({ queryKey: ['billing', 'fixes', 'mine'], queryFn: () => api<{ fixes: Fix[] }>('/api/billing/fixes/mine').then((r) => r.fixes), refetchInterval: 60_000, /* Our own sales bill nobody. */ enabled: !inSales });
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

/** What the sentences of one cause share, and the words that are each one's own (the number of an authorization, a date). Sentences of equal length only. */
function shared(messages: string[]): { head: string; own: string[] } {
  // Sentences that differ in a day say so once: "for these dates", not half a date.
  const DAY = /\b[A-Z][a-z]{2} \d{1,2}, \d{4}\b/g; const days = messages.map((m) => (m.match(DAY) ?? []).join(', ')); const plain = messages.map((m) => m.replace(DAY, 'these dates'));
  if (new Set(days).size > 1 && new Set(plain).size === 1) return { head: plain[0]!, own: days };
  const words = messages.map((m) => m.split(' ')); const first = words[0]!; const same = first.map((w, i) => words.every((other) => other[i] === w));
  // A record's number at the end of a sentence reads "another", so that the sentence stays whole.
  const head = first.map((w, i) => (same[i] ? w : /^[A-Z]+-\d+[.,]$/.test(w) ? `another${w.slice(-1)}` : '')).filter(Boolean).join(' ');
  return { head, own: words.map((w) => w.filter((_, i) => !same[i]).join(' ')) };
}

/** A billing fix as its row says it: what to do, starting with a verb. The reason stands with it where it is opened. A code without a line here keeps its reason. */
const TO_DO: Record<string, string> = {
  authorization_to_link: 'Link services to their authorization', no_authorization: 'Request an authorization for these services', outside_authorization_dates: 'Check the dates of the authorization', authorization_units_used_up: 'Check the units left on the authorization', authorization_other_provider: 'Check the provider on the authorization',
  note_not_signed: 'Sign the note', minutes_missing: 'Add minutes to the note', missing_diagnosis: 'Add a diagnosis to the note', invalid_diagnosis: 'Correct the diagnosis on the note', place_of_service_unmapped: 'Add the place of service', participation_evidence: 'Add proof that the member took part',
  member_address_incomplete: 'Complete the member’s address', member_not_enrolled: 'Finish the enrollment', coverage_not_verified: 'Check coverage', coverage_conflict: 'Review the coverage change', consent_missing: 'Get the missing consent',
};
/** The reason in one sentence for all charges it holds, where the sentence of one charge would speak of "this service". */
const WHY_MANY: Record<string, string> = { authorization_to_link: 'An authorization was approved after these services were flagged, and it may cover them. Link each service to it under Authorizations.' };
export const whyOf = (code: string, words: string, n: number) => (n > 1 ? WHY_MANY[code] : undefined) ?? words;
export const doOf = (code: string, words: string) => TO_DO[code] ?? firstOf(words);

/** The reason alone; what to do about it is said where it is fixed. */
export const firstOf = (words: string) => words.split(/(?<=[a-z0-9])\. /)[0]!.replace(/\.$/, '');
/** The fixes by what causes them, each with the sentence they share. */
export const causesOf = (fixes: Fix[]) => { const by = new Map<string, Fix[]>(); for (const f of fixes) { const key = `${f.code}:${f.message.split(' ').length}`; by.set(key, [...(by.get(key) ?? []), f]); } return [...by].map(([key, group]) => [key, group, shared(group.map((f) => f.message))] as const); };

/** The rows, as a section of the list, above the tasks in every layout. `kind` leaves one sort. */
export function WaitingRows({ rows, kind, openId, onTask, onRequest, actions }: { rows: { approvals: Request[]; fixes: Fix[] }; kind: Kind; openId: string | null; onTask: (id: string) => void; onRequest: (id: string) => void; actions: ApprovalActions }) {
  const phone = useNarrow(); const { object } = useMeta(); const [closed, setClosed] = useState(false); const today = agencyToday();
  const approvals = kind === 'fix' ? [] : rows.approvals; const fixes = useMemo(() => (kind === 'approve' ? [] : rows.fixes), [kind, rows.fixes]);
  const [opened, setOpened] = useState<string[]>([]);
  const causes = useMemo(() => causesOf(fixes), [fixes]);
  // How long it has waited: in the column of the dates, on a phone in the line under the name.
  const held = (since: unknown) => (String(since).slice(0, 10) >= today ? 'Held today' : <>Held <AgeTag since={String(since)} /></>); const day = (words: ReactNode) => (phone ? null : <span className="tk-wait-day">{words}</span>);
  const n = approvals.length + fixes.length; if (!n) return null;
  const name = !fixes.length ? 'To approve' : !approvals.length ? 'On hold' : 'To approve and on hold';
  // On its own page a phone needs no second name over the list: the reason is the heading of the charges it holds.
  const alone = phone && kind === 'fix';
  return (
    <div className="tk-list tk-list-my"><section className={`tk-group tk-section tk-wait${alone ? ' is-alone' : ''}`} aria-label={name}>
      {!alone && <div className="tk-section-head">
        <button type="button" className="tk-section-toggle" aria-expanded={!closed} onClick={() => setClosed(!closed)}>
          <DownOutlined className={closed ? 'is-closed' : undefined} /> <span className="tk-section-name">{name}</span> <span className="tk-group-count">{n}</span>
        </button>
      </div>}
      {!closed && approvals.map((r) => {
        const step = r.steps.length > 1 ? currentStep(r) : null; const open = () => (r.task_id ? onTask(r.task_id) : onRequest(r.id));
        return (
          <div key={r.id} className={`tk-row tk-row-wait${r.task_id && openId === r.task_id ? ' is-open' : ''}`}>
            <span className="tk-check-gap" aria-hidden /><span className="tk-face" aria-hidden><span className="tk-mark is-warm"><Icon name="signature" size={16} /></span></span>
            <button type="button" className="tk-main" onClick={open}>
              <span className="tk-subject l-cut" title={r.record_label ?? undefined}>{r.record_label ?? object(r.object)?.label ?? 'Record'}</span>
              <span className="tk-meta"><span>Approval</span><span>{r.process_name}</span>{step && <span>Step {r.current_step + 1} of {r.steps.length}: {step.label}</span>}<span>Asked by {r.submitted_by_name}</span>{phone && <span>{formatDate(r.submitted_at)}</span>}</span>{r.comment && <span className="tk-wait-words" title={r.comment}>{r.comment}</span>}
            </button>
            {day(formatDate(r.submitted_at))}
            <span className="tk-wait-act l-flex l-end"><DecideButtons request={r} actions={actions} /></span>
          </div>
        );
      })}
      {!closed && causes.map(([code, group, said]) => {
        // One cause is one line: the sentence once, and the charges it holds under it.
        const many = group.length > 1; const shown = !many || alone || opened.includes(code) !== (kind === 'fix' && code === causes[0]![0]) || group.some((f) => f.task_id && f.task_id === openId); const oldest = group.map((f) => String(f.since)).sort()[0]!;
        return (
          <Fragment key={code}>
            {many && alone && <header className="tk-cause-head"><h2>{doOf(group[0]!.code, said.head)}</h2><p>{count(group.length, 'charge')} · {held(oldest)}</p><p>{whyOf(group[0]!.code, said.head, group.length)}</p></header>}
            {many && !alone && (
              <div className="tk-row tk-row-wait tk-cause">
                <span className="tk-check-gap" aria-hidden /><span className="tk-face" aria-hidden><span className="tk-mark is-warm"><Icon name="billing" size={16} /></span></span>
                <button type="button" className="tk-main" aria-expanded={shown} onClick={() => setOpened(opened.includes(code) ? opened.filter((c) => c !== code) : [...opened, code])}>
                  <span className="tk-subject l-cut" title={said.head}>{doOf(group[0]!.code, said.head)}</span>
                  <span className="tk-meta"><span>Billing</span><span>{count(group.length, 'charge')}</span>{phone && <span>{held(oldest)}</span>}</span>
                </button>
                {day(held(oldest))}
                <span className="tk-wait-act l-flex l-end"><DownOutlined className={shown ? undefined : 'is-closed'} aria-hidden /></span>
              </div>
            )}
            {shown && group.map((f, at_) => {
              const at = place(f); const label = at ? `${at.label}${at.label === 'Note' && f.note_number ? ` ${f.note_number}` : ''}` : 'Billing'; const title = f.member_name ?? `Charge ${f.line_number}`;
              const words = <><span className="tk-subject l-cut" title={title}>{title}</span><span className="tk-meta">{!many ? <span>Billing</span> : said.own[at_] ? <span>{said.own[at_]!.replace(/\.$/, '')}</span> : null}{phone && !many ? null : <span>Service {formatDate(f.service_date)}</span>}{phone && !many && <span>{held(f.since)}</span>}</span>{!many && <span className="tk-wait-words" title={f.message}>{f.message}</span>}</>;
              return (
                <div key={`${f.line_id}:${f.code}`} className={`tk-row tk-row-wait${many ? phone ? ' tk-cause tk-cause-line' : ' tk-cause-line' : ''}${f.task_id && openId === f.task_id ? ' is-open' : ''}`}>
                  <span className="tk-check-gap" aria-hidden /><span className="tk-face" aria-hidden>{!many ? <span className="tk-mark is-warm"><Icon name="billing" size={16} /></span> : f.member_name && <Face name={f.member_name} size={phone ? 'small' : 'row'} />}</span>
                  {f.task_id && !(phone && many && at?.to) ? <button type="button" className="tk-main" onClick={() => onTask(f.task_id!)}>{words}</button> : at?.to ? <Link className="tk-main" to={at.to}>{words}</Link> : <span className="tk-main tk-main-still">{words}</span>}
                  {day(many ? null : held(f.since))}
                  <span className="tk-wait-act l-flex l-end">{phone && many ? (at?.to || f.task_id) && <DownOutlined className="is-closed" aria-hidden /> : at?.to ? <Link to={at.to}><Button>Fix in {label}</Button></Link> : <span className="l-quiet l-small l-nowrap">{label}</span>}</span>
                </div>
              );
            })}
          </Fragment>
        );
      })}
    </section></div>
  );
}
