// A booking, a note or a charge needs an authorization that is not on file yet: it is added on the member's case, in a new tab, so that nothing typed here is lost.
import { useMeta } from '../../lib/meta';

export function AddAuthorization({ memberId }: { memberId: string | null | undefined }) {
  const { can } = useMeta();
  if (!memberId || !can('authorization.create')) return null;
  return <a href={`/o/member/${memberId}?tab=case-authorization`} target="_blank" rel="noreferrer">Add an authorization</a>;
}
