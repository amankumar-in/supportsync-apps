// Admin, API: the keys of other systems, the webhooks that tell them what happened, how much they call, and the reference their developers work from.
// Precedent: Stripe's Developers area (API keys, Webhooks, Logs, reference with live requests); GitHub's token approval for the privacy officer. PLAT-234, 235, 237, 239, 241, 243, 244.
import { useQuery } from '@tanstack/react-query';
import { Button } from 'antd';
import { useState } from 'react';
import { PartTabs } from '../../platform/Views';
import { useSearchParams } from 'react-router';
import { Icon } from '../../ui/Icon';
import { Count, Head, Nothing, Page } from '../../ui/Page';
import { act } from '../cards/data';
import { errorText } from '../visits/Ask';
import '../../styles/developer.css';
import { KeyForm, Keys } from './Keys';
import { Reference } from './Reference';
import { Usage } from './Usage';
import { Versions } from './Versions';
import { WebhookForm, WebhookList } from './Webhooks';
import type { Api, Webhooks } from './data';
import { SecretOnce, type Shown } from './parts';

export function ApiPage() {
  const [params, setParams] = useSearchParams(); const [making, setMaking] = useState<'key' | 'webhook' | null>(null); const [secret, setSecret] = useState<Shown | null>(null);
  const q = useQuery({ queryKey: ['api'], queryFn: () => act<Api>('show_api', {}) }); const d = q.data; const manage = d?.can_manage === true;
  const w = useQuery({ queryKey: ['api-webhooks'], enabled: manage, queryFn: () => act<Webhooks>('show_webhooks', {}) });
  const set = (next: Record<string, string | null>) => setParams((p) => { for (const [k, v] of Object.entries(next)) if (v) p.set(k, v); else p.delete(k); return p; }, { replace: true });
  if (q.error) return <Page cards parts><Head title="API" /><Nothing title="This page could not be loaded" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{errorText(q.error)}</Nothing></Page>;
  const tabs = ['keys', ...(manage ? ['webhooks'] : []), 'usage', 'reference', 'versions']; const tab = tabs.includes(params.get('tab') ?? '') ? params.get('tab')! : 'keys';
  const action = !manage ? null : tab === 'keys' ? <Button type="primary" icon={<Icon name="plus" />} onClick={() => setMaking('key')}>Create key</Button> : tab === 'webhooks' ? <Button type="primary" icon={<Icon name="plus" />} onClick={() => setMaking('webhook')}>Add webhook</Button> : null; const live = d?.keys.filter((k) => ['waiting', 'active'].includes(k.state)).length ?? 0;
  return (
    <Page cards parts>
      <Head title="API" actions={action} />
      <PartTabs activeKey={tab} onChange={(t) => set({ tab: t === 'keys' ? null : t, key: null, webhook: null, part: null })} items={[{ key: 'keys', label: <>Keys{d && <Count n={live} />}</> }, ...(manage ? [{ key: 'webhooks', label: <>Webhooks{w.data && <Count n={w.data.webhooks.length} />}</> }] : []), { key: 'usage', label: 'Usage' }, { key: 'reference', label: 'Reference' }, { key: 'versions', label: 'Versions' }]} />
      {tab === 'keys' && <Keys api={d} loading={q.isLoading} onAdd={manage ? () => setMaking('key') : undefined} open={params.get('key')} onOpen={(id) => set({ key: id })} onSecret={setSecret} />}
      {tab === 'webhooks' && <WebhookList data={w.data} types={d?.record_types ?? []} loading={w.isLoading} onAdd={() => setMaking('webhook')} error={w.error} retry={() => void w.refetch()} open={params.get('webhook')} onOpen={(id) => set({ webhook: id })} onSecret={setSecret} />}
      {tab === 'usage' && d && <Usage keys={d.keys} />}
      {tab === 'reference' && d && <Reference api={d} part={params.get('part')} onPart={(part) => set({ part })} />}
      {tab === 'versions' && d && <Versions api={d} />}
      {making === 'key' && d && <KeyForm api={d} of={null} onClose={() => setMaking(null)} onSecret={(s) => { setMaking(null); setSecret(s); }} />}
      {making === 'webhook' && w.data && d && <WebhookForm data={w.data} types={d.record_types} of={null} onClose={() => setMaking(null)} onSecret={(s) => { setMaking(null); setSecret(s); }} />}
      <SecretOnce of={secret} onClose={() => setSecret(null)} />
    </Page>
  );
}
