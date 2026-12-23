// What changed, in words: used by the history of every record, a task and the audit log. The server writes the words (api/src/platform/readable.ts).
import { Button } from 'antd';
import { useState, type ReactNode } from 'react';

export interface ChangeLine { field: string; label: string; from: string | null; to: string | null; inside?: string[] }
export interface HistoryEntry { id: number; at: string; user_name: string | null; action: string; summary: string | null; reason: string | null; lines: ChangeLine[] }

/** A long text starts short and opens in place. */
function Words({ children: text }: { children: string }) {
  const [open, setOpen] = useState(false); if (text.length < 260) return <>{text}</>;
  return <>{open ? text : `${text.slice(0, 220).trimEnd()}…`} <Button type="link" size="small" aria-expanded={open} onClick={(e) => { e.stopPropagation(); setOpen(!open); }}>{open ? 'Show less' : 'Show more'}</Button></>;
}

export function Changes({ lines, link }: { lines: ChangeLine[]; /** For a field whose content only the record's own screen shows. */ link?: ReactNode }) {
  return (
    <ul className="ss-changes">
      {lines.map((l) => (
        <li key={l.field}>
          <b>{l.label}</b>{' '}
          {l.inside ? (l.inside.length === 1 ? <>{l.inside[0]!.charAt(0).toLowerCase() + l.inside[0]!.slice(1)}{l.inside[0] === 'Changed' && link ? <>. {link}</> : null}</> : <ul>{l.inside.map((x, i) => <li key={i}>{x}</li>)}</ul>)
            : l.to === null ? <>removed <span className="ss-quiet"><Words>{l.from ?? ''}</Words></span></> : l.from === null ? <Words>{l.to}</Words> : <><span className="ss-quiet"><Words>{l.from}</Words></span> <span aria-label="to">→</span> <Words>{l.to}</Words></>}
        </li>
      ))}
    </ul>
  );
}
