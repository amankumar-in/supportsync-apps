// A print of a report is kept in the audit log, however it is started (the menu or the browser's own Print).
import { useEffect } from 'react';
import { act } from '../../lib/act';

export function usePrintRecord(kind: 'report' | 'dashboard', id: string | undefined): void {
  useEffect(() => {
    if (!id) return undefined;
    const record = () => void act('record_report_print', { kind, id }).catch(() => undefined);
    window.addEventListener('beforeprint', record); return () => window.removeEventListener('beforeprint', record);
  }, [kind, id]);
}
