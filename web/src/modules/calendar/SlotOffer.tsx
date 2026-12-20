// When a time opens up (a cancellation, a reschedule, or a slot picked on the waitlist screen):
// shows who on the waitlist fits, best match first, and lets staff offer the time or book it.
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Empty, List, Modal, Radio, Skeleton, Space, Tag, Typography } from 'antd';
import { useState } from 'react';
import { useMeta } from '../../lib/meta';
import { cal, ConflictError, errorText, useBootstrap, useRefreshCalendar } from './api';
import { whenText } from './time';
import type { ActionResult, WaitlistMatch } from './types';

export interface OpenSlot { start_at: string; end_at: string; staff_id: string; appointment_type_id?: string | null; site_id?: string | null; location_type?: string | null; calendar_id?: string | null }

export function SlotOfferModal({ slot, matches, onClose }: { slot: OpenSlot; matches?: WaitlistMatch[]; onClose: () => void }) {
  const { message } = App.useApp();
  const { can, option, personName } = useMeta();
  const { data: boot } = useBootstrap();
  const refresh = useRefreshCalendar();
  const tz = boot?.settings.time_zone ?? boot?.time_zone ?? 'America/Los_Angeles';
  const [picked, setPicked] = useState<string[]>([]);
  const [channel, setChannel] = useState<'sms' | 'email' | undefined>();
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Array<{ waitlist_entry_id: string; offered: boolean; channel?: string; reason?: string }> | null>(null);
  const query = useQuery({
    queryKey: ['cal', 'waitlist', 'matches', slot], enabled: !matches && can('waitlist_entry.view'),
    queryFn: () => cal<{ matches: WaitlistMatch[] }>(`/api/calendar/waitlist/matches?${new URLSearchParams({ start: slot.start_at, end: slot.end_at, ...(slot.staff_id ? { staff_id: slot.staff_id } : {}), ...(slot.appointment_type_id ? { appointment_type_id: slot.appointment_type_id } : {}), ...(slot.site_id ? { site_id: slot.site_id } : {}) })}`),
  });
  const list = matches ?? query.data?.matches ?? [];
  const reasonText: Record<string, string> = { no_permission: 'has not agreed to be contacted this way', no_contact_details: 'has no phone number or email on file', safety_hold: 'is on a safety hold', quiet_hours: 'is in their quiet hours', member_not_found: 'could not be found' };

  const offer = async () => {
    setBusy(true);
    try {
      const result = await cal<{ results: Array<{ waitlist_entry_id: string; offered: boolean; channel?: string; reason?: string }> }>('/api/calendar/waitlist/offer', { json: { entry_ids: picked, slot, channel } });
      setOutcome(result.results);
      refresh();
    } catch (error) { void message.error(errorText(error)); } finally { setBusy(false); }
  };
  const book = async (entryId: string, overrideReason?: string) => {
    setBusy(true);
    try {
      await cal<ActionResult>(`/api/calendar/waitlist/${entryId}/book`, { json: { event: { start_at: slot.start_at, end_at: slot.end_at, staff_id: slot.staff_id, ...(slot.location_type ? { location_type: slot.location_type } : {}) }, override_reason: overrideReason ?? null } });
      void message.success('Booked from the waitlist');
      refresh(); onClose();
    } catch (error) {
      if (error instanceof ConflictError) void message.warning(error.warnings.map((w) => w.message).join(' ') || error.message);
      else void message.error(errorText(error));
    } finally { setBusy(false); }
  };

  return (
    <Modal
      open centered width={620} title="Fill this opening from the waitlist" onCancel={onClose} destroyOnHidden
      footer={outcome ? <Button type="primary" onClick={onClose}>Done</Button> : [
        <Button key="close" onClick={onClose}>Not now</Button>,
        <Button key="offer" type="primary" disabled={!picked.length} loading={busy} onClick={() => void offer()}>Offer to {picked.length || ''} {picked.length === 1 ? 'person' : 'people'}</Button>,
      ]}
    >
      <Typography.Paragraph><strong>{whenText(slot, tz, boot?.settings.time_format ?? '12h')}</strong>{slot.staff_id ? ` · ${personName(slot.staff_id)}` : ''}</Typography.Paragraph>
      {outcome ? (
        <List
          size="small" dataSource={outcome}
          renderItem={(r) => {
            const entry = list.find((m) => m.id === r.waitlist_entry_id)?.entry;
            return <List.Item><span>{entry?.member_name ?? 'Member'}: {r.offered ? `offer sent by ${r.channel === 'sms' ? 'text' : 'email'}` : `not sent, because the member ${reasonText[r.reason ?? ''] ?? 'could not be contacted'}`}</span></List.Item>;
          }}
        />
      ) : query.isLoading ? <Skeleton active /> : query.error ? <Alert type="error" showIcon title={errorText(query.error)} /> : !list.length ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Nobody on the waitlist fits this time." />
      ) : (
        <>
          <Typography.Paragraph type="secondary">Each person you pick gets a link. The first to accept gets the appointment and the others are told it was taken. The message names only the agency, the date and the time.</Typography.Paragraph>
          <Checkbox.Group value={picked} onChange={(v) => setPicked(v as string[])} className="ss-full">
            <List
              size="small" dataSource={list}
              renderItem={(m) => (
                <List.Item actions={can('waitlist_entry.edit') ? [<Button key="book" size="small" loading={busy} onClick={() => void book(m.id)}>Book now</Button>] : undefined}>
                  <Checkbox value={m.id} className="cal-offer-row">
                    <Space orientation="vertical" size={2}>
                      <span><strong>{m.entry.member_name ?? 'Member'}</strong> {m.entry.urgency && m.entry.urgency !== 'normal' ? <Tag color={option('priority', m.entry.urgency)?.color ?? 'red'}>{option('priority', m.entry.urgency)?.label ?? m.entry.urgency}</Tag> : null}</span>
                      <Typography.Text type="secondary">Waiting {m.entry.days_waiting} {m.entry.days_waiting === 1 ? 'day' : 'days'}{m.reasons.length ? ` · ${m.reasons.join(' · ')}` : ''}</Typography.Text>
                    </Space>
                  </Checkbox>
                </List.Item>
              )}
            />
          </Checkbox.Group>
          <Space className="ss-gap-top" wrap>
            <span>Send by</span>
            <Radio.Group value={channel ?? 'auto'} onChange={(e) => setChannel(e.target.value === 'auto' ? undefined : e.target.value)} options={[{ value: 'auto', label: 'Each person’s preferred way' }, { value: 'sms', label: 'Text' }, { value: 'email', label: 'Email' }]} />
          </Space>
        </>
      )}
    </Modal>
  );
}
