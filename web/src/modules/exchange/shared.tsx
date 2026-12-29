// Words and small pieces shared by the plan file screens.
import { recordPath } from '../../platform/FieldValue';
import { Typography } from 'antd';
import { Fragment, type ReactNode } from 'react';
import { Link } from 'react-router';
import { formatDate, formatSpan } from '../../lib/format';
import { Icon } from '../../ui/Icon';
import { Facts, Status, type Tone } from '../../ui/Page';
import { PickTag } from '../billing/shared';
import type { FileKind, FileRow, Fix, Options, Problem, ProfileStatus, PublicSource, SendRoute } from './types';

export const paths = { list: '/exchange', tab: (t: string) => `/exchange?tab=${t}`, file: (id: string) => `/exchange/files/${id}`, setup: '/exchange?view=setup', setupTab: (t: string) => `/exchange?view=setup&tab=${t}`, plan: (id: string) => `/exchange/setup/${id}`, connection: (id: string) => `/exchange/connections/${id}` };
export const FILE_ROUTES: Record<SendRoute, string> = { sftp: 'Secure file transfer (SFTP)', portal: 'Plan’s portal', secure_email: 'Secure email' };
export const routeWord = (r: string | null | undefined) => (r ? ({ ...FILE_ROUTES, not_set: 'Not set', upload: 'Uploaded', download: 'Downloaded' } as Record<string, string>)[r] ?? r : '');

type Fact = [ReactNode, ReactNode] | false | null | undefined;
/** Facts that are on file. An empty one is left out. */
export function Known({ items, none }: { items: Fact[]; /** Said when nothing is on file. */ none?: string }) {
  const kept = items.filter((x): x is [ReactNode, ReactNode] => Boolean(x) && ![null, undefined, '', false].includes((x as [ReactNode, ReactNode])[1] as never));
  return kept.length ? <Facts items={kept} /> : none ? <p className="ss-quiet">{none}</p> : null;
}

/** A file that was applied and took nothing in, because every row waits for a person, does not read “Applied”. */
export const heldForReview = (f: Pick<FileRow, 'status'> & { counts?: FileRow['counts'] }): boolean => f.status === 'applied' && !f.counts?.applied && !f.counts?.enteredByHand && (f.counts?.waitingForReview ?? 0) > 0;
export function FileStatus({ file: f }: { file: Pick<FileRow, 'status' | 'practice'> & { counts?: FileRow['counts'] } }) {
  return <>{heldForReview(f) ? <Status tone="warn">Held for review</Status> : <PickTag list="exchange_file_status" value={f.status} />}{f.practice && <> <Status tone="warn">Practice</Status></>}</>;
}
const PROFILE: Record<ProfileStatus, [Tone, string]> = { confirmed: ['good', 'Confirmed by plan'], reference: ['info', 'Reference'], fictional: ['info', 'Sample plan'], not_confirmed: ['warn', 'Not confirmed'] };
export const ProfileTag = ({ status }: { status: ProfileStatus | null | undefined }) => { const [tone, words] = PROFILE[status ?? 'not_confirmed']; return <Status tone={tone}>{words}</Status>; };

