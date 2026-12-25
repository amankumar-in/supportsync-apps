// Sends the person who referred a secure link with the status, and shows when it was sent and opened.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Tooltip, Typography } from 'antd';
import { act } from '../../lib/act';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';

interface View { allowed: boolean; why: string | null; on: boolean; to: string | null; status: string; sends: Array<{ sent_to: string; sent_at: string; opened_at: string | null }> }

export function SendReferrerStatus({ referralId, updated }: { referralId: string; updated: unknown }) {
  const { can } = useMeta(); const { modal, message } = App.useApp();
  const q = useQuery({ queryKey: ['referrer-updates', referralId, updated], queryFn: () => act<View>('get_referrer_updates', { referral_id: referralId }) });
  const d = q.data;
  if (!d?.on || !can('referral.edit')) return null;
  const last = d.sends[0];
  const send = () => modal.confirm({
    title: 'Send the status to the referrer?', content: `${d.to} gets a link that shows the status (${d.status}), the referral number and the date received. The email includes no names.`, okText: 'Send',
    onOk: async () => { try {
      const r = await act<{ link?: string }>('send_referrer_status', { referral_id: referralId }); void q.refetch();
      if (r.link) modal.info({ title: 'No email is sent from here', content: <><p>Give {d.to} this link.</p><Typography.Paragraph copyable>{r.link}</Typography.Paragraph></> });
      else message.success('Status sent');
    } catch (e) { message.error((e as Error).message); } },
  });
  return (
    <Tooltip title={d.why ?? (last ? `Sent ${formatDateTime(last.sent_at)}. ${last.opened_at ? `Opened ${formatDateTime(last.opened_at)}` : 'Not opened'}` : null)}>
      <Button data-saves disabled={!d.allowed} onClick={send}>Send status to referrer</Button>
    </Tooltip>
  );
}
