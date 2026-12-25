// `/shared/…` carries two things that are both out in the world: the link to a shared document (32 random characters) and, until it moved to
// `/shared-record/…`, the address a member gives a doctor (the agency's short name). This tells them apart, so that both keep working.
import { useQuery } from '@tanstack/react-query';
import { lazy } from 'react';
import { useParams } from 'react-router';
import { Skeleton } from 'antd';
import { API_URL } from '../config';

const SharedFilePage = lazy(() => import('../modules/documents/public/SharedFilePage').then((m) => ({ default: m.SharedFilePage })));
const SharedRecordPage = lazy(() => import('./SharedRecordPage').then((m) => ({ default: m.SharedRecordPage })));

/** What an agency's short name may look like (platform-console/tenants/provision.ts). */
const SHORT_NAME = /^[a-z0-9][a-z0-9-]{2,58}[a-z0-9]$/;

export function SharedAddress() {
  const { token = '' } = useParams();
  // A document's token holds capitals or an underscore nearly always, so the server is seldom asked.
  const agency = useQuery({ queryKey: ['shared-address', token], enabled: SHORT_NAME.test(token), retry: false, queryFn: async () => (await fetch(`${API_URL}/api/public/shared-record/${encodeURIComponent(token)}`)).ok });
  if (agency.isLoading) return <main className="ss-full"><Skeleton active /></main>;
  return agency.data ? <SharedRecordPage /> : <SharedFilePage />;
}
