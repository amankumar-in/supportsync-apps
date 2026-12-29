// Writing to a member opens over the page where the person is.
import type { RecordRow } from '../../lib/types';
import { ComposeWindow } from './ComposeWindow';
import { useBootstrap } from './data';

export function WriteHere({ member, name, onClose }: { member: RecordRow; name: string; onClose: () => void }) {
  const { data: boot } = useBootstrap();
  return <ComposeWindow open onClose={onClose} boot={boot} preset={{ object: 'member', id: String(member.id), name }} onSent={onClose} />;
}
