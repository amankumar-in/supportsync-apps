// Puts an outside service in the register as approved, so that a made-up real agency can reach a made-up connection in a test.
import { query } from '../src/db/client.js';

export const approveService = (service: string, provider: string) => query(
  `insert into pc_processor (id, service, provider, name, purpose, countries, baa_reference, baa_signed_on, no_training, keeps_nothing, terms, data, region, approved_at, approved_by_name, created_at, updated_at)
   values (gen_random_uuid(), $1, $2, 'ZZTEST ' || $2, 'ZZTEST', '{US}', 'ZZTEST', '2026-01-01', true, true, 'ZZTEST', '{contact}', 'ZZTEST', now(), 'ZZTEST', now(), now()) on conflict do nothing`, [service, provider.toLowerCase()]);
