import { belongsTo } from '../lib/belongs';
import { useMeta } from '../lib/meta';
import type { RecordRow } from '../lib/types';
import { Back } from '../ui/Frame';

/** The way back from a record with a page of its own: where the person came from, else the member, case or organization it belongs to, else the list. */
export function RecordBack({ record, to, label }: { record: unknown; to: string; label: string }) {
  const { can } = useMeta(); return <Back {...(belongsTo(record as RecordRow | null, can) ?? { to, label })} />;
}
