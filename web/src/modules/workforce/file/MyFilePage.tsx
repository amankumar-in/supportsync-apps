// Staff › My file: what the person has given the agency and what is still missing, with their two supervisors by name.
import { Button, Skeleton } from 'antd';
import { useState } from 'react';
import { useMeta } from '../../../lib/meta';
import { Columns, Facts, Head, Nothing, Page, Side } from '../../../ui/Page';
import { NewButton } from '../../../ui/ListBar';
import { useSize } from '../../../ui/size';
import { formatDate } from '../../../lib/format';
import '../../../styles/workforce.css';
import '../../../styles/staff-file.css';
import { useWorkforce, useWorkforceRefresh } from '../people/shared';
import { AddItem } from './AddItem';
import { fullName, type StaffFileData } from './model';
import { MyContact } from './Rest';
import { StaffFile } from './StaffFile';

export function MyFilePage() {
  const { meta } = useMeta(); const q = useWorkforce<StaffFileData>('my-file'); const [adding, setAdding] = useState(false); const refresh = useWorkforceRefresh(); const f = q.data;
  // One strong button on the page: the next step's. Without one, adding something is the strong one.
  const phone = useSize() === 'phone'; const add = () => setAdding(true); const named = (n: StaffFileData['direct']) => (n ? `${fullName(n)}${n.until ? ` (until ${formatDate(n.until)})` : ''}` : 'None');
  return (
    <Page cards parts className="sf-page">
      <Head title="My file" about={f && <>{`Direct supervisor: ${named(f.direct)}`} · {`Clinical supervisor: ${named(f.clinical)}`}</>} actions={phone || !f?.next ? <NewButton words="Add document" onClick={add} /> : <Button onClick={add}>Add document</Button>} />
      {q.error ? <Nothing title="Could not load your file" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{q.error.message}</Nothing> : !f ? <Skeleton active paragraph={{ rows: 8 }} /> : (
        <Columns side={<Side title="Work"><Facts items={[f.person.job_title && ['Job title', f.person.job_title], f.person.start_date && ['Start date', formatDate(f.person.start_date)], f.clearance && ['Clearance', f.clearance.cleared ? 'Cleared' : 'Not cleared yet'], f.clinical_right.supervises.length > 0 && ['You clinically supervise', f.clinical_right.supervises.join(', ')]]} /></Side>}>
          <StaffFile file={f} />
          <MyContact userId={meta.user.id} has={f.has} />
        </Columns>
      )}
      {adding && <AddItem onClose={() => { setAdding(false); refresh(); }} />}
    </Page>
  );
}
