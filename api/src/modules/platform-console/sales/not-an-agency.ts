// SupportSync is never an agency of the console. Our own sales keeps its records in a workspace, and no page of the console that works on an agency takes that one:
// not its status, package, plans, support access, copies, imports or deletion. Whoever names it gets the answer that anybody gets for an agency that does not exist.
import type { FastifyRequest } from 'fastify';
import { across } from '../../../db/scope.js';
import { notFound } from '../../../lib/errors.js';
import { companyAgency } from './company.js';

/** Our own sales is worked on here, by the permissions for it. */
const OURS = /^\/api\/console\/(company|sales|demos|demo-hours)(\/|$)/;
let id: string | null = null;
const ours = async (): Promise<string | null> => (id ??= (await across('sign-in', () => companyAgency()))?.id ?? null);

/** The database reads an id with other hyphens, or in braces, as the same one. */
const bare = (text: string): string => text.toLowerCase().replace(/[-{}]/g, '');
const names = (value: unknown, what: string, depth = 0): boolean => (typeof value === 'string' ? bare(value).includes(what) : value !== null && typeof value === 'object' && !Buffer.isBuffer(value) && depth < 8 ? Object.entries(value).some(([k, v]) => bare(k) === what || names(v, what, depth + 1)) : false);
export async function refuseOwnSales(request: FastifyRequest): Promise<void> {
  const route = request.routeOptions.url ?? ''; if (!route.startsWith('/api/console/') || OURS.test(route)) return;
  const what = await ours(); if (what && names([request.params, request.query, request.body], bare(what))) throw notFound('Agency');
}
