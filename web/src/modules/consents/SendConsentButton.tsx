import { Button } from 'antd';
import { useState } from 'react';
import { useMeta } from '../../lib/meta';
import { SendConsents } from './SendConsents';

/** Opens "Send consents" for one member, with the form for `preset` chosen. Hidden from people who cannot send one. */
export function SendConsentButton({ memberId, preset, type, size, label = 'Send consents' }: { memberId: string; preset?: string | null; type?: 'primary'; size?: 'small'; label?: string }) {
  const { can } = useMeta();
  const [open, setOpen] = useState(false);
  if (!can('consent.create') || !can('signature_request.create')) return null;
  return <><Button type={type} size={size} onClick={() => setOpen(true)}>{label}</Button>{open && <SendConsents memberId={memberId} preset={preset} onClose={() => setOpen(false)} />}</>;
}
