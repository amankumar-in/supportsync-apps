// A death is the first thing to know on the record (MEMB-024): it stands above everything else, with what has stopped.
import { Alert } from 'antd';
import { formatDate } from '../../lib/format';
import type { RecordRow } from '../../lib/types';

export function DeathNotice({ member }: { member: RecordRow }) {
  if (member.status !== 'deceased') return null;
  return <Alert type="info" showIcon className="ss-gap-bottom" title={member.date_of_death ? `Died ${formatDate(member.date_of_death as string)}` : 'Recorded as deceased'} description="No messages or reminders go to this member." />;
}
