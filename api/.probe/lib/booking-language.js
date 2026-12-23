export function bookingLanguage(value) {
    if (typeof value !== 'string')
        return null;
    const v = value.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (v === 'en' || v.startsWith('en-') || v.startsWith('en_') || v === 'english' || v === 'ingles')
        return 'en';
    if (v === 'es' || v.startsWith('es-') || v.startsWith('es_') || v === 'spanish' || v === 'espanol')
        return 'es';
    return null;
}
/** The page's languages as codes, without repeats, English first. Unknown values are dropped. */
export function bookingLanguages(values) {
    const list = Array.isArray(values) ? values : typeof values === 'string' ? values.split(',') : [];
    const set = new Set(list.map(bookingLanguage).filter((l) => l !== null));
    return ['en', 'es'].filter((l) => set.has(l));
}
export const bookingWords = (translations, language) => (language === 'es' ? translations?.es ?? {} : {});
