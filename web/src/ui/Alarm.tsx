// The one bar for what must not be missed on a member: a possible emergency, a safety hold, an alert note. Sign, what it is and where it came from, the words, how it stands, and what to do.
// Drawn in design/member-pages (overview with a danger notice); its look is .al in styles/places.css.
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Icon, type IconName } from './Icon';

export function Alarm({ icon = 'warning', title, to, about, words, who, children }: { icon?: IconName; title: ReactNode; /** Where the title leads. */ to?: string; /** Where it came from and when, beside the title. */ about?: ReactNode; words?: ReactNode; /** How it stands, before what to press. */ who?: ReactNode; /** What to press. */ children?: ReactNode }) {
  return (
    <section className="al" aria-label={typeof title === 'string' ? title : undefined}>
      <span className="al-sign"><Icon name={icon} size={20} /></span>
      <div className="al-words"><div className="al-title"><h2>{to ? <Link to={to}>{title}</Link> : title}</h2>{about && <span>{about}</span>}</div>{words && <p className="al-said">{words}</p>}</div>
      {who && <p className="al-who">{who}</p>}
      {children && <div className="al-do">{children}</div>}
    </section>
  );
}
