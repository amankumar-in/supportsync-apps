import { belongsTo } from './belongs';
import { useMeta } from './meta';
import type { RecordRow } from './types';
import { useWayBack } from './way-back';

/** The general page of a record about a member stands under that member in the menu, as a form, a note and a care plan do. Any other record stands where its kind does. */
export function useOnMember(object: string, record: RecordRow | null | undefined): void {
  const { can } = useMeta(); const up = belongsTo(record, can, object); const on = Boolean(up?.to.startsWith('/o/member/'));
  useWayBack(on ? up! : { to: '/o/member', label: '' }, on);
}
