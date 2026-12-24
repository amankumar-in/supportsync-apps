// The facts of a compliance item as its page shows them: short answers side by side, longer ones as text. An empty field is not shown.
import type { ReactNode } from 'react';
import { useMeta } from '../../lib/meta';
import type { FieldDef, ObjectDef, RecordRow } from '../../lib/types';
import { FieldValue } from '../../platform/FieldValue';
import { agencyToday, formatDate } from '../../lib/format';
import { Section, Status } from '../../ui/Page';
import { toneOf } from '../../ui/tone';

export const hasValue = (r: RecordRow, k: string) => { const v = r[k]; return !(v === null || v === undefined || v === '' || v === false || v === 'undecided' || (Array.isArray(v) && !v.length)); };

export function CaseFacts({ def, record, fields, more = [] }: { def: ObjectDef; record: RecordRow; fields: string[]; more?: Array<[ReactNode, ReactNode] | false | null | undefined> }) {
  const list = fields.map((k) => def.fields.find((f) => f.key === k)).filter((f): f is FieldDef => Boolean(f) && hasValue(record, f!.key));
  const short = list.filter((f) => f.type !== 'textarea'); const long = list.filter((f) => f.type === 'textarea'); const extra = more.filter((x): x is [ReactNode, ReactNode] => Boolean(x));
  if (!list.length && !extra.length) return null;
  return (
    <>
      {short.length + extra.length > 0 && <dl className="cp-facts">{short.map((f) => <div key={f.key}><dt>{f.label}</dt><dd><FieldValue field={f} record={record} /></dd></div>)}{extra.map(([k, v], i) => <div key={i}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
      {long.map((f) => <div key={f.key} className="cp-text"><h3>{f.label}</h3><p>{String(record[f.key])}</p></div>)}
    </>
  );
}
/** A section of facts that is left out as a whole while nothing is in it. */
export function FactSection({ title, extra, children, ...facts }: { title: string; extra?: ReactNode; children?: ReactNode } & Parameters<typeof CaseFacts>[0]) {
  const any = facts.fields.some((k) => hasValue(facts.record, k)) || (facts.more ?? []).some(Boolean);
  return any || children ? <Section title={title} extra={extra}>{any && <CaseFacts {...facts} />}{children}</Section> : null;
}

/** Every page of the registers says so when the agency holds made-up records only. */
export function TestData() { return useMeta().meta.fictional ? <Status tone="info">Test data</Status> : null; }

export function StatusOf({ list, value }: { list: string; value: unknown }) { const o = useMeta().option(list, value); return value ? <Status tone={toneOf(o?.color)}>{o?.label ?? String(value)}</Status> : null; }

/** A deadline in words: the date, and how it stands today. */
export function Due({ on, done, words }: { on: string | null | undefined; done?: boolean; /** Instead of the date, such as a time of day. */ words?: string }) {
  if (!on) return null; const today = agencyToday(); const left = Math.round((Date.parse(on.slice(0, 10)) - Date.parse(today)) / 86_400_000);
  return <span className="cp-due"><span>{words ?? formatDate(on)}</span>{!done && (left < 0 ? <Status tone="bad">{left === -1 ? '1 day late' : `${-left} days late`}</Status> : left <= 3 ? <Status tone="warn">{left === 0 ? 'Today' : left === 1 ? 'Tomorrow' : `${left} days left`}</Status> : <small>{left} days left</small>)}</span>;
}
