// One address for every plan form: completed on the screen, or worked by hand.
import { useQuery } from '@tanstack/react-query';
import { Alert, Skeleton } from 'antd';
import { useParams } from 'react-router';
import { api } from '../../lib/api';
import type { RecordRow } from '../../lib/types';
import { Page } from '../../ui/Page';
import { errorText } from '../documents/api';
import { HandFormPage } from './HandFormPage';
import { PlanFormPage } from './PlanFormPage';

export function FormPage() {
  const { id = '' } = useParams(); const q = useQuery({ queryKey: ['plan-form-set', id], queryFn: async () => String((await api<RecordRow>(`/api/o/plan_form/${id}`)).form_set ?? ''), staleTime: Infinity });
  if (q.isLoading) return <Page><Skeleton active paragraph={{ rows: 10 }} /></Page>; if (q.error) return <Page><Alert type="error" showIcon title="Plan form could not be opened" description={errorText(q.error)} /></Page>;
  return q.data === 'by_hand' ? <HandFormPage key={id} id={id} /> : <PlanFormPage key={id} />;
}
