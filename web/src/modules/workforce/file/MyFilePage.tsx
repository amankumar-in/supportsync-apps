// Staff › My file: what the person has given the agency and what is still missing, with their two supervisors by name.
import { Button, Skeleton } from 'antd';
import { useState } from 'react';
import { useMeta } from '../../../lib/meta';
import { Columns, Facts, Head, Nothing, Page, Side } from '../../../ui/Page';
import { Icon } from '../../../ui/Icon';
import { formatDate } from '../../../lib/format';
import '../../../styles/workforce.css';
import { useWorkforce, useWorkforceRefresh } from '../people/shared';
import { AddItem } from './AddItem';
import { fullName, type StaffFileData } from './model';
import { MyContact } from './Rest';
import { StaffFile } from './StaffFile';

export function MyFilePage() {
  const { meta } = useMeta(); const q = useWorkforce<StaffFileData>('my-file'); const [adding, setAdding] = useState(false); const refresh = useWorkforceRefresh(); const f = q.data;
  // One strong button on the page: the next step's. Without one, adding something is the strong one.
  const waits = Boolean(f?.next);
  return (
    <Page cards parts>
      <Head title="My file" actions={<Button type={waits ? 'default' : 'primary'} icon={<Icon name="plus" />} onClick={() => setAdding(true)}>Add document</Button>} />
      {q.error ? <Nothing title="Could not load your file" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{q.error.message}</Nothing> : !f ? <Skeleton active paragraph={{ rows: 8 }} /> : (
        <Columns side={<>
          <Side title="Supervisors"><Facts items={[['Direct supervisor', f.direct ? fullName(f.direct) : 'None'], ['Clinical supervisor', f.clinical ? `${fullName(f.clinical)}${f.clinical.until ? ` (until ${formatDate(f.clinical.until)})` : ''}` : 'None'], f.clinical_right.supervises.length > 0 && ['You clinically supervise', f.clinical_right.supervises.join(', ')]]} /></Side>
          <Side title="Work"><Facts items={[f.person.job_title && ['Job title', f.person.job_title], f.person.start_date && ['Start date', formatDate(f.person.start_date)], f.clearance && ['Work with members', f.clearance.cleared ? 'Cleared' : 'Not cleared yet']]} /></Side>
        </>}>
          <StaffFile file={f} />
          <MyContact userId={meta.user.id} />
        </Columns>
      )}
      {adding && <AddItem onClose={() => { setAdding(false); refresh(); }} />}
    </Page>
  );
}
