// The files of one record (a member, a referral, a case): the same browser as the Documents workspace, scoped to it.
// On a member it also shows the documents the agency requires and which are missing or expiring.
import { CheckCircleFilled, ExclamationCircleFilled } from '@ant-design/icons';
import { Tag, Typography } from 'antd';
import type { ReactNode } from 'react';
import { useMeta } from '../../../lib/meta';
import { formatDate } from '../../../lib/format';
import '../../../styles/documents.css';
import '../../../styles/documents-files.css';
import { Browser } from './Browser';
import { useChecklist } from './data';
import { UploadProvider } from './uploads';

export function RecordFiles({ object, id, label, category, emptyText }: { object: string; id: string; label: string; category?: string; emptyText?: ReactNode }) {
  const { can } = useMeta();
  const record = { object, id, label };
  const checklist = useChecklist(record);
  if (!can('document.view')) return <Typography.Text type="secondary">Your role can't view documents.</Typography.Text>;
  return (
    <UploadProvider>
      {object === 'member' && (checklist.data?.length ?? 0) > 0 && (
        <ul className="dx-checklist" aria-label="Required documents">
          {checklist.data!.map((item) => (
            <li key={item.id} className={`is-${item.state}`}>
              {item.state === 'present' ? <CheckCircleFilled className="dx-ok" /> : <ExclamationCircleFilled className={item.state === 'expiring' ? 'dx-warn' : 'dx-bad'} />}
              <span><strong>{item.label}</strong>{item.help ? <Typography.Text type="secondary"> {item.help}</Typography.Text> : null}</span>
              <Tag color={item.state === 'present' ? 'green' : item.state === 'expiring' ? 'gold' : 'red'} variant="filled">{item.state === 'present' ? 'On file' : item.state === 'expiring' ? `Expires ${formatDate(item.document?.expires_on)}` : item.state === 'expired' ? `Expired ${formatDate(item.document?.expires_on)}` : 'Missing'}</Tag>
            </li>
          ))}
        </ul>
      )}
      <Browser scope={{ view: 'all', record }} target={{ record, category, label }} compact emptyText={emptyText} />
    </UploadProvider>
  );
}
