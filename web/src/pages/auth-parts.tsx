// The parts that the pages between the password and the app share: the places an account opens, and whose account it is.
// Precedents: Hex and Attio's lists of workspaces (one row each, with what you are there), Steep's foot (who is signed in, and Log out).
import { Button } from 'antd';
import type { ReactNode } from 'react';
import { Face } from '../ui/Face';
import { Icon, type IconName } from '../ui/Icon';

/** One row that leads somewhere: a round mark, what it is, a line under it, and what stands at its end. */
export function Door({ icon, title, line, end, onClick }: { icon: IconName; title: string; line?: ReactNode; end?: ReactNode; onClick: () => void }) {
  return (
    <li><button type="button" className="ss-door" onClick={onClick}>
      <span className="ss-door-mark"><Icon name={icon} size={20} /></span>
      <span className="ss-door-words"><strong>{title}</strong>{line && <span>{line}</span>}</span>
      {end}<Icon name="right" size={12} />
    </button></li>
  );
}
export const Doors = ({ children, label }: { children: ReactNode; label: string }) => <ul className="ss-doors" aria-label={label}>{children}</ul>;

/** Whose account this is, on every page after the password, with the way out beside it. */
export function Signed({ name, email, out, onOut }: { name: string; email: string; out: string; onOut: () => void }) {
  return <div className="ss-signed"><Face name={name} /><span><strong>{name}</strong><small>{email}</small></span><Button onClick={onOut}>{out}</Button></div>;
}
