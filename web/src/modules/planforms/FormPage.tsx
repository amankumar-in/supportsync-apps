// One address for every plan form: completed on the screen, or worked by hand.
import { useQuery } from '@tanstack/react-query';
import { Button, Skeleton } from 'antd';
import { useParams } from 'react-router';
import { api } from '../../lib/api';
import type { RecordRow } from '../../lib/types';
import { Nothing, Page, Panel } from '../../ui/Page';
import { errorText } from '../documents/api';
import { HandFormPage } from './HandFormPage';
import { PlanFormPage } from './PlanFormPage';

export function FormPage() {
  const { id = '' } = useParams(); const q = useQuery({ queryKey: ['plan-form-set', id], queryFn: async () => String((await api<RecordRow>(`/api/o/plan_form/${id}`)).form_set ?? ''), staleTime: Infinity });
  if (q.isLoading) return <Page cards><Panel><Skeleton active paragraph={{ rows: 10 }} /></Panel></Page>; if (q.error) return <Page cards><Panel><Nothing title="The form did not load" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{errorText(q.error)}</Nothing></Panel></Page>;
  return q.data === 'by_hand' ? <HandFormPage key={id} id={id} /> : <PlanFormPage key={id} />;
}
