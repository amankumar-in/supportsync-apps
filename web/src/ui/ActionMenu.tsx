/* Everything that can be done here, behind one button: groups of rows, each a sign and a verb, with a search over them because the list is long (Zoho CRM's "Add" on a contact, Square's "Actions").
   Beside the button on the web, a sheet from the bottom on a phone. Enter in the search takes the first row. */
import { Drawer, Input, Popover, type InputRef } from 'antd';
import { cloneElement, useEffect, useRef, useState, type ReactElement } from 'react';
import { Link, useNavigate } from 'react-router';
import { Icon, type IconName } from './Icon';
import { useSize } from './size';
import '../styles/page-cards.css';

export interface ActionItem { key: string; icon: IconName; label: string; /** Other words people search for. */ words?: string; to?: string; run?: () => void }
export interface ActionGroup { title: string; items: Array<ActionItem | false | null | undefined> }

export function ActionMenu({ title, ask, groups, children }: { /** Names the sheet on a phone. */ title: string; /** What the search says: "What do you want to do?" */ ask: string; groups: ActionGroup[]; children: ReactElement<{ onClick?: () => void }> }) {
  const small = ['phone', 'upright'].includes(useSize()); const [open, setOpen] = useState(false); const [q, setQ] = useState(''); const input = useRef<InputRef>(null); const navigate = useNavigate();
  useEffect(() => { if (open && !small) { const t = window.setTimeout(() => input.current?.focus(), 60); return () => window.clearTimeout(t); } setQ(''); return undefined; }, [open, small]);
  const want = q.trim().toLowerCase().split(/\s+/).filter(Boolean); const shown = groups.map((g) => ({ title: g.title, items: g.items.filter((i): i is ActionItem => Boolean(i) && want.every((w) => `${(i as ActionItem).label} ${(i as ActionItem).words ?? ''} ${g.title}`.toLowerCase().includes(w))) })).filter((g) => g.items.length);
  const go = (i: ActionItem) => { setOpen(false); if (i.run) i.run(); else if (i.to) navigate(i.to); };
  const body = (
    <div className="cd-menu">
      <Input ref={input} prefix={<Icon name="search" size={16} />} placeholder={ask} aria-label={ask} value={q} allowClear onChange={(e) => setQ(e.target.value)} onPressEnter={() => { const first = shown[0]?.items[0]; if (first) go(first); }} />
      <div className="cd-menu-groups">
        {shown.map((g) => <section key={g.title}><h3>{g.title}</h3><ul>{g.items.map((i) => <li key={i.key}>{i.to ? <Link to={i.to} onClick={() => setOpen(false)}><Icon name={i.icon} size={20} />{i.label}</Link> : <button type="button" onClick={() => go(i)}><Icon name={i.icon} size={20} />{i.label}</button>}</li>)}</ul></section>)}
        {!shown.length && <p role="status">Nothing by that name. Try another word.</p>}
      </div>
    </div>
  );
  if (!small) return <Popover trigger="click" placement="bottomRight" rootClassName="cd-menu-over" open={open} onOpenChange={setOpen} content={body}>{children}</Popover>;
  return <>{cloneElement(children, { onClick: () => setOpen(true) })}<Drawer placement="bottom" size="large" title={title} open={open} onClose={() => setOpen(false)}>{body}</Drawer></>;
}
