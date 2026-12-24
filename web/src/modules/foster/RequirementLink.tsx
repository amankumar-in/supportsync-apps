// A task about a requirement opens the home or placement it belongs to.
import { Stopped } from '../../platform/Stopped';
import { useQuery } from '@tanstack/react-query';
import { Skeleton } from 'antd';
import { Navigate, useParams } from 'react-router';
import { api } from '../../lib/api';

export function RequirementLink() {
  const { id } = useParams(); const q = useQuery({ queryKey: ['foster', 'requirement', id], queryFn: () => api<{ path: string }>(`/api/foster/requirements/${id}`) });
  if (q.data) return <Navigate to={`${q.data.path}?tab=requirements`} replace />;
  if (q.isLoading) return <div className="ss-page"><Skeleton active /></div>;
  return <Stopped kind="missing" title="Requirement not found" to={{ path: '/foster-care', label: 'Foster care' }} />;
}
