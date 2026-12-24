// First line of a script that a person runs by hand: it works over all agencies, unless it names one with inAgency.
import { setDefaultWay } from './scope.js';

setDefaultWay('script');

// The keys that open and seal its records (keyring.ts). Before the first start there are none yet.
const { loadKeys, NoKey } = await import('./keyring.js'); const { queryAs } = await import('./client.js');
const ask = <T>(text: string, params: unknown[] = []) => queryAs<T>('keys', text, params);
try { const [t] = await ask<{ there: boolean }>(`select to_regclass('public.data_key') is not null as there`); if (t!.there) await loadKeys(ask); } catch (error) { if (error instanceof NoKey) { console.error(error.message); process.exit(1); } }
