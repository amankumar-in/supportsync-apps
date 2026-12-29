// A link of the menu. Sales in the console and the rest of the console are loaded apart (lib/sales-home.ts), so a step between them is an ordinary link and every other one the router's.
import type { AnchorHTMLAttributes } from 'react';
import { Link } from 'react-router';
import { leavesTo, local } from '../lib/sales-home';

export function Go({ to, ...rest }: { to: string } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'>) {
  const far = leavesTo(to);
  return far ? <a href={far} {...rest} /> : <Link to={local(to)} {...rest} />;
}
