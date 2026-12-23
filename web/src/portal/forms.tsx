// A form the care team asked for, filled on the member website: the same screen as a private link, signed in.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Skeleton } from 'antd';
import { useNavigate, useParams } from 'react-router';
import { ApiError } from '../lib/api';
import { API_URL } from '../config';
import type { FileValue } from '../modules/clinical/FormRenderer';
import type { Answers } from '../modules/clinical/forms-eval';
import { Filling, themeClass, type FillView, type Sent } from '../modules/clinical/forms/Filling';
import { Icon } from '../ui/Icon';
import { Nothing } from '../ui/Page';
import { papi, PortalError } from './api';
import { usePortal } from './context';

/** The filling screen tells a refusal from a lost connection by the kind of error. */
const asApi = <T,>(work: Promise<T>) => work.catch((e: unknown) => { if (e instanceof PortalError && e.status) throw new ApiError(e.status, e.code, e.message); throw e; });

export function FormFillPage() {
  const { id = '' } = useParams();
  const { t, lang } = usePortal();
  const navigate = useNavigate();
  const client = useQueryClient();
  const q = useQuery({ queryKey: ['portal', 'form', id], queryFn: () => papi<FillView>(`/api/portal/forms/${id}`), retry: false, staleTime: Infinity, gcTime: 0 });
  const save = (answers: Answers, submit: boolean, confirmed: string[]) => asApi(papi<Sent>(`/api/portal/forms/${id}`, { json: { answers, submit, confirmed } }));
  const upload = (field: string, file: File) => { const form = new FormData(); form.append('file', file, file.name); return asApi(papi<FileValue>(`/api/portal/forms/${id}/files/${field}`, { form })); };
  const assets = { pdf: (field: string) => `${API_URL}/api/portal/forms/${id}/pdf/${field}` };
  return (
    <div className={themeClass(q.data?.theme)}>
      <Button type="text" className="cl-no-print" icon={<Icon name="back" />} onClick={() => navigate('/my')}>{t.back}</Button>
      {q.isPending ? <Skeleton active />
        : !q.data ? <Nothing title={t.tryAgain} action={<Button onClick={() => void q.refetch()}>{t.tryAgain}</Button>}>{q.error instanceof PortalError ? q.error.message : ''}</Nothing>
          : <><h1 className="cl-fill-title">{q.data.title}</h1><Filling view={q.data} storageKey={id} lang={lang} save={save} upload={upload} assets={assets} onSent={() => void client.invalidateQueries({ queryKey: ['portal'] })} onSign={(url) => window.location.assign(url)} /></>}
    </div>
  );
}
