// The accessibility page in both languages. It says what is true today: a limit that is gone is taken out here, in the same change that removes it.
export const REVIEWED = '2026-12-24';
const en = {
  title: 'Accessibility', reviewed: (day: string) => `Last reviewed ${day}`,
  aim: 'We want everyone to be able to use SupportSync, including people who use a screen reader, a keyboard, voice control or large text. We build it to the Web Content Accessibility Guidelines (WCAG) 2.2, level AA.',
  limitsTitle: 'What may still get in your way',
  limits: ['Forms made by a health plan or by the state are PDF files we did not make. Some do not work well with a screen reader. Your agency can go through the questions with you another way.', 'Scanned papers and photos are pictures, so a screen reader may find no words in them. Ask your agency to read or send you the text.'],
  tested: 'We test SupportSync ourselves. Nobody outside the company has audited it yet.',
  reportTitle: 'Tell us what does not work', soon: 'If you need something today, call your agency. They can help you right away.',
  doing: 'What were you trying to do?', doingLike: 'For example: sign a consent form', problem: 'What got in the way?', noNames: 'Leave out names, birth dates and health information.', page: 'Page', uses: 'What do you use?',
  use: { screen_reader: 'Screen reader', keyboard: 'Keyboard only', zoom: 'Zoom or large text', voice: 'Voice control', touch: 'Phone or tablet', other: 'Something else' },
  stops: 'I could not finish because of this', send: 'Send report', required: { doing: 'Tell us what you were trying to do.', problem: 'Tell us what got in the way.' },
  sent: (n: string) => `Thank you. We have your report ${n}.`, answerBy: (day: string) => `We will answer by ${day}.`, keep: 'Save this link. It opens our answer, and only you have it.', copy: 'Copy link', copied: 'Link copied', another: 'Send another report',
  yours: 'Your reports', report: (n: string) => `Report ${n}`, sentOn: (day: string) => `Sent ${day}`, state: { new: 'Received', working: 'In progress', fixed: 'Fixed', closed: 'Closed' }, answer: 'Our answer', notFound: 'We could not find a report with this link.', failed: 'Your report was not sent. Try again.', back: 'Accessibility',
};
export type Words = typeof en;
const es: Words = {
  title: 'Accesibilidad', reviewed: (day) => `Última revisión: ${day}`,
  aim: 'Queremos que todas las personas puedan usar SupportSync, también quienes usan un lector de pantalla, solo el teclado, control por voz o letra grande. Seguimos las Pautas de Accesibilidad para el Contenido Web (WCAG) 2.2, nivel AA.',
  limitsTitle: 'Lo que todavía puede ser difícil',
  limits: ['Los formularios de un plan de salud o del estado son archivos PDF que no hicimos nosotros. Algunos no funcionan bien con un lector de pantalla. Su agencia puede hacerle las preguntas de otra manera.', 'Los papeles escaneados y las fotos son imágenes, y es posible que un lector de pantalla no encuentre palabras en ellos. Pida a su agencia que se los lea o le mande el texto.'],
  tested: 'Nosotros mismos hacemos las pruebas de SupportSync. Nadie de fuera de la empresa lo ha auditado todavía.',
  reportTitle: 'Díganos qué no funciona', soon: 'Si necesita algo hoy, llame a su agencia. Le pueden ayudar de inmediato.',
  doing: '¿Qué quería hacer?', doingLike: 'Por ejemplo: firmar un consentimiento', problem: '¿Qué se lo impidió?', noNames: 'No escriba nombres, fechas de nacimiento ni información de salud.', page: 'Página', uses: '¿Qué usa usted?',
  use: { screen_reader: 'Lector de pantalla', keyboard: 'Solo el teclado', zoom: 'Zoom o letra grande', voice: 'Control por voz', touch: 'Teléfono o tableta', other: 'Otra cosa' },
  stops: 'No pude terminar por este problema', send: 'Enviar informe', required: { doing: 'Díganos qué quería hacer.', problem: 'Díganos qué se lo impidió.' },
  sent: (n) => `Gracias. Recibimos su informe ${n}.`, answerBy: (day) => `Le responderemos a más tardar el ${day}.`, keep: 'Guarde este enlace. Abre nuestra respuesta y solo usted lo tiene.', copy: 'Copiar enlace', copied: 'Enlace copiado', another: 'Enviar otro informe',
  yours: 'Sus informes', report: (n) => `Informe ${n}`, sentOn: (day) => `Enviado el ${day}`, state: { new: 'Recibido', working: 'En curso', fixed: 'Arreglado', closed: 'Cerrado' }, answer: 'Nuestra respuesta', notFound: 'No encontramos ningún informe con este enlace.', failed: 'Su informe no se envió. Inténtelo otra vez.', back: 'Accesibilidad',
};
export const WORDS = { en, es };
