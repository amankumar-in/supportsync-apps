// The words of the two pages a link opens without a sign-in: a document somebody shared, and a document asked for.
import { useState } from 'react';
import { useSpanish } from '../../../lib/spanish';

export type Lang = 'en' | 'es';
const WORDS = {
  shared: { en: 'Shared document', es: 'Documento compartido' },
  download: { en: 'Download', es: 'Descargar' },
  passwordNeeded: { en: 'This document has a password', es: 'Este documento tiene contraseña' },
  password: { en: 'Password', es: 'Contraseña' },
  open: { en: 'Open document', es: 'Abrir documento' },
  confirmEmail: { en: 'Confirm your email', es: 'Confirme su correo electrónico' },
  confirmWhy: { en: 'Type the address the invitation came to. We will send a code to it.', es: 'Escriba la dirección donde recibió la invitación. Le enviaremos un código.' },
  email: { en: 'Email', es: 'Correo electrónico' },
  enterCode: { en: 'Enter the code', es: 'Escriba el código' },
  codeSent: { en: 'If {email} was invited, a code is on its way. It works for 15 minutes.', es: 'Si {email} recibió una invitación, le enviamos un código. Vale por 15 minutos.' },
  code: { en: 'Code', es: 'Código' },
  sendCode: { en: 'Send code', es: 'Enviar código' },
  otherEmail: { en: 'Use another email or ask for a new code', es: 'Usar otro correo o pedir otro código' },
  ended: { en: 'This link no longer works', es: 'Este enlace ya no funciona' },
  notLoaded: { en: 'This page could not be loaded. Try again.', es: 'No se pudo cargar esta página. Intente de nuevo.' },
  notOpened: { en: 'The document could not be opened', es: 'No se pudo abrir el documento' },
  noPreview: { en: 'This kind of file can’t be shown here', es: 'Este tipo de archivo no se puede mostrar aquí' },
  getIt: { en: 'Download it to open it.', es: 'Descárguelo para abrirlo.' },
  askSender: { en: 'Ask the sender for a PDF or a picture.', es: 'Pida a quien se lo envió un PDF o una imagen.' },
  sendDocument: { en: 'Send a document', es: 'Enviar un documento' },
  asks: { en: '{agency} is asking you for this. You can send it until {date}.', es: '{agency} le pide este documento. Puede enviarlo hasta el {date}.' },
  received: { en: 'We received it. You can close this page.', es: 'Lo recibimos. Ya puede cerrar esta página.' },
  choose: { en: 'Choose files', es: 'Elegir archivos' },
  upTo: { en: 'Up to {size} MB each', es: 'Hasta {size} MB cada uno' },
  send: { en: 'Send', es: 'Enviar' },
  failed: { en: 'It could not be sent. Try again.', es: 'No se pudo enviar. Intente de nuevo.' },
} as const satisfies Record<string, { en: string; es: string }>;
export type Words = { [K in keyof typeof WORDS]: string };
export const wordsIn = (lang: Lang): Words => Object.fromEntries(Object.entries(WORDS).map(([k, v]) => [k, v[lang]])) as Words;
/** The browser's language at first, then what the person picks. */
export function useLinkWords() {
  const [wanted, setLang] = useState<Lang>(navigator.language?.toLowerCase().startsWith('es') ? 'es' : 'en'); const lang = useSpanish('public', wanted); return { lang, setLang, t: wordsIn(lang) };
}
export const dayWords = (value: string, lang: Lang) => new Intl.DateTimeFormat(lang === 'es' ? 'es-US' : 'en-US', { dateStyle: lang === 'es' ? 'long' : 'medium', ...(value.length === 10 ? { timeZone: 'UTC' } : {}) }).format(new Date(value));
