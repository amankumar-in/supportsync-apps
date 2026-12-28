// A booking, a note or a charge needs an authorization that is not on file yet: it is added in the member's place Authorization, in a new tab, so that nothing typed here is lost.
import { memberAddress } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';

export function AddAuthorization({ memberId }: { memberId: string | null | undefined }) {
  const { can } = useMeta();
  if (!memberId || !can('authorization.create')) return null;
  return <a href={`${memberAddress(memberId, 'authorization')}&add=authorization`} target="_blank" rel="noreferrer">Add an authorization</a>;
}
