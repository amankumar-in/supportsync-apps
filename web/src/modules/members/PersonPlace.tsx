// "Details and family" of a member: how to reach them, who they are, the people around them, who works on the case, and their website. Each card is short and says what is on file; every field stands
// on "All details", and what the member's website holds on its own page. Drawn in design/member-pages; precedents: a person in Gusto, Deel and Attio.
import { useQuery } from '@tanstack/react-query';
import { Button } from 'antd';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { agencyToday, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { useParts } from '../../platform/Places';
import { Panel } from '../../ui/Page';
import { useSize } from '../../ui/size';
import { CareTeam } from './CaseOverview';
import { FactList, ReachCard } from './Reach';
import { RelationshipsTab } from './RelationshipsTab';
import '../../styles/person-member.css';

/** Whole years between a date of birth and the agency's today. */
function age(born: string): number { const [y, m, d] = born.slice(0, 10).split('-').map(Number) as [number, number, number]; const [ty, tm, td] = agencyToday().split('-').map(Number) as [number, number, number]; return ty - y - (tm < m || (tm === m && td < d) ? 1 : 0); }

function About({ member: m }: { member: RecordRow }) {
  const { option, can } = useMeta(); const s = (v: unknown) => (v ? String(v) : ''); const label = (list: string, v: unknown) => (v ? option(list, v)?.label ?? String(v) : ''); const name = String(m.preferred_name || m.first_name || 'this member');
  const legal = [m.first_name, m.middle_name, m.last_name, m.suffix].filter(Boolean).join(' '); const sex = [label('sex_at_birth', m.sex_at_birth), label('pronouns', m.pronouns).toLowerCase()].filter(Boolean).join(', ');
  const home = label('housing_status', m.housing_status); const alone = m.household_size && Number(m.household_size) === 1; const lives = [alone ? 'Alone' : m.household_size ? `${s(m.household_size)} in the household` : '', home ? (alone || m.household_size ? home.toLowerCase() : home) : ''].filter(Boolean).join(', ');
  const work = [s(m.occupation), label('employment_status', m.employment_status)].filter(Boolean).map((w, i) => (i ? w.toLowerCase() : w)).join(', ');
  return (
    <Panel title={`About ${name}`} extra={can('member.edit') && <Link to="?tab=person&edit=1">Edit</Link>}>
      <FactList of={[
        ['Legal name', legal, m.former_names ? `Before: ${s(m.former_names)}` : undefined], Boolean(m.preferred_name) && ['Goes by', s(m.preferred_name)],
        ['Born', m.date_of_birth ? `${formatDate(m.date_of_birth)}, ${age(s(m.date_of_birth))} years old` : <span className="mp-none">Not asked yet</span>],
        Boolean(sex) && ['Sex, pronouns', sex], Boolean(lives) && ['Lives', lives], Boolean(m.income) && ['Income', s(m.income)], Boolean(work) && ['Work', work], Boolean(m.number) && ['Member no.', s(m.number)], Boolean(m.status) && ['Status', label('member_status', m.status)], Boolean(m._labels?.site_id) && ['Office', s(m._labels?.site_id)],
      ]} />
    </Panel>
  );
}

interface Portal { account: { status: string; last_seen_at: string | null } | null; invites: Array<{ state: string; contact_id: string | null; expires_at: string }>; todos: Array<{ status: string }>; change?: unknown; member: { has_date_of_birth: boolean; old_enough: boolean } }
/** How the member stands with their own website, in one sentence; everything about it is one press away. */
function Website({ member }: { member: RecordRow }) {
  const { can } = useMeta(); const id = String(member.id); const part = useParts().find((p) => p.key === 'member-app'); const d = useQuery({ queryKey: ['member-app', id], queryFn: () => api<Portal>(`/api/members/${id}/portal`), enabled: Boolean(part), retry: false }).data; if (!part || !d) return null;
  const name = String(member.preferred_name || member.first_name || 'The member'); const active = d.account?.status === 'active'; const waiting = d.invites.find((i) => i.state === 'waiting' && !i.contact_id); const answers = d.todos.filter((t) => ['reported', 'call_requested'].includes(t.status)).length + (d.change ? 1 : 0);
  const may = can('member.edit') && !d.account && !waiting && d.member.has_date_of_birth && d.member.old_enough;
  const stands = active ? (d.account!.last_seen_at ? `${name} last signed in on ${formatDate(d.account!.last_seen_at)}.` : `${name} has an account and has not signed in yet.`) : d.account ? `${name}’s account is closed.` : waiting ? `${name} is invited and has not signed in yet. The invitation works until ${formatDate(waiting.expires_at)}.` : !d.member.old_enough ? `${name} is too young for an own account. A parent or guardian can have one.` : `${name} is not invited yet.`;
  return (
    <Panel title="Member website" extra={<Link to={`${part.to}${may ? '&add=invite' : ''}`}>{may ? 'Invite' : 'Open'}</Link>}>
      <p className="dp-say">{stands}{answers ? ` ${answers} ${answers === 1 ? 'answer waits' : 'answers wait'} for you.` : ''}</p>
    </Panel>
  );
}

export function PersonPlace({ member }: { member: RecordRow }) {
  const phone = useSize() === 'phone'; const reach = <ReachCard member={member} />; const people = <RelationshipsTab member={member} />; const team = <CareTeam member={member} />; const about = <About member={member} />; const site = <Website member={member} />;
  if (phone) return <div className="dp">{reach}{people}{team}{about}{site}</div>;
  return <div className="dp is-two"><div className="dp-column">{reach}{about}</div><div className="dp-column">{people}{team}{site}</div></div>;
}
