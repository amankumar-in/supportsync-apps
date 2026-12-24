// A drafted message to a member in Spanish is used only by a reviewer the agency names as qualified in Spanish (TELE-216):
// whoever holds that permission in the agency's roles. No role has it until the agency gives it.
const SPANISH = /[¿¡ñ]|\b(?:hola|gracias|usted|cita|para|por favor|nos|su|está|llame|mañana|lunes|martes|miércoles|jueves|viernes)\b/gi;
export const isSpanishDraft = (text: string, writtenLanguage: string | null | undefined): boolean => writtenLanguage === 'spanish' ? !/^\s*(?:hello|hi|dear)\b/i.test(text) : (text.match(SPANISH) ?? []).length >= 2;
