// The page "Protected rules": what no setting can turn off, with its source, and the refusals of the last 90 days.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { forbidden } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { GUARDRAILS, SOURCES, type Guardrail } from '../../platform/guardrails.js';

const may = (ctx: Ctx) => { if (!['setup.agency', 'setup.customize', 'setup.users', 'setup.roles', 'compliance.manage'].some((p) => ctx.can(p))) throw forbidden('Only administrators can open Admin.'); };
defineAction({
  name: 'list_protected_rules', title: 'View protected rules', effect: 'read', permission: [], description: 'The rules that no agency, role, setting or package can turn off, each with what it protects, whether it comes from a law, a health plan, an outside standard or the product’s safety design, and how often a change was refused because of it in the last 90 days.', input: z.object({}),
  run: async (ctx) => {
    may(ctx); const from = new Date(now().getTime() - 90 * 86_400_000);
    const refused = new Map((await query<{ k: string; n: number; last: Date }>(`select record_id as k, count(*)::int as n, max(at) as last from audit_log where agency_id = $1 and action = 'refused' and object = 'protected_rule' and at >= $2 group by 1`, [ctx.agency.id, from])).map((r) => [r.k, r]));
    return { rules: (Object.entries(GUARDRAILS) as Array<[string, Guardrail]>).map(([key, g]) => ({ key, name: g.name, about: g.about, source: g.source, source_label: SOURCES[g.source], cite: g.cite, refused: refused.get(key)?.n ?? 0, last_refused: refused.get(key)?.last ?? null })) };
  },
});
