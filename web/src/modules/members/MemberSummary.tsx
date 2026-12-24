// The short card of a member, opened from any screen about them: who it is, how they are called, coverage, program and the people who work with them.
// Precedent: the header popover of athenaOne, which says in one glance what the chart opens with.
import { Button, Popover, Skeleton } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDate, formatPhone } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { phoneNotes } from '../../lib/phone-note';
import { useRecord } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { Facts, Status } from '../../ui/Page';
import { useCase } from './case';
import { MemberPhoto } from './ChartNotes';

function Card({ member }: { member: RecordRow }) {
  const { option, personName, can } = useMeta(); const q = useCase(member.id); const c = q.data; const ep = c?.episode; const program = useRecord('episode', ep && can('episode.view') ? ep.id : undefined).data?._labels?.program_id;
  const word = (list: string, v: unknown) => (v ? option(list, v)?.label ?? String(v) : null);
  const phone = member.phone ? String(member.phone) : null; const notes = phoneNotes(member, 'phone'); const language = word('language', member.spoken_language);
  const legal = [member.first_name, member.last_name].filter(Boolean).map(String).join(' ');
  return (
    <div className="mb-card">
      <div className="mb-card-top"><MemberPhoto member={member} size={56} /><div><Link to={`/o/member/${member.id}`}>{String(member._name ?? legal)}</Link><span>{[member.preferred_name ? `Goes by ${String(member.preferred_name)}` : null, word('pronouns', member.pronouns)].filter(Boolean).join(', ')}</span></div>
        {Boolean(member.status) && <Status tone={member.status === 'active' ? 'good' : 'none'}>{word('member_status', member.status)}</Status>}</div>
      {q.isLoading ? <Skeleton active title={false} paragraph={{ rows: 5 }} /> : (
        <Facts items={[
          ['Member number', String(member.number ?? '')], Boolean(member.cin) && ['CIN', String(member.cin)],
          ['Phone', phone ? <>{formatPhone(phone)}{notes.length > 0 && <small> {notes.join(', ')}</small>}</> : 'Not recorded'],
          language !== null && ['Language', [language, member.interpreter_needed ? 'interpreter' : null].filter(Boolean).join(', ')],
          ['Program', ep ? [program, word('episode_stage', ep.stage)].filter(Boolean).join(', ') : 'No open case'],
          ['Payer', c?.coverage?.payer ? `${c.coverage.payer}${c.coverage.active === false ? ', not eligible' : ''}, checked ${formatDate(c.coverage.run_at)}` : 'Not checked'],
          ['Care manager', ep?.care_manager_id ? personName(ep.care_manager_id) : 'Not assigned'],
          ...(c?.team ?? []).filter((t) => t.user_id !== ep?.care_manager_id).slice(0, 5).map((t): [string, string] => [word('care_team_role', t.role) ?? 'Care team', [t.name ?? (t.user_id ? personName(t.user_id) : null), t.organization].filter(Boolean).join(', ')]),
        ]} />
      )}
    </div>
  );
}

export function MemberSummary({ member }: { member: RecordRow }) {
  const [open, setOpen] = useState(false);
  return <Popover trigger="click" placement="bottomLeft" open={open} onOpenChange={setOpen} destroyOnHidden content={<Card member={member} />}><Button type="link" size="small" className="mb-card-open" aria-expanded={open}>Member summary</Button></Popover>;
}
