// A task about a requirement opens the home or placement it belongs to.
import { useQuery } from '@tanstack/react-query';
import { Button, Result, Skeleton } from 'antd';
import { Link, Navigate, useParams } from 'react-router';
import { api } from '../../lib/api';

export function RequirementLink() {
  const { id } = useParams(); const q = useQuery({ queryKey: ['foster', 'requirement', id], queryFn: () => api<{ path: string }>(`/api/foster/requirements/${id}`) });
  if (q.data) return <Navigate to={`${q.data.path}?tab=requirements`} replace />;
  if (q.isLoading) return <div className="ss-page"><Skeleton active /></div>;
  return <Result status="404" title="Requirement not found" extra={<Link to="/foster-care"><Button type="primary">Back to foster care</Button></Link>} />;
}
