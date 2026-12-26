// A meeting from a record: the calendar's own editor, with the record and its person filled in, or a link with which they choose a time.
import { Button, Dropdown } from 'antd';
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { useMeta } from '../../lib/meta';
import { useRecord } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { CalHost, useCalHost } from '../calendar/host';
import { Icon } from '../../ui/Icon';

const PersonalLink = lazy(() => import('../calendar/PersonalLink').then((m) => ({ default: m.PersonalLink })));
const id = (r: RecordRow | undefined, key: string) => (typeof r?.[key] === 'string' && r[key] ? (r[key] as string) : null);

function Start({ draft, onDone }: { draft: Record<string, unknown>; onDone: () => void }) {
  const { newEntry, editorOpen } = useCalHost(); const begun = useRef(false); const was = useRef(false);
  useEffect(() => { if (!begun.current) { begun.current = true; newEntry(draft); } }, [draft, newEntry]);
  useEffect(() => { if (was.current && !editorOpen) onDone(); was.current = editorOpen; }, [editorOpen, onDone]);
  return null;
}

export function Meet({ object, recordId, folded, onDone, children }: { object: string; recordId: string; /** Where three buttons with words do not fit: the choices stand under the three dots. */ folded?: boolean; onDone: () => void; /** The page's own button, which takes these choices into its menu. */ children?: (more: Array<{ key: string; label: string }>, pick: (key: string) => void) => ReactNode }) {
  const { can } = useMeta(); const [open, setOpen] = useState<'meeting' | 'link' | null>(null); const { data: record } = useRecord(object, recordId);
  const contactId = object === 'contact' ? recordId : id(record, 'contact_id'); const { data: contact } = useRecord(contactId ? 'contact' : '__none__', contactId ?? undefined);
  if (!can('calendar_event.create') || !record) return children ? <>{children([], () => undefined)}</> : null;
  const guest = object === 'lead' ? record : contact; const email = id(guest, 'email'); const who = String(guest?._name ?? record._name ?? '');
  const draft = {
    kind: 'event', title: `Meeting with ${who}`, [`${object}_id`]: recordId, ...(contactId ? { contact_id: contactId } : {}), ...(object !== 'organization' && id(record, 'organization_id') ? { organization_id: id(record, 'organization_id') } : {}),
    ...(email ? { attendees: [{ type: 'guest', email, name: String(guest?._name ?? '') }] } : {}),
  };
  const person = object === 'lead' ? { object: 'lead' as const, id: recordId } : contactId ? { object: 'contact' as const, id: contactId } : null; const link = Boolean(person) && can('booking_page.view');
  const button = folded ? <Button size="small" icon={<Icon name="more" />} aria-label="More" /> : <Button size="small" onClick={link ? undefined : () => setOpen('meeting')}>Schedule meeting</Button>;
  const done = () => { setOpen(null); onDone(); };
  return (
    <>
      {children ? children([{ key: 'meeting', label: 'Schedule meeting' }, ...(link ? [{ key: 'link', label: 'Booking link' }] : [])], (key) => setOpen(key as 'meeting' | 'link')) : link || folded ? <Dropdown trigger={['click']} menu={{ items: [{ key: 'meeting', label: 'Schedule meeting' }, ...(link ? [{ key: 'link', label: 'Booking link' }] : [])], onClick: ({ key }) => setOpen(key as 'meeting' | 'link') }}>{button}</Dropdown> : button}
      {open === 'meeting' && <CalHost><Start draft={draft} onDone={done} /></CalHost>}
      {open === 'link' && person && <Suspense fallback={null}><PersonalLink person={person} onClose={() => setOpen(null)} /></Suspense>}
    </>
  );
}
