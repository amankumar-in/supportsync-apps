// Members and their cases are the same people seen two ways: one row per person, or one row per case. One page, one address (/o/member, ?by=case), one choice in the head.
import { useLocation, useNavigate } from 'react-router';
import { useMeta } from '../../lib/meta';
import { Choose } from '../../ui/Choose';

export function MemberListSwitch() {
  const { object, can } = useMeta(); const navigate = useNavigate(); const { search } = useLocation(); const member = object('member'); const episode = object('episode');
  if (!member || !episode || !can('member.view') || !can('episode.view')) return null;
  return <Choose view label="Show" value={new URLSearchParams(search).get('by') === 'case' ? 'episode' : 'member'} onChange={(v) => navigate(v === 'episode' ? '/o/member?by=case' : '/o/member')} options={[{ value: 'member', label: 'By person' }, { value: 'episode', label: 'By case' }]} />;
}
