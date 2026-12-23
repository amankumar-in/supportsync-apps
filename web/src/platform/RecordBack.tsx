import { belongsTo } from '../lib/belongs';
import { useMeta } from '../lib/meta';
import { useSeen } from '../lib/recent';
import type { RecordRow } from '../lib/types';
import { Back } from '../ui/Frame';

/** The way back from a record with a page of its own: where the person came from, else the member, case or organization it belongs to, else the list. It also puts the record on the person's list of recently viewed ones. */
export function RecordBack({ object, record, to, label }: { object: string; record: unknown; to: string; label: string }) {
  useSeen(object, (record as RecordRow | null)?.id); const { can } = useMeta(); return <Back {...(belongsTo(record as RecordRow | null, can) ?? { to, label })} />;
}
