// A booking link for one person: it works once, and the meeting it books stands on that person's record.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, InputNumber, Modal, Select, Skeleton } from 'antd';
import { useEffect, useState } from 'react';
import { formatDate } from '../../lib/format';
import { Choose } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Nothing, Notice } from '../../ui/Page';
import { Link } from 'react-router';
import { useMeta } from '../../lib/meta';
import { cal, errorText } from './api';
import { DayPicker, RecordSelect } from './shared';

interface Page { id: string; name: string; active: boolean | null }
type Kind = 'member' | 'lead' | 'contact';
export function PersonalLink({ page, person, onClose }: { /** Left out: chosen here. */ page?: Page; /** Left out: chosen here. */ person?: { object: Kind; id: string }; onClose: () => void }) {
  const { can } = useMeta(); const { message } = App.useApp(); const [kind, setKind] = useState<Kind>(person?.object ?? 'member'); const [personId, setPersonId] = useState<string | null>(person?.id ?? null);
  const [days, setDays] = useState(14); const [from, setFrom] = useState<string | null>(null); const [to, setTo] = useState<string | null>(null); const [pageId, setPageId] = useState<string | null>(page?.id ?? null); const [link, setLink] = useState<{ url: string; expires_at: string } | null>(null); const [error, setError] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const pages = useQuery({ queryKey: ['cal', 'booking-pages'], queryFn: () => cal<{ pages: Page[] }>('/api/calendar/booking-pages'), enabled: !page }); const open = (pages.data?.pages ?? []).filter((p) => p.active !== false); const chosen = pageId ?? (open.length === 1 ? open[0]!.id : null);
  useEffect(() => setError(null), [personId, pageId]);
  const make = async () => {
    if (!chosen) { setError('Choose a booking page.'); return; } if (!personId) { setError(`Choose a ${kind}.`); return; }
    setBusy(true); setError(null); try { setLink(await cal(`/api/calendar/booking-pages/${chosen}/link`, { json: { [`${kind}_id`]: personId, expires_in_days: days, from, to } })); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const copy = async () => { try { await navigator.clipboard.writeText(link!.url); message.success('Link copied'); } catch { message.error('The link could not be copied. Select it and copy it.'); } };
  return (
    <Modal open title="Booking link" onCancel={onClose} footer={null} destroyOnHidden>
      {!page && pages.isPending ? <Skeleton active /> : !page && !open.length ? <Nothing title={pages.error ? 'Booking pages could not load' : 'No booking page is open'} action={!pages.error && can('booking_page.create') && <Link to="/calendar/booking-pages">Booking pages</Link>} /> : link ? (
        <>
          <Input readOnly value={link.url} aria-label="Booking link" onFocus={(e) => e.currentTarget.select()} /><p className="ss-quiet">Works once, until {formatDate(link.expires_at)}</p>
          <div className="ss-modal-actions"><Button onClick={onClose}>Close</Button><Button type="primary" icon={<Icon name="copy" />} onClick={() => void copy()}>Copy link</Button></div>
        </>
      ) : (
        <Form layout="vertical" onFinish={() => void make()}>
          <Notice of={[error && { tone: 'bad', title: error }]} />
          {!page && open.length > 1 && <Form.Item label="Booking page" required><Select placeholder="Select" value={chosen} onChange={setPageId} options={open.map((p) => ({ value: p.id, label: p.name }))} /></Form.Item>}
          {!person && <Form.Item label="For" required><Choose label="For" value={kind} onChange={(v: string) => { setKind(v as Kind); setPersonId(null); }} options={[{ value: 'member', label: 'Member' }, { value: 'lead', label: 'Lead' }, { value: 'contact', label: 'Contact' }]} /></Form.Item>}
          {!person && <Form.Item label={kind === 'member' ? 'Member' : kind === 'lead' ? 'Lead' : 'Contact'} required><RecordSelect key={kind} purpose="booking" object={kind} value={personId} onChange={(v: never) => setPersonId(v)} placeholder="Search" /></Form.Item>}
          <Form.Item label="Expires after (days)" required><InputNumber min={1} max={90} value={days} onChange={(n) => setDays(Number(n ?? 14))} /></Form.Item>
          <Form.Item label="First day offered" htmlFor="link-from"><DayPicker id="link-from" ariaLabel="First day offered" className="ss-full" allowClear value={from} onChange={setFrom} /></Form.Item>
          <Form.Item label="Last day offered" htmlFor="link-to"><DayPicker id="link-to" ariaLabel="Last day offered" className="ss-full" allowClear value={to} min={from ?? undefined} onChange={setTo} /></Form.Item>
          <div className="ss-modal-actions"><Button onClick={onClose}>Cancel</Button><Button type="primary" htmlType="submit" loading={busy}>Create link</Button></div>
        </Form>
      )}
    </Modal>
  );
}
