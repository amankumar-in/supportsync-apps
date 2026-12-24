/** The words on the picture beside the sign-in form, kept here so that they are changed in one place. */
export const GREETING = { en: 'It’s good to see you again', es: 'Qué gusto verle de nuevo' } as const;

/** The language this browser chose on the member website, else the browser's own. */
export const signInLang = (): 'en' | 'es' => {
  const chosen = localStorage.getItem('ss-portal-lang');
  return chosen === 'es' || (!chosen && navigator.language.toLowerCase().startsWith('es')) ? 'es' : 'en';
};
