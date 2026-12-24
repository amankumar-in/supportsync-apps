// "Why?" beside a hold, a block or a blank box (TELE-186): the rule's name and ID, why it exists, its source and what to do next. The texts are written with the rule on the
// server (platform/rules-why.ts), never by AI. Precedents: the edit explanations of Waystar and the "Why is this on hold" panel of Tebra.
import { useQuery } from '@tanstack/react-query';
import { Button, Popover } from 'antd';
import { useState, type ReactNode } from 'react';
import { act } from '../modules/cards/data';
import '../styles/why.css';

export interface RuleText { id: string; label: string; why: ReactNode; source: string; link?: string | null; next: ReactNode[]; /** Who puts it right, when it is somebody in particular. */ owner?: string | null }
export function WhyPanel({ rule, children }: { rule: RuleText; children?: ReactNode }) {
  return (
    <div className="why">
      <p>{rule.why}</p>
      <h4>What to do next</h4>{rule.next.length === 1 ? <p>{rule.next[0]}</p> : <ol>{rule.next.map((n, i) => <li key={i}>{n}</li>)}</ol>}
      <dl>{rule.owner && <div><dt>Who fixes it</dt><dd>{rule.owner}</dd></div>}<div><dt>Source</dt><dd>{rule.link ? <a href={rule.link} target="_blank" rel="noreferrer">{rule.source}</a> : rule.source}</dd></div><div><dt>Rule ID</dt><dd>{rule.id}</dd></div></dl>
      {children}
    </div>
  );
}
/** `rule` is an ID, whose text the server has, or the text itself. */
export function Why({ rule, children }: { rule: string | RuleText; children?: ReactNode }) {
  const [open, setOpen] = useState(false); const id = typeof rule === 'string' ? rule : null;
  const q = useQuery({ queryKey: ['rule', id], queryFn: () => act<RuleText>('explain_rule', { rule: id }), enabled: open && id !== null, staleTime: Infinity, retry: false }); const text = typeof rule === 'string' ? q.data : rule;
  return (
    <Popover trigger="click" open={open} onOpenChange={setOpen} title={text?.label ?? 'Why?'} content={text ? <WhyPanel rule={text}>{children}</WhyPanel> : <p className="why">{q.isError ? 'The explanation could not be loaded.' : 'Loading…'}</p>}>
      <Button size="small" type="link" className="why-open">Why?</Button>
    </Popover>
  );
}
