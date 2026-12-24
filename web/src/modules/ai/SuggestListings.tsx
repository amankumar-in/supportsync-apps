// "Suggest organizations" beside the organization of a new referral: listings of the directory with the reason and the words they rest on. The person chooses one.
import { App, Button, Popover } from 'antd';
import { useState } from 'react';
import { act } from '../cards/data';
import { Spark } from '../assistant/Panel';
import { useAiButtons } from './WriteWithAi';

export interface Suggested { resource_id: string; name: string; organization_id: string | null; organization: string | null; miles: number | null; accepting: string; to_verify: boolean; why: string; quote: string }
export function SuggestListings({ memberId, service, words, onPick }: { memberId: string; service: string; words: () => string; onPick: (l: Suggested) => void }) {
  const on = useAiButtons(); const { message } = App.useApp(); const [busy, setBusy] = useState(false); const [rows, setRows] = useState<Suggested[] | null>(null); if (!on) return null;
  const run = async () => { setBusy(true); try { const r = await act<{ listings: Suggested[]; found: number }>('suggest_listings', { member_id: memberId, service, words: words() || null }); if (r.listings.length) setRows(r.listings); else void message.info(r.found ? 'No listing in the directory fits this referral.' : 'No listings in the directory for this service.'); } catch (e) { void message.error(e instanceof Error ? e.message : 'The AI could not suggest organizations.'); } finally { setBusy(false); } };
  return (
    <Popover open={rows !== null} onOpenChange={(o) => { if (!o) setRows(null); }} trigger="click" placement="bottomRight" classNames={{ root: 'ai-steps' }} title="Suggested organizations"
      content={rows && <ul>{rows.map((l) => <li key={l.resource_id}><div><p><b>{l.name}</b>{l.miles !== null && ` · ${l.miles} mi`}</p><p>{l.why}</p><span className="ai-note">From the listing: “{l.quote}”{l.to_verify && ' · Needs re-verification'}</span></div><Button size="small" onClick={() => { onPick(l); setRows(null); }}>Choose</Button></li>)}</ul>}>
      <Button size="small" icon={<Spark />} loading={busy} onClick={(e) => { e.stopPropagation(); void run(); }}>Suggest organizations</Button>
    </Popover>
  );
}
