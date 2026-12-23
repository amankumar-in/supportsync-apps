// What of the AI in the screens an agency uses: the buttons, and each kind of draft prepared ahead (Admin › Assistant).
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
export const DRAFT_KINDS = {
    care_plan: 'Care plan updates', visit: 'Visit summaries', reply: 'Replies to messages', renewal: 'Renewal forms', stay: 'Hospital follow-up', denial: 'Denied claims', closing: 'Closing summaries', report: 'Required reports',
};
const KEYS = Object.keys(DRAFT_KINDS);
export function aiSettings(agency) { const s = (agency.settings.ai ?? {}); return { buttons: s.buttons !== false, drafts: Object.fromEntries(KEYS.map((k) => [k, s.drafts?.[k] !== false])) }; }
defineAction({ name: 'get_ai_settings', title: 'Get AI settings', effect: 'read', permission: [], description: 'Whether “Write with AI” and each kind of prepared draft are on.', input: z.object({}), run: async (ctx) => ({ ...aiSettings(ctx.agency), kinds: KEYS.map((key) => ({ key, label: DRAFT_KINDS[key] })) }) });
defineAction({
    name: 'save_ai_settings', title: 'Save AI settings', effect: 'final', permission: ['setup.agency'], description: 'Turns “Write with AI” and each kind of prepared draft on or off for the agency.',
    input: z.object({ buttons: z.boolean().describe('“Write with AI” in forms.'), drafts: z.array(z.enum(KEYS)).describe('Kinds of drafts to prepare.') }),
    run: async (ctx, i) => {
        const before = aiSettings(ctx.agency);
        const after = { buttons: i.buttons, drafts: Object.fromEntries(KEYS.map((k) => [k, i.drafts.includes(k)])) };
        await query(`update agency set settings = settings || $2::jsonb, updated_at = $3 where id = $1`, [ctx.agency.id, JSON.stringify({ ai: after }), now()]);
        await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: 'Changed the AI settings', changes: { ai: { from: before, to: after } }, ip: ctx.ip, userAgent: ctx.userAgent });
        return after;
    },
});
