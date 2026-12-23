// A limit per network address for pages that anybody may open.
import type { FastifyRequest } from 'fastify';
import { HttpError } from './errors.js';

const hits = new Map<string, number[]>();
export function limitTries(request: FastifyRequest, bucket: string, max: number, windowMs = 60_000): void {
  const key = `${bucket}:${request.ip}`; const at = Date.now(); const recent = (hits.get(key) ?? []).filter((t) => at - t < windowMs);
  if (recent.length >= max) throw new HttpError(429, 'too_many_requests', 'Too many tries. Please wait a minute and try again.');
  recent.push(at); hits.set(key, recent); if (hits.size > 20_000) for (const [k, v] of hits) if (!v.some((t) => at - t < windowMs)) hits.delete(k);
}
