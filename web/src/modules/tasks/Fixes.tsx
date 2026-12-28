// Billing fixes on a computer: the reasons on the left, and on the right one reason with its charges, each with the way to where it is fixed.
// Precedent: the issues of Sentry and the payment problems of Stripe, where one cause opens with everything it holds up.
import { Button } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { agencyToday, count, formatDate } from '../../lib/format';
import { Face } from '../../ui/Face';
import { Icon } from '../../ui/Icon';
import { place, type Fix } from '../billing/MyServices';
import { causesOf, doOf, whyOf } from './Waiting';

export function Fixes({ fixes, onTask }: { fixes: Fix[]; onTask: (id: string) => void }) {
  const causes = causesOf(fixes); const [picked, setPicked] = useState<string | null>(null); const today = agencyToday();
  const [code, group, said] = causes.find(([key]) => key === picked) ?? causes[0]!;
  const since = (list: Fix[]) => { const days = Math.round((Date.parse(today) - Date.parse(list.map((f) => String(f.since).slice(0, 10)).sort()[0]!)) / 86_400_000); return days > 0 ? `Held ${count(days, 'day')}` : 'Held today'; };
  const first = place(group[0]!); const places = group.map((f) => place(f)?.label ?? 'Billing'); const one = places.every((p) => p === places[0]) && places[0] !== 'Note';
  return (
    <div className={causes.length > 1 ? 'tk-layout is-beside' : 'tk-layout'}>
      {causes.length > 1 && <section className="tk-beside"><div className="tk-list tk-list-my"><section className="tk-group tk-section" aria-label="On hold">
        <div className="tk-section-head"><span className="tk-section-name">Reasons</span></div>
        {causes.map(([key, list, words]) => (
          <div key={key} className={`tk-row tk-row-wait tk-cause${key === code ? ' is-open' : ''}`}>
            <span className="tk-face" aria-hidden><span className="tk-mark is-warm"><b>{list.length}</b></span></span>
            <button type="button" className="tk-main" aria-pressed={key === code} onClick={() => setPicked(key)}><span className="tk-subject">{doOf(list[0]!.code, words.head)}</span><span className="tk-meta"><span>{count(list.length, 'charge')}</span><span>{since(list)}</span></span></button>
          </div>
        ))}
      </section></div></section>}
      <section className="tk-pane tk-paper" aria-label={doOf(group[0]!.code, said.head)}>
        {first?.to && <div className="tk-pane-do pg-lead-do"><Link to={first.to}><Button type="primary">Fix first charge</Button></Link></div>}
        <div className="tk-detail">
          <section className="tk-part is-first"><h2 className="tk-cause-name">{doOf(group[0]!.code, said.head)}</h2><p className="tk-says"><span>{count(group.length, 'charge')}</span><span>{since(group)}</span></p></section>
          <p className="l-m0">{whyOf(group[0]!.code, said.head, group.length)}</p>
          <ul className="tk-charges">{group.map((f, i) => {
            const at = place(f); const name = f.member_name ?? `Charge ${f.line_number}`; const own = said.own[i]?.replace(/\.$/, '');
            const words = <>{f.member_name ? <Face name={f.member_name} /> : <span className="tk-mark"><Icon name="billing" size={16} /></span>}<span><b>{name}</b><small>{[own, `Service ${formatDate(f.service_date)}`].filter(Boolean).join(' · ')}</small></span><span className="tk-charge-to">{one ? null : at ? `${at.label}${at.label === 'Note' && f.note_number ? ` ${f.note_number}` : ''}` : 'Billing'}</span><Icon name="right" size={12} /></>;
            return <li key={`${f.line_id}:${f.code}`}>{at?.to ? <Link to={at.to} aria-label={`Fix ${name} in ${at.label}`}>{words}</Link> : f.task_id ? <button type="button" onClick={() => onTask(f.task_id!)}>{words}</button> : <div>{words}</div>}</li>;
          })}</ul>
        </div>
      </section>
    </div>
  );
}
