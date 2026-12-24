// A time that somebody booked with SupportSync itself, on the demo page of our sales workspace. What the booker reads names it a demo (or a call, when
// it is by phone) and says with whom. Every other appointment stays "your appointment": there, the kind of visit can tell what care it is.
import { query } from '../../db/client.js';
import { platformInfo } from '../platform-console/tenant-info.js';

export interface Demo { call: boolean; host: string | null }

export async function demoOf(agency: { id: string; settings?: Record<string, unknown> | null }, pageSlug: string | null | undefined, row: { staff_id?: string | null; location_type?: string | null }): Promise<Demo | null> {
  if (!pageSlug || !platformInfo({ settings: agency.settings ?? {} }).company) return null;
  const { DEMO_PAGE_SLUG } = await import('../platform-console/sales/company.js');
  if (pageSlug !== DEMO_PAGE_SLUG) return null;
  const [host] = row.staff_id ? await query<{ name: string }>(`select name from "user" where id = $1`, [row.staff_id]) : [];
  return { call: row.location_type === 'phone', host: host?.name ?? null };
}

/** "your demo", "your call"; "su demostración", "su llamada". */
export const yours = (demo: Demo, es: boolean): string => (es ? (demo.call ? 'su llamada' : 'su demostración') : demo.call ? 'your call' : 'your demo');
export const withHost = (demo: Demo, es: boolean): string => (demo.host ? `${es ? ' con ' : ' with '}${demo.host}` : '');
export const calendarTitle = (demo: Demo, es: boolean): string => (es ? (demo.call ? 'Llamada de SupportSync' : 'Demostración de SupportSync') : demo.call ? 'SupportSync call' : 'SupportSync demo');
export const capital = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);
