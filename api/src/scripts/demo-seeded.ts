// The demonstration scripts run at every start of the server (render.yaml). Once they have all run, each one ends at once:
// their table checks beside a starting server ran the database out of memory (2026-12-25).
import { query } from '../db/client.js';

const there = async () => (await query<{ there: boolean }>(`select to_regclass('public.agency') is not null as there`))[0]!.there;
export const agencyMade = async (slug: string): Promise<boolean> => (await there()) && (await query(`select 1 from agency where slug = $1`, [slug])).length > 0;
export const demoSeeded = async (slug: string): Promise<boolean> => (await there()) && (await query(`select 1 from agency where slug = $1 and settings ? 'demoSeeded'`, [slug])).length > 0;
export const markDemoSeeded = async (agencyId: string): Promise<void> => { await query(`update agency set settings = coalesce(settings, '{}'::jsonb) || '{"demoSeeded": true}'::jsonb where id = $1`, [agencyId]); };
