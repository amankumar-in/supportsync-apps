// The files of one record (a member, a referral, a case): the same browser as the Documents workspace, scoped to it, with
// the folders of its chart (a view by category, not copies). On a member it also shows the documents the agency requires.
import { useQuery } from '@tanstack/react-query';
import { Button } from 'antd';
import { useState, type ReactNode } from 'react';
import { useAsked } from '../../../lib/asked';
import { useMeta } from '../../../lib/meta';
import { PlaceActions, useInPlace } from '../../../platform/Places';
import { api } from '../../../lib/api';
import { agencyToday, formatDate } from '../../../lib/format';
import { Fold, Nothing, Status } from '../../../ui/Page';
import { Icon } from '../../../ui/Icon';
import '../../../styles/documents.css';
import '../../../styles/documents-files.css';
import { act } from '../api';
import { AskMember } from './AskMember';
import { Browser } from './Browser';
import { documentsKey, useChecklist } from './data';
import { FilesCard, UploadPanel } from './MemberFiles';
import { RemovedFiles } from './Misfiled';
import { UploadProvider } from './uploads';

const CHARTED = ['member', 'organization', 'staff_profile', 'claim'];
interface Chart { folders: Array<{ name: string; categories: string[]; count: number }> }

export function RecordFiles({ object, id, label, category, emptyText, about, drawn, full }: { object: string; id: string; label: string; category?: string; emptyText?: ReactNode; about?: string; /** The member's Documents page holds this itself and draws the files as its card. */ drawn?: boolean; /** The whole browser with folders and filters, opened from that page. */ full?: boolean }) {
  const { can } = useMeta();
  const record = { object, id, label };
  const checklist = useChecklist(record);
  const chart = useQuery({ queryKey: [...documentsKey, 'chart', object, id], queryFn: () => act<Chart>('list_record_folders', { object, record_id: id }), enabled: CHARTED.includes(object) && can('document.view') });
  // What was asked of the member stands here until the file is checked: what, until when, and whether it came.
  const asked = useQuery({ queryKey: ['member-app', id, 'asked'], queryFn: () => api<{ todos: Array<{ id: string; kind: string; title: string; due_on: string | null; status: string }> }>(`/api/members/${id}/portal`), enabled: object === 'member' && can('document.view') && can('member.view'), retry: false });
  const requests = (asked.data?.todos ?? []).filter((t) => t.kind === 'upload' && ['open', 'returned', 'call_requested', 'reported'].includes(t.status));
  const [asking, setAsking] = useState<string | null>(null);
  // On the member's place of papers the page has the Upload button, and what is missing stands on top of it with the consents (clinical/consents/MemberConsentsTab.tsx).
  const inPlace = useInPlace() && object === 'member'; const placed = inPlace && !full; const [adding, stopAdding, startAdding] = useAsked('file'); const covered = inPlace && can('consent.view');
  const [folder, setFolder] = useState<string | null>(null);
  if (!can('document.view')) return <Nothing title="Your role can’t open documents" />;
  const mayAsk = object === 'member' && can('document.create');
  const open = chart.data?.folders.find((f) => f.name === folder);
  const wanted = checklist.data?.filter((c) => c.state !== 'present') ?? [];
  // The member's Documents page is one page: its consents part holds the files too (clinical/consents/MemberConsentsTab.tsx), so this part steps aside there.
  if (placed && can('consent.view') && !drawn) return <span className="dm-elsewhere" hidden />;
  if (placed) return (
    <UploadProvider>
      {!can('consent.view') && mayAsk && <PlaceActions><Button icon={<Icon name="upload" />} onClick={startAdding}>Upload</Button></PlaceActions>}
      <Browser scope={{ view: 'all', record }} target={{ record, label }} compact drawn={(files) => <FilesCard files={files} />}
        adding={{ open: adding, onClose: stopAdding, about: label.split(', ').reverse().join(' '), ask: mayAsk ? () => setAsking('') : undefined }} addPanel={(p) => <UploadPanel memberId={id} others={p.others} onClose={p.onClose} />} />
      <RemovedFiles object={object} id={id} />
      {asking !== null && <AskMember member={id} wanted={asking || undefined} onClose={() => setAsking(null)} />}
    </UploadProvider>
  );
  return (
    <UploadProvider>
      {object === 'member' && !covered && (checklist.data?.length ?? 0) > 0 && (
        <Fold title="Required documents" open={wanted.length > 0} summary={wanted.length ? `${wanted.length} missing or expiring` : 'All on file'}>
          <ul className="dx-checklist">
            {checklist.data!.map((item) => (
              <li key={item.id}>
                <Icon name={item.state === 'present' ? 'ok' : 'warning'} className={item.state === 'present' ? 'dx-ok' : item.state === 'expiring' ? 'dx-warn' : 'dx-bad'} />
                <span><b>{item.label}</b>{item.help ? <small> {item.help}</small> : null}</span>
                {mayAsk && item.state !== 'present' && <Button size="small" onClick={() => setAsking(item.label)}>Request</Button>}
                <Status tone={item.state === 'present' ? 'good' : item.state === 'expiring' ? 'warn' : 'bad'}>{item.state === 'present' ? 'On file' : item.state === 'expiring' ? `Expires ${formatDate(item.document?.expires_on)}` : item.state === 'expired' ? `Expired ${formatDate(item.document?.expires_on)}` : 'Missing'}</Status>
              </li>
            ))}
          </ul>
        </Fold>
      )}
      {!covered && requests.length > 0 && (
        <Fold title="Requested from the member" open summary={`${requests.length} open`}>
          <ul className="dx-checklist">
            {requests.map((r) => (
              <li key={r.id}>
                <Icon name={r.status === 'reported' ? 'ok' : 'clock'} className={r.status === 'reported' ? 'dx-ok' : 'dx-warn'} />
                <span><b>{r.title}</b>{r.due_on ? <small> Due {formatDate(r.due_on)}</small> : null}</span>
                <Status tone={r.status === 'reported' ? 'good' : r.due_on && r.due_on < agencyToday() ? 'bad' : 'warn'}>{r.status === 'reported' ? 'Sent, not checked yet' : r.status === 'call_requested' ? 'Asked for a call' : r.status === 'returned' ? 'Returned to the member' : r.due_on && r.due_on < agencyToday() ? 'Late' : 'Waiting for the member'}</Status>
              </li>
            ))}
          </ul>
        </Fold>
      )}
      {(chart.data?.folders.length ?? 0) > 1 && (
        <div className="dx-folders" role="group" aria-label="Folders">
          <button type="button" aria-pressed={!open} onClick={() => setFolder(null)}>All</button>
          {chart.data!.folders.map((f) => <button key={f.name} type="button" aria-pressed={folder === f.name} onClick={() => setFolder(f.name)}><Icon name="documents" />{f.name} <small>{f.count}</small></button>)}
        </div>
      )}
      <Browser key={folder ?? 'all'} scope={{ view: 'all', record }} target={{ record, category: open?.categories[0] || category, label: open?.name ?? label }} categories={open?.categories.filter(Boolean)} compact about={about} emptyText={emptyText} toolbarExtra={mayAsk ? <Button onClick={() => setAsking('')}>Request a document</Button> : undefined} />
      <RemovedFiles object={object} id={id} />
      {asking !== null && <AskMember member={id} wanted={asking || undefined} onClose={() => setAsking(null)} />}
    </UploadProvider>
  );
}
