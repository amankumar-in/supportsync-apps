// A value the AI proposes for a field: what, why, from where, and Use or Dismiss. The words can be changed before they are used, and nothing is
// written until Use is pressed. Any form can show it beside its field. Precedent: Databricks' AI suggested description (Mobbin): the proposed words under their field, with Accept and Edit.
import { Button, Input } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { Spark } from '../modules/assistant/Panel';
import { Icon } from '../ui/Icon';
import '../styles/suggested.css';

export interface SuggestedSource { label: string; path: string | null; quote: string }

export function Suggested({ label, value, why, sources, onUse, onDismiss, fixed, taken, readOnly, onText, more, children }: { /** What it is for, such as “Suggested reason”. */ label: string; value: string; why: string; sources: SuggestedSource[]; onUse: (value: string) => Promise<unknown> | void; onDismiss: () => Promise<unknown> | void; /** A date or a choice: shown, not typed over. */ fixed?: boolean; /** Used, and waiting to be saved with the others: how to take it back. */ taken?: () => void; /** Somebody who may not decide. */ readOnly?: boolean; /** Told as the words are changed, for a “Use all” beside several of these. */ onText?: (value: string) => void; /** A further act beside Use and Dismiss. */ more?: ReactNode; children?: ReactNode }) {
  const [text, setText] = useState(value); const [busy, setBusy] = useState(false);
  const go = async (work: () => Promise<unknown> | void) => { setBusy(true); try { await work(); } finally { setBusy(false); } };
  return (
    <div className="sg" role="group" aria-label={label}>
      <p className="sg-head"><Spark />{label}</p>
      {fixed || taken || readOnly ? <p className="sg-value">{value}</p> : <Input.TextArea aria-label={label} autoSize={{ minRows: 1, maxRows: 8 }} value={text} onChange={(e) => { setText(e.target.value); onText?.(e.target.value); }} />}
      {children}
      {why && <p className="sg-why">{why}</p>}
      <ul className="sg-from">{sources.map((s, i) => <li key={i}>{s.path ? <Link to={s.path}>{s.label}</Link> : <span>{s.label}</span>}<q>{s.quote}</q></li>)}</ul>
      {taken ? <div className="l-flex l-mid l-g8"><span className="sg-taken"><Icon name="check" />Accepted</span><Button type="text" onClick={taken}>Undo</Button></div>
        : !readOnly && <div className="l-flex l-g8"><Button className="sg-use" icon={<Icon name="check" />} disabled={!fixed && !text.trim()} loading={busy} onClick={() => void go(() => onUse(fixed ? value : text.trim()))}>Use</Button><Button type="text" disabled={busy} onClick={() => void go(onDismiss)}>Dismiss</Button>{more}</div>}
    </div>
  );
}