export const nameOf = (options: Options | undefined, kind: string) => options?.files.find((f) => f.id === kind)?.name ?? 'Other file';
/** The name of a file breaks at its own joints, never in the middle of a date. */
export const FileName = ({ of }: { of: string }) => <span className="exch-name">{of.split(/(?<=[_.])/).map((x, i) => <Fragment key={i}>{i > 0 && <wbr />}{x}</Fragment>)}</span>;
/** What is wrong in every row alike is said once over the list. A row then shows only what is its own. */
export const issueOf = (p: Problem) => (p.label && p.label !== p.message ? `${p.label}: ${p.message}` : p.message);
export function sharedIssues(rows: Array<{ problems: Problem[] }>): Set<string> {
  const [first, ...rest] = rows; if (!first || !rest.length) return new Set();
  return new Set(first.problems.map(issueOf).filter((x) => rest.every((r) => r.problems.some((p) => issueOf(p) === x))));
}
export interface FileIssue { row: number; member: string | null; column: string | null; column_id: string | null; level: 'error' | 'warning'; rule: string; message: string; page: number | string | null }
export interface IssueGroup { key: string; level: 'error' | 'warning'; title: string; about: string; rows: number }
const bare = (x: string) => x.replace(/ \(MM\/DD\/YYYY\)$/, ''); const short = (x: string) => x.replace(/\s*\([^)]*\)/g, '').replace(/^([^.]*)\..*$/s, '$1').trim();
/** Every issue of a whole file as a few lines: the same fault in several columns, or worded for each person, is one, with the number of rows it stands in. */
export function groupsOf(issues: FileIssue[]): IssueGroup[] {
  const by = new Map<string, { level: IssueGroup['level']; rule: string; column: string; said: Set<string>; rows: Set<number> }>();
  for (const i of issues) { const key = [i.level, i.rule, i.column ?? ''].join('|'); const g = by.get(key) ?? { level: i.level, rule: i.rule, column: bare(i.column ?? ''), said: new Set<string>(), rows: new Set<number>() }; g.said.add(short(i.message)); g.rows.add(i.row); by.set(key, g); }
  const out = new Map<string, IssueGroup & { columns: string[] }>();
  for (const [key, g] of by) {
    const [first = ''] = g.said; const own = g.said.size > 1 || /^\d/.test(first) || first.length > 70;
    // A message that differs from row to row is told by its column, or by the rule when it has none.
    if (own) { const several = g.said.size > 1; out.set(key, { key, level: g.level, title: several && !/^\d/.test(first) || !g.column ? g.rule : g.column, about: several ? /^\d/.test(first) ? first.replace(/^\d+ (\w)/, (_, c: string) => c.toUpperCase()) : g.column : first.replace(/^\d+ (\w)/, (_, c: string) => c.toUpperCase()), rows: g.rows.size, columns: [] }); continue; }
    const same = `${g.level}|${first}|${g.rows.size}`; const was = out.get(same);
    if (was) was.columns.push(g.column); else out.set(same, { key: same, level: g.level, title: first === 'Missing' ? 'Missing values' : first, about: '', rows: g.rows.size, columns: g.column ? [g.column] : [] });
  }
  return [...out.values()].map(({ columns, ...g }) => ({ ...g, about: g.about || columns.join(', ') })).sort((a, b) => (a.level === b.level ? b.rows - a.rows : a.level === 'error' ? -1 : 1));
}
/** The issues of a list on screen, for `groupsOf`. */
export const issuesIn = (rows: Array<{ row_index: number; member_label: string | null; problems: Problem[] }>): FileIssue[] => rows.flatMap((r) => r.problems.map((p) => ({ row: r.row_index, member: r.member_label, column: p.label ?? null, column_id: p.column ?? null, level: p.level as FileIssue['level'], rule: p.code, message: p.message, page: null })));
export const isLastFor = (kind: FileKind) => ['ECM_RTF', 'OUTREACH', 'CS_RTF'].includes(kind);
export const period = (from: string | null | undefined, to: string | null | undefined) => (from && to ? formatSpan(from, to) : from ? formatDate(from) : '');
export const bytes = (n: number | null | undefined) => (n === null || n === undefined ? '' : n < 1024 ? `${n} bytes` : n < 1_048_576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1_048_576).toFixed(1)} MB`);

/** The public document a setting comes from. A setting nobody confirmed always says so beside it. */
export const SourceWords = ({ source }: { source: PublicSource | null | undefined }) => (source ? <>{source.url ? <a href={source.url} target="_blank" rel="noreferrer noopener">{source.title}</a> : source.title}{source.date ? `, ${formatDate(source.date)}` : ''}</> : null);

export function fixLink(fix: Fix | null | undefined): ReactNode {
  const to = fix ? fix.path ?? (fix.object && fix.id ? recordPath(fix.object, fix.id) : null) : null;
  return to ? <Link to={to} target="_blank" rel="noreferrer">{fix!.label}</Link> : null;
}
/** What is wrong with a row, each with the place where it is fixed. */
export function Problems({ of, act }: { of: Problem[]; act?: (p: Problem) => ReactNode }) {
  return <ul className="exch-problems l-list l-grid l-g12">{of.map((p, i) => <li key={`${p.column}-${p.code}-${i}`} className={`is-${p.level}`}><Icon name="warning" /><div>{p.label && <b>{p.label}</b>}<span>{p.message}</span></div>{act?.(p) ?? fixLink(p.fix)}</li>)}</ul>;
}
export const Fingerprint = ({ value }: { value: string | null | undefined }) => (value ? <Typography.Text copyable={{ text: value, tooltips: ['Copy', 'Copied'] }} className="bl-code">{value.slice(0, 12)}…</Typography.Text> : null);
