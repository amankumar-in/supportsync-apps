// The words about a member's rights (records requests, grievances and appeals). At a real agency their Spanish is shown only when a named person read and approved it, on its own and apart from the rest of the website.
import { STRINGS, type Lang, type Strings } from './strings';

/** The words to show: Spanish when it is approved or the records are made up, else English. */
export function rightsWords(lang: Lang, approved: boolean | undefined): { t: Strings; lang: Lang; inEnglish: boolean } {
  return lang === 'en' || approved ? { t: STRINGS[lang], lang, inEnglish: false } : { t: STRINGS.en, lang: 'en', inEnglish: true };
}
