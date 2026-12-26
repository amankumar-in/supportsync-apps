// The language of actions, for every screen. What a person can do is not one row of equal buttons:
// each kind of action has its own shape, so the next step is seen at once and the rest do not compete.
//
//   Step   the one thing that moves this record forward: the only solid button of the screen, at its foot
//          (a page gives it to `Head` as `reach`).
//   State  where the record stands, changed by hand: the status itself opens the list of states it can go to.
//          Never buttons beside the step.
//   Ways   changes that open a question of their own (move it, book the next one, cancel): quiet rows with
//          an arrow under the facts. What cannot be taken back is red and last.
//   A helper for one fact (call, check coverage, map) stands beside that fact as a link or a small button.
//   Tools of the record (edit, delete, copy, print, history) are icons and the "…" menu at its top.
//
// Precedents: the meeting panel of a scheduling product (one step, one red change, no row of buttons), a
// booking calendar whose status opens its own menu, and travel apps whose changes are rows with an arrow.
import { Dropdown } from 'antd';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Icon, type IconName } from './Icon';

export interface Way { key: string; label: ReactNode; icon?: IconName; run?: () => void; to?: string; danger?: boolean }

/** The one step of the screen. Its children are the solid button, and nothing stands beside it. */
export const Step = ({ children }: { children: ReactNode }) => <div className="ac-step">{children}</div>;

/** The status of a record, which opens the states it can be set to by hand. Without any it is the status alone. */
export function State({ children, to, onPick, label = 'Change status' }: { children: ReactNode; to: Array<{ key: string; label: ReactNode; danger?: boolean }>; onPick: (key: string) => void; label?: string }) {
  if (!to.length) return <>{children}</>;
  return (
    <Dropdown trigger={['click']} menu={{ items: to, onClick: ({ key }) => onPick(key) }}>
      <button type="button" className="ac-state" aria-label={label} aria-haspopup="menu">{children}<Icon name="down" size={12} /></button>
    </Dropdown>
  );
}

/** Changes that open a question of their own, as rows. */
export function Ways({ items, label = 'Changes' }: { items: Way[]; label?: string }) {
  if (!items.length) return null;
  return (
    <ul className="ac-ways" aria-label={label}>
      {items.map((w) => {
        const inside = <>{w.icon && <Icon name={w.icon} />}<span>{w.label}</span><Icon name="right" size={12} /></>;
        return <li key={w.key}>{w.to ? <Link to={w.to} className={w.danger ? 'is-danger' : undefined} onClick={w.run}>{inside}</Link> : <button type="button" className={w.danger ? 'is-danger' : undefined} onClick={w.run}>{inside}</button>}</li>;
      })}
    </ul>
  );
}
