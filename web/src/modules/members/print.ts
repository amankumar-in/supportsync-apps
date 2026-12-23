// Prints made from a chart are kept in the audit log, however the person starts them.
import { useEffect } from 'react';
import { act } from '../cards/data';

export function useChartPrint(object: string, id: string | undefined, what: 'face_sheet' | 'activity' | 'notes'): void {
  useEffect(() => {
    if (!id) return undefined;
    const record = () => void act('record_chart_print', { object, record_id: id, what }).catch(() => undefined);
    window.addEventListener('beforeprint', record);
    return () => window.removeEventListener('beforeprint', record);
  }, [object, id, what]);
}
