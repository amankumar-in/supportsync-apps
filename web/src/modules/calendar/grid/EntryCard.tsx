// The card that stands by an entry while the pointer rests on it, as in Fresha: time and state, the
// person, then what the visit is, with whom and where. A finger never sees it: a tap opens the panel.
import { Popover } from 'antd';
import { useEffect, useState, type ReactElement } from 'react';
import { formatPhone } from '../../../lib/format';
import { StatusTag } from '../shared';
import { eventTitle, memberName, visitOpen, visitTime } from './appearance';
import type { CalEvent } from '../types';

export function EntryCard({ event, tz, format, off, children }: { event: CalEvent; tz: string; format: Parameters<typeof visitTime>[2]; off: boolean; children: ReactElement }) {
  const [open, setOpen] = useState(false);
  // A press anywhere opens something else (the panel of the entry): the card gets out of its way.
  useEffect(() => {
    if (!open) return undefined;
    const close = () => setOpen(false);
    window.addEventListener('pointerdown', close, true);
    return () => window.removeEventListener('pointerdown', close, true);
  }, [open]);
  const person = event.access === 'details' ? memberName(event) : undefined;
  const state = visitOpen(event, Date.now());
  const rest = event.access === 'details' ? [event._labels?.staff_id, event.address, event._labels?.room_id].filter(Boolean) : [];
  const phones = event.access === 'details' ? event._labels?.member_phones ?? [] : [];
  return (
    <Popover
      trigger="hover" mouseEnterDelay={0.35} placement="rightTop" destroyOnHidden open={open && !off} onOpenChange={setOpen}
      content={(
        <div className="cal-card" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
          <div className="cal-card-head"><span>{visitTime(event, tz, format)}</span>{event.kind === 'appointment' && (state ? <span className="cal-card-open">{state}</span> : <StatusTag of={event} />)}</div>
          <strong>{person ?? eventTitle(event)}</strong>
          {person && event.title && <span>{event.title}</span>}
          {rest.map((line) => <span key={line} className="cal-card-more">{line}</span>)}
          {phones.map((p) => <span key={p} className="cal-card-more">{formatPhone(p)}</span>)}
        </div>
      )}
    >
      {children}
    </Popover>
  );
}
