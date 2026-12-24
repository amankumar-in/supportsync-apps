// Documents home, as Google Drive's: the few files worth opening now, each with the reason, and under them what was worked on last.
import { useQuery } from '@tanstack/react-query';
import { Button, Skeleton } from 'antd';
import { useState } from 'react';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DataTable } from '../../../platform/DataTable';
import { Nothing, Section } from '../../../ui/Page';
import { act, errorText, type DocumentRow } from '../api';
import { documentsKey, useDocumentList } from './data';
import { Details } from './Details';
import { FileIcon } from './FileIcon';
import { Preview } from './Preview';
import { Thumb } from './Thumb';

type Suggested = DocumentRow & { reason: string };
export function HomeFiles({ onAll }: { onAll: () => void }) {
  const { personName } = useMeta();
  const suggested = useQuery({ queryKey: [...documentsKey, 'suggested'], queryFn: () => act<{ documents: Suggested[] }>('list_suggested_documents') });
  const recent = useDocumentList({ view: 'recent' }, {}, { key: 'updated_at', dir: 'desc' }, 1, 15);
  const [open, setOpen] = useState<{ docs: DocumentRow[]; index: number } | null>(null);
  const [details, setDetails] = useState<string | null>(null);
  const worth = suggested.data?.documents ?? [];
  const last = recent.data?.documents ?? [];
  if (suggested.isLoading || recent.isLoading) return <Skeleton active paragraph={{ rows: 8 }} />;
  if (recent.error) return <Nothing title={errorText(recent.error)} action={<Button onClick={() => void recent.refetch()}>Try again</Button>} />;
  return (
    <>
      {suggested.error ? <p role="alert">{errorText(suggested.error)}</p> : worth.length > 0 && (
        <Section title="Suggested">
          <ul className="dx-grid">
            {worth.map((d, index) => (
              <li key={d.id}>
                <button type="button" className="dx-card" onClick={() => setOpen({ docs: worth, index })}><Thumb doc={d} /><span className="dx-name-text">{d.name}</span></button>
                <span className="dx-card-foot"><small>{d.reason}</small></span>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Section title="Recent" extra={last.length > 0 ? <Button type="link" onClick={onAll}>See all recent</Button> : undefined}>
        {!last.length ? <Nothing title="No recent documents" /> : (
          <DataTable<DocumentRow> opens={{ run: (d) => setOpen({ docs: last, index: last.findIndex((x) => x.id === d.id) }) }} rowKey="id" dataSource={last} pagination={false} cards={['Date modified']} columns={[
            { title: 'Name', render: (_, d) => <span className="dx-name"><FileIcon doc={d} /><b className="dx-name-text">{d.name}</b></span> },
            { title: 'Member', dataIndex: 'member_name', width: 180 },
            { title: 'Date modified', width: 140, render: (_, d) => formatDate(d.updated_at) },
            { title: 'Owner', width: 160, render: (_, d) => personName(d.owner_id ?? d.created_by) },
          ]} />
        )}
      </Section>
      {open && <Preview docs={open.docs} index={open.index} onIndex={(index) => setOpen({ ...open, index })} onClose={() => setOpen(null)} onDetails={(d) => { setOpen(null); setDetails(d.id); }} />}
      {details && <Details key={details} id={details} folders={[]} onClose={() => setDetails(null)} />}
    </>
  );
}
