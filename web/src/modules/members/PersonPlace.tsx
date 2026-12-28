// "Details and family" of a member: how to reach them, who they are, the people around them, who works on the case, and their website. Each part is short and says what is on file; every field stands
// on "All details", and what the member's website holds on its own page. Drawn and agreed on 2026-12-28.
import { useQuery } from '@tanstack/react-query';
import { Button } from 'antd';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { useParts } from '../../platform/Places';
import { Rows } from '../../ui/Cards';
import { Panel } from '../../ui/Page';
import { useSize } from '../../ui/size';
import { CareTeam } from './CaseOverview';
import { FactList, Reach } from './Reach';
import { RelationshipsTab } from './RelationshipsTab';

function About({ member: m }: { member: RecordRow }) {
  const { option, can } = useMeta(); const s = (v: unknown) => (v ? String(v) : ''); const label = (list: string, v: unknown) => (v ? option(list, v)?.label ?? String(v) : ''); const name = String(m.preferred_name || m.first_name || 'this member'); const details = useParts().find((p) => p.key === 'details');
  const legal = [m.first_name, m.middle_name, m.last_name, m.suffix].filter(Boolean).join(' '); const sex = [label('sex_at_birth', m.sex_at_birth), label('pronouns', m.pronouns)].filter(Boolean).join(', ');
  return (
    <Panel title={`About ${name}`} extra={can('member.edit') && <Link to="?tab=person&edit=1">Edit</Link>}>
      <FactList of={[
        ['Legal name', legal, m.former_names ? `Before: ${s(m.former_names)}` : undefined], Boolean(m.preferred_name) && ['Goes by', s(m.preferred_name)], ['Born', m.date_of_birth ? formatDate(m.date_of_birth) : <span className="mp-none">Not asked yet</span>],
        Boolean(sex) && ['Sex, pronouns', sex], Boolean(m.number) && ['Member no.', s(m.number)], ['Status', label('member_status', m.status)], Boolean(m._labels?.site_id) && ['Office', s(m._labels?.site_id)],
      ]} />
      {details && <div className="mb-acts"><Link to={details.to}><Button>Show all details</Button></Link></div>}
    </Panel>
  );
}

interface Portal { account: { status: string; last_seen_at: string | null } | null; invites: Array<{ state: string; contact_id: string | null; expires_at: string }>; todos: Array<{ status: string }>; change?: unknown; member: { has_date_of_birth: boolean; old_enough: boolean } }
/** How the member stands with their own website, in one row; everything about it is one press away. */
function Website({ member }: { member: RecordRow }) {
  const { can } = useMeta(); const id = String(member.id); const part = useParts().find((p) => p.key === 'member-app'); const d = useQuery({ queryKey: ['member-app', id], queryFn: () => api<Portal>(`/api/members/${id}/portal`), enabled: Boolean(part), retry: false }).data; if (!part || !d) return null;
  const name = String(member.preferred_name || member.first_name || 'The member'); const active = d.account?.status === 'active'; const waiting = d.invites.find((i) => i.state === 'waiting' && !i.contact_id); const answers = d.todos.filter((t) => ['reported', 'call_requested'].includes(t.status)).length + (d.change ? 1 : 0);
  const may = can('member.edit') && !d.account && !waiting && d.member.has_date_of_birth && d.member.old_enough;
  const title = answers ? `${answers} ${answers === 1 ? 'answer waits' : 'answers wait'} for you` : active ? 'Has an account' : d.account ? 'Account closed' : waiting ? 'Invited, not signed in yet' : 'Not invited yet';
  const note = active ? (d.account!.last_seen_at ? `Last signed in ${formatDate(d.account!.last_seen_at)}` : 'Never signed in') : waiting ? `The invitation works until ${formatDate(waiting.expires_at)}` : d.account ? undefined : !d.member.old_enough ? 'Too young for an own account. A parent or guardian can have one.' : `There ${name} sees visits, messages and papers to sign`;
  return <Panel title="Member website"><Rows label="Member website" items={[{ key: 'site', title, note, actions: <Link to={`${part.to}${may ? '&add=invite' : ''}`}><Button>{may ? 'Invite' : 'Open'}</Button></Link> }]} /></Panel>;
}

export function PersonPlace({ member }: { member: RecordRow }) {
  const phone = useSize() === 'phone'; const people = <RelationshipsTab member={member} />; const team = <CareTeam member={member} />; const site = <Website member={member} />;
  if (phone) return <div className="plc-stack"><Reach member={member} />{people}{team}<About member={member} />{site}</div>;
  return <div className="mo"><div className="mo-two"><div className="mo-work"><Reach member={member} /><About member={member} /></div><aside className="mo-work" aria-label="People">{people}{team}{site}</aside></div></div>;
}
