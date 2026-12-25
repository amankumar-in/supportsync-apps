// The learning site lives on the public website. That website may call the learning routes with the sign-in, and nothing else of the server.
import { env } from '../env.js';

const site = env.PUBLIC_SITE_URL ? new URL(env.PUBLIC_SITE_URL) : null;
/** The public website with and without "www". */
export const SITE_ORIGINS: string[] = !site ? [] : [site.origin, `${site.protocol}//${site.host.startsWith('www.') ? site.host.slice(4) : `www.${site.host}`}`];
export const isLearningRequest = (url: string, origin: string): boolean => url.startsWith('/api/learning/') && SITE_ORIGINS.includes(origin);
