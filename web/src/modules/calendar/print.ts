// Prints of the calendar are kept in the audit log, however they are started (the menu or the browser's own Print).
import { useEffect } from 'react';
import { act } from '../cards/data';

interface Printed { what: 'calendar' | 'day_sheet' | 'appointment'; date?: string; event_id?: string }
/** What is on top of the screen: an open appointment is printed instead of the calendar behind it. */
const open: Printed[] = [];
const record = () => { const top = open.at(-1); if (top) void act('record_calendar_print', { ...top }).catch(() => undefined); };

export function usePrintRecord(what: Printed['what'], date?: string, event_id?: string): void {
  useEffect(() => {
    const mine: Printed = { what, ...(date ? { date } : {}), ...(event_id ? { event_id } : {}) };
    if (!open.length) window.addEventListener('beforeprint', record);
    open.push(mine);
    return () => { open.splice(open.indexOf(mine), 1); if (!open.length) window.removeEventListener('beforeprint', record); };
  }, [what, date, event_id]);
}
