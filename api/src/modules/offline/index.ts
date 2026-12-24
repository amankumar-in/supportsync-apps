// Working without a connection, on the server: devices and keys, the visit kept on a device, and the items it sends.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import './items.js';
import './pack.js';
import './kinds.js';
import '../crm/offline.js';
import { mustErase } from './devices.js';

export async function offlineRoutes(app: FastifyInstance): Promise<void> {
  /** Without a sign-in: whether the server can be reached at all. */
  app.get('/api/public/offline/reach', async () => ({ ok: true }));
  /** Without a sign-in: a device asks whether it must erase what it keeps. */
  app.post('/api/public/offline/check', async (request) => { const b = z.object({ device_id: z.uuid(), device_token: z.string().min(20).max(200) }).parse(request.body); return { erase: await mustErase(b.device_id, b.device_token) }; });
}
