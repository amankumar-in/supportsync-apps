// The fixed words of every AI place: refusals, what is said when the AI cannot answer, and the marks on AI text (TELE-180). They are written by people and stand here once; the
// model never writes them. The staff side of the product is in English. `es` is set only once a named person has reviewed the Spanish, and until then the English is shown.
interface Text { en: string; es?: { text: string; reviewed_by: string; reviewed_on: string } }
export const AI_TEXTS = {
  decision_is_a_persons: { en: 'That decision is for a person. I can list what is recorded and quote the rule. A clinician decides diagnosis and treatment, the health plan decides coverage and authorization, and your privacy officer or counsel answers legal questions.' },
  not_in_library: { en: 'I could not confirm an answer in the guidance library.' },
  closest_documents: { en: 'These documents are the closest:' },
  assistant_unreachable: { en: 'The assistant can’t be reached right now. You can do the task on the screen, look a rule up under Documents, Guidance, or try again in a minute.' },
  stopped: { en: 'Stopped.' },
  writing_unreachable: { en: 'The AI can’t be reached right now. Try again in a minute.' },
  away: { en: 'AI is unavailable right now. Go on without it. It comes back by itself.' },
  writing_failed: { en: 'The AI could not write this from the record. Write it yourself, or try again.' },
  restricted_open: { en: 'Restricted records are open on this screen, and they are never sent to the AI. Close them first, or write this yourself.' },
  restricted_conversation: { en: 'This is a restricted conversation. AI does not read it.' },
  own_words: { en: 'Only a person writes what the member said.' },
  card_download: { en: 'Select Download to get the file.' },
  card_choose_file: { en: 'Choose the file here.' },
  machine_written: { en: 'Respuesta escrita por máquina. Las fuentes están en inglés. (Machine-written. Sources are in English.)' },
} satisfies Record<string, Text>;
export type AiText = keyof typeof AI_TEXTS;
export const aiText = (key: AiText, lang: 'en' | 'es' = 'en'): string => { const t: Text = AI_TEXTS[key]; return lang === 'es' && t.es?.reviewed_by ? t.es.text : t.en; };
