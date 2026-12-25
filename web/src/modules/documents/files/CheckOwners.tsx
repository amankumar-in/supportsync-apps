// Agency files that name a member: filed as the agency's own, they open to everyone who sees documents. An administrator moves
// each to its member or keeps it; nothing moves by itself. Precedent: the misfiled-document work queue of athenahealth.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Space } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { formatDateTime } from '../../../lib/format';
import { DataTable } from '../../../platform/DataTable';
import { Nothing } from '../../../ui/Page';
import { act, errorText } from '../api';
import { documentsKey, useRefreshDocuments } from './data';

interface Doubtful { id: string; name: string; added_on: string; added_by: string | null; folder: string | null; member_id: string; member: string; found_in: 'name' | 'text' }

export function CheckOwners() {
  const { message, modal } = App.useApp();
  const refresh = useRefreshDocuments();
  const [params, setParams] = useSearchParams();
  const [busy, setBusy] = useState<string | null>(null);
  const q = useQuery({ queryKey: [...documentsKey, 'owners'], queryFn: () => act<{ files: Doubtful[] }>('list_agency_files_about_members', {}) });
  const open = (id: string) => { const next = new URLSearchParams(params); next.set('doc', id); setParams(next); };
  const decide = async (file: Doubtful, member: string | null) => {
    setBusy(file.id);
    try {
      await act('set_whose_agency_file', { document_id: file.id, member_id: member });
      void message.success(member ? `Moved to ${file.member}` : 'Kept as an agency document');
      await refresh();
    } catch (error) { void message.error(errorText(error)); }
    finally { setBusy(null); }
  };
  if (q.error) return <Nothing title={errorText(q.error)} />;
  return (
    <DataTable<Doubtful> opens={{ run: (file) => open(file.id) }} rowKey="id" loading={q.isLoading} dataSource={q.data?.files ?? []} pagination={{ pageSize: 25, hideOnSinglePage: true }}
      cards={['Member', 'Found in']} locale={{ emptyText: 'No documents' }} columns={[
        { title: 'Document', render: (_, f) => <b>{f.name}</b> },
        { title: 'Member', dataIndex: 'member' },
        { title: 'Found in', render: (_, f) => (f.found_in === 'name' ? 'File name' : 'Text of the document') },
        { title: 'Folder', render: (_, f) => f.folder ?? 'Agency documents' },
        { title: 'Added', render: (_, f) => `${formatDateTime(f.added_on)}${f.added_by ? ` by ${f.added_by}` : ''}` },
        {
          key: 'do', title: '', render: (_, f) => (
            <Space wrap>
              <Button size="small" loading={busy === f.id} onClick={() => modal.confirm({ title: `Move to ${f.member}?`, content: `“${f.name}” will open only to people who can open ${f.member}’s record.`, okText: 'Move', onOk: () => decide(f, f.member_id) })}>Move to member</Button>
              <Button size="small" type="text" disabled={busy === f.id} onClick={() => modal.confirm({ title: 'Keep as an agency document?', content: `“${f.name}” stays open to everyone who can see agency documents.`, okText: 'Keep', onOk: () => decide(f, null) })}>Keep</Button>
            </Space>
          ),
        },
      ]} />
  );
}
