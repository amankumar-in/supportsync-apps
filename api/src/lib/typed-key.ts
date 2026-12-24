// The key to what somebody was typing when their session ended (web/src/lib/typed.ts). The browser keeps those words sealed, and only the same person, signed in
// again, gets the key: never stored, and worked out from the server's secret, so a browser that is left behind holds nothing readable.
import { createHmac } from 'node:crypto';
import { env } from '../env.js';

export const typedKey = (userId: string): string => createHmac('sha256', env.BETTER_AUTH_SECRET).update(`typed:${userId}`).digest('base64');
