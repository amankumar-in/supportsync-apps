import { useMemo } from 'react';
import { useMeta } from './meta';

/** What an answer must hold about an appointment, so that its status reads the same on every page. Both keys are required: a page that was sent only the fixed status does not compile. */
export interface VisitStatus { status: string | null | undefined; agency_status: string | null | undefined }

/** The one status of an appointment that people read: the agency's own, when it has one, in place of the fixed one it stands on. The server has the same in `visitStatus` (platform/engine.ts). */
export function useVisitStatus(): (of: VisitStatus) => { label: string; color?: string } {
  const { option } = useMeta();
  return useMemo(() => (of) => {
    const found = (of.agency_status && option('appointment_agency_status', of.agency_status)) || option('appointment_status', of.status);
    return { label: found?.label ?? of.status ?? '', color: found?.color && found.color !== 'default' ? found.color : undefined };
  }, [option]);
}
