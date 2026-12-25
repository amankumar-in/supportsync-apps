// Members and their cases are the same people seen two ways: one row per person, or one row per case. One place in the menu, one switch in the head.
import { useLocation, useNavigate } from 'react-router';
import { useMeta } from '../../lib/meta';
import { Choose } from '../../ui/Choose';

export function MemberListSwitch() {
  const { object, can } = useMeta(); const navigate = useNavigate(); const { pathname } = useLocation(); const member = object('member'); const episode = object('episode');
  if (!member || !episode || !can('member.view') || !can('episode.view')) return null;
  return <Choose label="Show" value={pathname.startsWith('/o/episode') ? 'episode' : 'member'} onChange={(v) => navigate(`/o/${v}`)} options={[{ value: 'member', label: member.plural }, { value: 'episode', label: episode.plural }]} />;
}
