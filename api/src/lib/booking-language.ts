/** Booking pages are offered in English and Spanish. Older pages and hand-edited records may hold the names ("English", "Español")
 *  or browser tags ("en-GB", "es-MX"); these turn any of them into the two codes the public page understands. */
export type BookingLanguage = 'en' | 'es';

export function bookingLanguage(value: unknown): BookingLanguage | null {
  if (typeof value !== 'string') return null;
  const v = value.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (v === 'en' || v.startsWith('en-') || v.startsWith('en_') || v === 'english' || v === 'ingles') return 'en';
  if (v === 'es' || v.startsWith('es-') || v.startsWith('es_') || v === 'spanish' || v === 'espanol') return 'es';
  return null;
}

/** The page's languages as codes, without repeats, English first. Unknown values are dropped. */
export function bookingLanguages(values: unknown): BookingLanguage[] {
  const list = Array.isArray(values) ? values : typeof values === 'string' ? values.split(',') : [];
  const set = new Set(list.map(bookingLanguage).filter((l): l is BookingLanguage => l !== null));
  return (['en', 'es'] as const).filter((l) => set.has(l));
}

/** What staff wrote in Spanish on a booking page. Anything left empty is shown in English. */
export interface BookingWords { title?: string; description?: string; privacy_note?: string; confirmation_message?: string; contact_message?: string; follow_up_message?: string; no_show_message?: string; questions?: Record<string, string>; options?: Record<string, Record<string, string>>; types?: Record<string, string>; type_descriptions?: Record<string, string> }
export const bookingWords = (translations: unknown, language: BookingLanguage | null): BookingWords => (language === 'es' ? (translations as { es?: BookingWords } | null)?.es ?? {} : {});
