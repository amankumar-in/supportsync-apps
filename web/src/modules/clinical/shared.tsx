// Small building blocks shared by every clinical screen. Styling is in styles/clinical.css (classes start "cl-").
import { Stopped } from '../../platform/Stopped';
import { Icon } from '../../ui/Icon';
import type { UseQueryResult } from '@tanstack/react-query';
import { Alert, App, Button, Empty, Input, Skeleton, Tag, Typography } from 'antd';
import { useContext, useRef, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { errorText } from './api';
import '../../styles/clinical.css';
import { Back, Head, InPaper, Nothing, Page } from '../../ui/Page';

/** A dropdown value shown as a colored tag with the agency's own label. */
export function PickTag({ list, value, fallback }: { list: string; value: unknown; fallback?: string }) {
  const { option } = useMeta();
  if (value === null || value === undefined || value === '') return fallback ? <Typography.Text type="secondary">{fallback}</Typography.Text> : null;
  const found = option(list, value);
  return <Tag color={found?.color && found.color !== 'default' ? found.color : undefined} variant="outlined">{found?.label ?? String(value)}</Tag>;
}
/** The label of a dropdown value. */
export function usePickLabel() {
  const { option } = useMeta();
  return (list: string, value: unknown) => (value === null || value === undefined || value === '' ? '' : option(list, value)?.label ?? String(value));
}

const SEVERITY: Record<string, { color: string; label: string }> = {
  none: { color: 'green', label: 'No concern' }, low: { color: 'blue', label: 'Low' }, moderate: { color: 'gold', label: 'Moderate' }, high: { color: 'orange', label: 'High' }, critical: { color: 'red', label: 'Urgent' },
};
export function SeverityTag({ severity, children }: { severity: string | null | undefined; children?: ReactNode }) {
  const s = SEVERITY[severity ?? ''];
  return <Tag color={s?.color} variant="outlined">{children ?? s?.label ?? '—'}</Tag>;
}
const SEVERITY_ORDER = ['critical', 'high', 'moderate', 'low', 'none'];
/** The most serious first. A list that is shortened is sorted with this before it is cut. */
export function worstFirst<T extends { severity?: string | null }>(list: T[]): T[] {
  const at = (x: T) => { const i = SEVERITY_ORDER.indexOf(x.severity ?? ''); return i < 0 ? SEVERITY_ORDER.length : i; };
  return [...list].sort((a, b) => at(a) - at(b));
}
export const severityClass = (severity: string | null | undefined) => `cl-sev-${severity && SEVERITY[severity] ? severity : 'unknown'}`;

/** Loading, error and empty states around one server read. */
export function Loadable<T>({ query, children, rows = 6, isEmpty, empty }: { query: UseQueryResult<T>; children: (data: T) => ReactNode; rows?: number; isEmpty?: (data: T) => boolean; empty?: ReactNode }) {
  if (query.isLoading) return <Skeleton active paragraph={{ rows }} />;
  if (query.error || query.data === undefined) return <LoadError error={query.error} onRetry={() => void query.refetch()} />;
  if (isEmpty?.(query.data)) return <>{empty ?? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No records" />}</>;
  return <>{children(query.data)}</>;
}
export function LoadError({ error, onRetry, page }: { error: unknown; onRetry?: () => void; page?: boolean }) {
  const status = error instanceof ApiError ? error.status : 0;
  const message = errorText(error, 'Could not load this page.');
  if (page) return <Stopped error={error} onRetry={onRetry} />;
  return <Alert type={status === 403 ? 'warning' : 'error'} showIcon title={message} action={onRetry ? <Button size="small" onClick={onRetry}>Retry</Button> : undefined} />;
}
export function Blank({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={children}>{action}</Empty>;
}

/** Page title row with an optional back button and actions. */
export function PageHead({ title, kind, sub, back, extra, tags }: { title: ReactNode; kind?: ReactNode; sub?: ReactNode; back?: string | (() => void); extra?: ReactNode; tags?: ReactNode }) {
  const about = kind || sub ? <>{kind && <span>{kind}</span>}{sub && <span>{sub}</span>}</> : undefined;
  return <Head title={title} status={tags} about={about} actions={extra && <div className="pg-actions cl-no-print">{extra}</div>} back={back === undefined ? undefined : typeof back === 'string' ? { to: back, label: 'Back' } : { onBack: back, label: 'Back' }} />;
}

export const memberPath = (id: string) => `/o/member/${id}`;
export function MemberLink({ id, name }: { id: string | null | undefined; name?: string | null }) {
  /* In the frame of the member the name stands on top already. */ const named = useContext(InPaper); if (named) return null;
  if (!id) return <span className="ss-empty">—</span>;
  return <Link to={memberPath(id)}>{name || 'Member’s record'}</Link>;
}

/**
 * Asks for a short piece of text (a reason, a comment) in a dialog. Resolves with the text, or null when cancelled.
 * const ask = useAsk(); const reason = await ask({ title: 'Return this note', label: 'What needs to change?', required: true });
 */
export function useAsk() {
  const { modal } = App.useApp();
  const value = useRef('');
  return (options: { title: string; label: string; okText?: string; required?: boolean; danger?: boolean; intro?: ReactNode; initial?: string; rows?: number }) =>
    new Promise<string | null>((resolve) => {
      value.current = options.initial ?? '';
      const dialog = modal.confirm({
        title: options.title, icon: null, okText: options.okText ?? 'Save', okButtonProps: { danger: options.danger }, width: 520,
        content: (
          <div className="l-grid l-g8">
            {options.intro}
            <label className="cl-ask-label" htmlFor="cl-ask-input">{options.label}{options.required ? '' : ' (optional)'}</label>
            <Input.TextArea id="cl-ask-input" autoFocus rows={options.rows ?? 4} defaultValue={value.current} maxLength={4000} onChange={(e) => { value.current = e.target.value; dialog.update({ okButtonProps: { danger: options.danger, disabled: Boolean(options.required) && !e.target.value.trim() } }); }} />
          </div>
        ),
        onOk: () => resolve(value.current.trim()), onCancel: () => resolve(null),
      });
      if (options.required && !value.current.trim()) dialog.update({ okButtonProps: { danger: options.danger, disabled: true } });
    });
}

/** The agency's name and what it chose to print beside it (Admin > Agency profile). */
export function Letterhead() {
  const { meta } = useMeta(); const a = meta.agency; const b = a.branding; const logo = b.printLogo !== false ? b.logoUrl : null;
  return <div className="cl-letterhead l-mid l-flex l-g12">{logo && <img src={logo} alt={b.logoNamed ? a.name : ''} />}<div>{!(logo && b.logoNamed) && <Typography.Text strong>{a.name}</Typography.Text>}{b.printHeader && <div className="l-quiet l-tiny">{b.printHeader}</div>}</div></div>;
}

/** A page laid out for paper: the app's menu and header are hidden when printing (see clinical.css). */
const NO_PAPER = 'Trainees can’t print or export. Ask your supervisor.';
export function PrintPage({ title, sub, back, watermark, noHealth, children }: { /** Nothing about anybody's health or care is on it, such as a partner's details. */ noHealth?: boolean; title: ReactNode; sub?: ReactNode; back?: string; watermark?: string | null; children: ReactNode }) {
  const { meta, can } = useMeta();
  if (!can('feature.print')) return <Page>{back && <Back to={back} label="Back" />}<Nothing title={NO_PAPER} /></Page>;
  return (
    <div className="ss-page cl-print-page">
      <div className="cl-print-bar cl-no-print">
        {back && <Back to={back} label="Back" />}
        {can('feature.print') && <Button type="primary" icon={<Icon name="print" />} onClick={() => window.print()}>Print</Button>}
      </div>
      <article className="cl-print-sheet">
        {watermark && <div className="cl-watermark" aria-label={watermark}>{watermark}</div>}
        <header className="cl-print-head">
          <Letterhead />
          <Typography.Title level={3} className="cl-print-title">{title}</Typography.Title>
          {sub && <div className="cl-print-sub">{sub}</div>}
        </header>
        {children}
        <footer className="cl-print-foot">{meta.agency.branding.printFooter && <p>{meta.agency.branding.printFooter}</p>}Printed by {meta.user.name} on {formatDateTime(new Date().toISOString())}. {noHealth ? 'Confidential.' : 'Confidential: contains protected health information.'}</footer>
      </article>
    </div>
  );
}

/**
 * Counts as one line of text. Used where a screen has a few numbers worth saying; a count that drills down is a link.
 * Queue counts belong on the tabs or the filter itself, not in a row of boxes.
 */
// "1 appointment", not "1 appointments": the counted word of a label loses its plural when the count is one.
const oneOf = (label: string) => label.replace(/\b(appointment|no-show|session|hour|case|assessment|plan|referral|task|note|member|day|visit|contact)s\b/, '$1');
export function StatLine({ items }: { items: Array<{ label: string; value: ReactNode; tone?: 'warn' | 'bad'; hint?: string; onClick?: () => void } | null | false | undefined> }) {
  const shown = items.filter(Boolean) as Array<{ label: string; value: ReactNode; tone?: 'warn' | 'bad'; hint?: string; onClick?: () => void }>;
  return (
    <p className="cl-statline">
      {shown.map((item) => {
        const body = <><strong className={`ss-num${item.tone ? ` is-${item.tone}` : ''}`}>{item.value}</strong> {item.value === 1 ? oneOf(item.label) : item.label}</>;
        return item.onClick
          ? <button key={item.label} type="button" className="cl-statline-link" title={item.hint} onClick={item.onClick}>{body}</button>
          : <span key={item.label} title={item.hint}>{body}</span>;
      })}
    </p>
  );
}

/** A count with a label; a button when it drills down. */
export function StatTile({ label, value, tone, hint, onClick, active }: { label: string; value: ReactNode; tone?: 'good' | 'warn' | 'bad'; hint?: string; onClick?: () => void; active?: boolean }) {
  const className = `cl-tile${tone ? ` cl-tile-${tone}` : ''}${onClick ? ' cl-tile-button' : ''}${active ? ' cl-tile-active' : ''}`;
  const body = <><span className="cl-tile-value ss-num">{value}</span><span className="cl-tile-label">{label}</span>{hint && <span className="cl-tile-hint">{hint}</span>}</>;
  return onClick ? <button type="button" className={className} onClick={onClick} aria-pressed={active}>{body}</button> : <div className={className}>{body}</div>;
}

/** Label and value pairs in a responsive grid (read-only facts). */
export function Facts({ items, columns = 3 }: { items: Array<{ label: string; value: ReactNode } | null | false | undefined>; columns?: 2 | 3 | 4 }) {
  return (
    <dl className={`cl-facts cl-facts-${columns}`}>
      {items.filter((i): i is { label: string; value: ReactNode } => Boolean(i)).map((item) => (
        <div key={item.label} className="cl-fact l-min0"><dt>{item.label}</dt><dd>{item.value === null || item.value === undefined || item.value === '' ? <span className="ss-empty">—</span> : item.value}</dd></div>
      ))}
    </dl>
  );
}

export interface UndatedCase { episode_id: string; episode_number: string; member_id: string; first_name: string | null; last_name: string | null; why: string; authorization_id: string | null }
/** A case that should have a due date and has none, with the reason and the record that would set it. */
export function NoDueDate({ item, bare }: { item: { episode_id: string | null; why?: string; authorization_id?: string | null }; /** Only the reason: the column beside it already says there is no date. */ bare?: boolean }) {
  return <span>{!bare && <><Tag color="gold" variant="outlined">No due date</Tag> </>}{item.authorization_id ? <Link to={`/o/authorization/${item.authorization_id}`}>{item.why}</Link> : <Link to={`/o/episode/${item.episode_id}`}>{item.why}</Link>}</span>;
}

/** A score with its range as a list says it: “Restricted” once, where the score counts answers this person may not read. */
export const scoreWords = (total: unknown, band: unknown, none = ''): string => (total === 'Restricted' ? 'Restricted' : total === null || total === undefined ? none : `${String(total)}${band ? ` · ${String(band)}` : ''}`);
/** A flag a form sets is a short code. A need reads as people say it: "Safety need", not "Need safety". */
export const flagWords = (code: string): string => { const t = code.replace(/^need_(.+)$/, '$1_need').replace(/_/g, ' ').replace(/\b(ltss|adl|iadl|sud|ed)\b/gi, (m) => m.toUpperCase()).replace(/\bfollow up$/, 'follow-up'); return t.charAt(0).toUpperCase() + t.slice(1); };
