// One side panel for the audit trail or the files of the record whose page is open. The same parts as on the general record page, asked with the
// same requests, so rights and the entries of the audit trail are the same.
import { Drawer, Skeleton } from 'antd';
import { useEffect, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router';
import { useMeta } from '../lib/meta';
import { useRecord } from '../lib/records';
import { RecordFiles } from '../modules/documents/files/RecordFiles';
import { RecordHistory } from './RecordPage';
import { onRecordPanel, recordPanel, showRecordPanel } from './record-panels';
import { Stopped } from './Stopped';

export function RecordPanels() {
  const shown = useSyncExternalStore(onRecordPanel, recordPanel); const { pathname } = useLocation();
  useEffect(() => () => showRecordPanel(null), [pathname]);
  if (!shown) return null;
  return <Drawer open onClose={() => showRecordPanel(null)} title={shown.what === 'history' ? 'Audit trail' : 'Files'} size={820} destroyOnHidden><Panel {...shown} /></Drawer>;
}

function Panel({ what, object, id }: { what: 'history' | 'files'; object: string; id: string }) {
  const { object: defOf } = useMeta(); const record = useRecord(object, id); const def = defOf(object);
  if (record.error) return <Stopped error={record.error} onRetry={() => void record.refetch()} />;
  if (!record.data) return <Skeleton active />;
  return what === 'history' ? <RecordHistory object={object} id={id} /> : <RecordFiles object={object} id={id} label={String(record.data._name ?? def?.label ?? '')} />;
}
