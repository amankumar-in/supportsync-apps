// The terms that read the same everywhere (NFR-190). A translator gets this list with the texts, the console shows it beside them, and a test holds every text to it.
// "Never translated" is a name or a word a phone network understands. A term with a fixed Spanish has no other in the product. Sources: the state's own Spanish pages and forms where they have the term, else the wording of the member website.
export interface Term { en: string; es: string; why: string; /** A text whose English matches must hold `keep` in its Spanish. */ test?: { when: RegExp; keep: RegExp } }
export const GLOSSARY: Term[] = [
  { en: 'SupportSync', es: 'SupportSync', why: 'Our name. Never translated.', test: { when: /SupportSync/, keep: /SupportSync|\{full\}/ } },
  { en: 'Medi-Cal', es: 'Medi-Cal', why: 'The name of the state’s program. Never translated.', test: { when: /Medi-Cal/, keep: /Medi-Cal/ } },
  { en: 'STOP, START, HELP', es: 'STOP, START, HELP', why: 'What a person texts back. The phone network knows only the English word; a Spanish sentence explains it.', test: { when: /\bSTOP\b/, keep: /\bSTOP\b/ } },
  { en: 'ECM (Enhanced Care Management)', es: 'ECM (Administración de la Atención Mejorada)', why: 'The letters stay. The words are those of the health plans’ own Spanish pages.', test: { when: /\bECM\b/, keep: /\bECM\b/ } },
  { en: 'ASCMI', es: 'ASCMI', why: 'The name of the state’s consent form. The letters stay.', test: { when: /\bASCMI\b/, keep: /\bASCMI\b/ } },
  { en: '911, 988', es: '911, 988', why: 'Emergency numbers stand as digits.', test: { when: /\b(911|988)\b/, keep: /\b(911|988)\b/ } },
  { en: 'you, your', es: 'usted, su', why: 'Members are always addressed as usted.' },
  { en: 'care team', es: 'equipo de atención', why: 'Never “equipo de cuidado”.', test: { when: /\bcare team\b/i, keep: /equipo|personal|quipo/i } },
  { en: 'care plan', es: 'plan de atención', why: 'Never “plan de cuidado”.', test: { when: /\bcare plan\b/i, keep: /plan/i } },
  { en: 'health plan', es: 'plan de salud', why: 'The company that pays for care.', test: { when: /\bhealth plan\b/i, keep: /plan/i } },
  { en: 'appointment', es: 'cita', why: 'For any planned meeting with staff. A video appointment is “visita por video”.', test: { when: /\bappointment\b/i, keep: /\bcitas?\b|visita|horario/i } },
  { en: 'consent', es: 'consentimiento', why: 'The signed permission.' },
  { en: 'grievance', es: 'queja', why: 'The state’s member handbook says “queja”.', test: { when: /\bgrievance\b/i, keep: /queja|reclam/i } },
  { en: 'appeal', es: 'apelación', why: 'As in the state’s member handbook.', test: { when: /\bappeal\b/i, keep: /apela/i } },
  { en: 'interpreter', es: 'intérprete', why: 'For spoken language. “Traductor” is only for written text.', test: { when: /\binterpreter\b/i, keep: /int[ée]rprete/i } },
  { en: 'email', es: 'correo electrónico', why: 'Short: “correo”. Never “email”.', test: { when: /(?<!(?:ll|will|we|you|can|please) )\bemail\b/i, keep: /correo/i } },
];
/** What a Spanish text gets wrong against the glossary, in words for whoever corrects it. */
export const glossaryProblems = (en: string, es: string): string[] => GLOSSARY.filter((t) => t.test && t.test.when.test(en.replace(/\{[^}]*\}|\/\w+/g, '')) && !t.test.keep.test(es)).map((t) => `${t.en}: ${t.es}`);
