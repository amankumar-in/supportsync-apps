// The head of the writing pages on a computer: the way back, who it is about and what can harm them, then Save and finish later. The way back and the
// buttons are the page's own (PlanView); the person stands between them in the same line, which is all the top of this page holds (careplan-write.css).
import { Tooltip } from 'antd';
import { useContext } from 'react';
import { createPortal } from 'react-dom';
import { useRecord } from '../../../lib/records';
import { useMeta } from '../../../lib/meta';
import { Face } from '../../../ui/Face';
import { BarSlot } from '../../../ui/Frame';
import { Icon } from '../../../ui/Icon';
import { useAlerts } from '../../members/ChartNotes';
import { harms } from '../../members/Head';
import { allergyLine, useMemberChart } from '../../members/Top';
import type { RecordRow } from '../../../lib/types';
import { flagWords } from '../shared';
import type { PlanView } from './data';

/** What must not be missed while the plan is written: allergies, a safety hold, a danger of a screening and every alert. */
function Warnings({ member }: { member: RecordRow }) {
  const chart = useMemberChart(member); const alerts = useAlerts(String(member.id)); const allergies = allergyLine(chart); const has = Boolean(chart?.allergies.list.length); const unknown = allergies === 'Not asked yet';
  return <span className="cpw-warnings">
    {allergies && <span className={has ? 'is-bad' : unknown ? 'is-warn' : undefined}>{has ? <Icon name="warning" /> : unknown && <Icon name="error" on />}{has ? allergies : unknown ? 'Allergies not asked yet' : 'No known allergies'}</span>}
    {Boolean(member.safety_hold) && <span className="is-bad"><Icon name="shield" />Safety hold</span>}
    {(chart?.flags ?? []).filter(harms).map((f, i) => <Tooltip key={i} title={f.message ?? f.form_name}><span className="is-bad" tabIndex={0}><Icon name="warning" />{f.label ?? flagWords(f.flag ?? f.key ?? '')}</span></Tooltip>)}
    {alerts.map((n) => <span key={n.id} className="is-bad"><Icon name="warning" />{n.text}</span>)}
  </span>;
}

export function WriteHead({ view }: { view: PlanView }) {
  const slot = useContext(BarSlot); const { can } = useMeta(); const member = useRecord('member', can('member.view') ? String(view.plan.member_id) : undefined).data;
  if (!slot) return null;
  const name = view.head.member;
  return createPortal(<div className="cpw-head">
    {name && <Face name={name} />}
    <span><strong>{name ? `${name}’s care plan` : 'Care plan'}</strong>{member && <Warnings member={member} />}</span>
  </div>, slot);
}
