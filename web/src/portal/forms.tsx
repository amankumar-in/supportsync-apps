// A form the care team asked for, filled on the member website: the same screen as a private link, signed in.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Skeleton } from 'antd';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { ApiError } from '../lib/api';
import { API_URL } from '../config';
import type { FileValue, FoundAddress } from '../modules/clinical/FormRenderer';
import { LanguageChoice } from '../modules/clinical/LanguageChoice';
import type { Answers, Lang } from '../modules/clinical/forms-eval';
import { Filling, themeClass, type FillView, type Sent } from '../modules/clinical/forms/Filling';
import { Icon } from '../ui/Icon';
import { Nothing } from '../ui/Page';
import { papi, PortalError } from './api';
import { usePortal } from './context';
import { memberTitle } from '../modules/clinical/forms/member-title';

/** The filling screen tells a refusal from a lost connection by the kind of error. */
const WORDS = {
  en: { place: (at: number, of: number) => `Form ${at} of ${of}`, done: (n: number) => `${n} sent`, next: 'Next form' },
  es: { place: (at: number, of: number) => `Formulario ${at} de ${of}`, done: (n: number) => (n === 1 ? '1 enviado' : `${n} enviados`), next: 'Siguiente formulario' },
};
/** Where this form stands among those sent together. */
interface Packet { at: number; of: number; done: number; next: string | null }

const asApi = <T,>(work: Promise<T>) => work.catch((e: unknown) => { if (e instanceof PortalError && e.status) throw new ApiError(e.status, e.code, e.message); throw e; });

export function FormFillPage() {
  const { id = '' } = useParams();
  const { t, lang } = usePortal();
  const navigate = useNavigate();
  const client = useQueryClient();
  const q = useQuery({ queryKey: ['portal', 'form', id], queryFn: () => papi<FillView & { packet?: Packet | null }>(`/api/portal/forms/${id}`), retry: false, staleTime: Infinity, gcTime: 0 });
  const save = (answers: Answers, submit: boolean, confirmed: string[]) => asApi(papi<Sent>(`/api/portal/forms/${id}`, { json: { answers, submit, confirmed } }));
  const upload = (field: string, file: File) => { const form = new FormData(); form.append('file', file, file.name); return asApi(papi<FileValue>(`/api/portal/forms/${id}/files/${field}`, { form })); };
  const assets = { pdf: (field: string) => `${API_URL}/api/portal/forms/${id}/pdf/${field}`, captions: (field: string) => `${API_URL}/api/portal/forms/${id}/pdf/${field}?part=captions` };
  const words = WORDS[lang];
  // A form in another language opens in it; the pages around it stay in the member's language of the website.
  const [chosen, setChosen] = useState<Lang | null>(null); const offered = q.data?.definition.languages ?? []; const more = offered.some((l) => l !== 'en' && l !== 'es');
  const speaks: Lang = chosen ?? (q.data && !['en', 'es'].includes(q.data.language) ? q.data.language : lang);
  const packet = q.data?.packet;
  return (
    <div className={themeClass(q.data?.theme)}>
      <Button type="text" className="cl-no-print" icon={<Icon name="back" />} onClick={() => navigate('/my')}>{t.back}</Button>
      {q.isPending ? <Skeleton active />
        : !q.data ? <Nothing title={t.tryAgain} action={<Button onClick={() => void q.refetch()}>{t.tryAgain}</Button>}>{q.error instanceof PortalError ? q.error.message : ''}</Nothing>
          : <><h1 className="cl-fill-title">{memberTitle(q.data.title)}</h1>
            {more && <LanguageChoice langs={offered} value={speaks} onChange={setChosen} label={lang === 'es' ? 'Idioma' : 'Language'} />}
            {packet && <p className="pt-quiet">{words.place(packet.at, packet.of)}{packet.done > 0 && ` · ${words.done(packet.done)}`}</p>}
            <Filling key={id} view={q.data} storageKey={id} lang={speaks} save={save} upload={upload} findAddress={(typed) => papi<{ found: FoundAddress[] }>(`/api/portal/forms/addresses?q=${encodeURIComponent(typed)}`).then((r) => r.found)} assets={assets} onSent={() => void client.invalidateQueries({ queryKey: ['portal'] })} onSign={(url) => void navigate(url, { state: { lang, back: '/my' } })}
              after={(sent) => packet?.next && <Button size="large" type={sent.sign ? 'default' : 'primary'} onClick={() => { void navigate(`/my/forms/${packet.next}`); window.scrollTo({ top: 0 }); }}>{words.next}</Button>} /></>}
    </div>
  );
}
