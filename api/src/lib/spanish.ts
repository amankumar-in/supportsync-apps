// The sentences the server can answer a member, a signer or a person booking with, in Spanish. A page set to Spanish sends
// x-language: es. A sentence that is not here is answered with a general Spanish sentence, never in English. Reviewed wording
// for documents and consents is not kept here (modules/consents).
const ES: Record<string, string> = {
  // Member app
  'Sign in to continue.': 'Inicie sesión para continuar.',
  'This sign-in is not set up for the member app. Please call your care team.': 'Esta cuenta no tiene acceso a la aplicación para miembros. Llame a su equipo de cuidado.',
  'The preview is read-only.': 'La vista previa es solo para leer.',
  'This was already sent. Your care team will check it.': 'Esto ya se envió. Su equipo de cuidado lo revisará.',
  'Sent. Your care team will check it.': 'Enviado. Su equipo de cuidado lo revisará.',
  'Write a message first.': 'Primero escriba un mensaje.',
  'Please talk to your care team about this.': 'Hable con su equipo de cuidado sobre esto.',
  'Please tick the box to agree before you continue.': 'Marque la casilla para aceptar antes de continuar.',
  'That date of birth does not match. Check it and try again.': 'Esa fecha de nacimiento no coincide. Revísela e intente de nuevo.',
  'Enter your email address.': 'Escriba su correo electrónico.',
  'This email already has a sign-in. Sign in with it first, then open this link again.': 'Este correo ya tiene una cuenta. Primero inicie sesión y luego abra este enlace otra vez.',
  'Use at least 12 characters for your password.': 'Use al menos 12 caracteres en su contraseña.',
  'Use 128 characters or fewer for your password.': 'Use 128 caracteres o menos en su contraseña.',
  'This sign-in already belongs to another person. Each person needs their own sign-in.': 'Esta cuenta ya es de otra persona. Cada persona necesita su propia cuenta.',
  'You can tell us you are here from one hour before an in-person visit. Please tell the front desk.': 'Puede avisarnos que llegó desde una hora antes de una visita en persona. Avise en la recepción.',
  'This appointment repeats. Please call us to confirm it.': 'Esta cita se repite. Llámenos para confirmarla.',
  'This appointment can no longer be confirmed here. Please call us.': 'Esta cita ya no se puede confirmar aquí. Llámenos.',
  'We know you are here.': 'Ya sabemos que usted está aquí.',
  'Thank you. We know you are here.': 'Gracias. Ya sabemos que usted está aquí.',
  'Your care team will contact you to set a time.': 'Su equipo de cuidado se comunicará con usted para fijar una hora.',
  'Your appointment is cancelled.': 'Su cita fue cancelada.',
  'This medication is on hold. Please call your care team.': 'Este medicamento está en pausa. Llame a su equipo de cuidado.',
  'You already requested this refill. Your care team is working on it.': 'Ya pidió esta receta. Su equipo de cuidado la está gestionando.',
  'We could not send this request. Please call your care team.': 'No pudimos enviar esta solicitud. Llame a su equipo de cuidado.',
  'This request has nothing to review.': 'Esta solicitud no tiene nada que revisar.',
  'You already asked for a review.': 'Ya pidió una revisión.',
  'This grievance cannot be appealed here. Please call us.': 'Esta queja no se puede apelar aquí. Llámenos.',
  'This consent has already ended.': 'Este consentimiento ya terminó.',
  'Online payment is not available.': 'El pago en línea no está disponible.',
  'Online payment is not available right now. Please call the office.': 'El pago en línea no está disponible en este momento. Llame a la oficina.',
  // Files
  'Choose a file to send.': 'Elija un archivo para enviar.',
  'Add a photo of the front of the card.': 'Agregue una foto del frente de la tarjeta.',
  'The photo is larger than 15 MB. Take it again at a lower resolution.': 'La foto pesa más de 15 MB. Tómela otra vez con menor resolución.',
  'Use a JPG or PNG photo of the card.': 'Use una foto JPG o PNG de la tarjeta.',
  'This file did not pass the safety check, so it was not saved.': 'Este archivo no pasó la revisión de seguridad y no se guardó.',
  'This file is larger than 50 MB. Split it or reduce its size, then try again.': 'Este archivo pesa más de 50 MB. Redúzcalo e intente de nuevo.',
  'This file is empty.': 'Este archivo está vacío.',
  'The file could not be checked for viruses, so it was not saved. Try again in a few minutes.': 'No se pudo revisar el archivo, así que no se guardó. Intente de nuevo en unos minutos.',
  // Signing
  'This request does not use a one-time code.': 'Esta solicitud no usa un código.',
  'A code was just sent. Wait a minute before asking for another.': 'Acabamos de enviar un código. Espere un minuto antes de pedir otro.',
  'There is no email address or mobile number to send a code to. Call the person who sent you this link.': 'No hay correo ni teléfono para enviar un código. Llame a quien le envió este enlace.',
  'You already signed this document.': 'Usted ya firmó este documento.',
  'Please confirm who you are first.': 'Primero confirme quién es usted.',
  'Agree to use electronic records first.': 'Primero acepte usar documentos electrónicos.',
  'A staff member needs to explain this document to you before you can continue.': 'Una persona del equipo debe explicarle este documento antes de continuar.',
  'A staff member needs to explain this document to you before you can sign.': 'Una persona del equipo debe explicarle este documento antes de firmar.',
  'This document changed after it was sent, so it cannot be signed. Call the person who sent it.': 'Este documento cambió después de enviarse y no se puede firmar. Llame a quien lo envió.',
  'Open and read the document before signing.': 'Abra y lea el documento antes de firmar.',
  'Answer the question about the document before signing.': 'Responda la pregunta sobre el documento antes de firmar.',
  'Type your full name to sign.': 'Escriba su nombre completo para firmar.',
  'That name is too long.': 'Ese nombre es demasiado largo.',
  'That picture could not be read. Try again.': 'No se pudo leer esa imagen. Intente de nuevo.',
  'That picture is too large. Use a smaller one, or draw your signature instead.': 'Esa imagen es demasiado grande. Use una más pequeña o dibuje su firma.',
  'Choose how you want to sign.': 'Elija cómo quiere firmar.',
  'Tell us why you do not want to sign. It helps us fix what is wrong.': 'Díganos por qué no quiere firmar. Nos ayuda a corregir lo que está mal.',
  'The signed copy will be ready when everyone has signed.': 'La copia firmada estará lista cuando todos hayan firmado.',
  'Too many tries. Wait a minute and try again.': 'Demasiados intentos. Espere un minuto e intente de nuevo.',
  // Booking
  'This page can only be opened with a personal booking link.': 'Esta página solo se abre con un enlace personal.',
  'This booking link has already been used.': 'Este enlace ya se usó.',
  'This booking link has expired. Ask the agency for a new one.': 'Este enlace venció. Pida uno nuevo a la agencia.',
  'Choose the kind of appointment.': 'Elija el tipo de cita.',
  'This link is for a different kind of appointment.': 'Este enlace es para otro tipo de cita.',
  'This could not be sent. Please try again.': 'No se pudo enviar. Intente de nuevo.',
  'This booking could not be completed. Please try again.': 'No se pudo completar la cita. Intente de nuevo.',
  'Enter your first name.': 'Escriba su nombre.',
  'Enter an email address or a phone number so we can reach you.': 'Escriba un correo o un teléfono para comunicarnos con usted.',
  'Enter a phone number we can call you back on.': 'Escriba un teléfono donde podamos llamarle.',
  'Choose a time.': 'Elija una hora.',
  'Choose a new time.': 'Elija una hora nueva.',
  'Check the date of birth.': 'Revise la fecha de nacimiento.',
  'A Medi-Cal ID is 8 numbers followed by a letter, for example 91234567A.': 'El número de Medi-Cal tiene 8 números y una letra, por ejemplo 91234567A.',
  'Enter your organization’s name.': 'Escriba el nombre de su organización.',
  'Send your details and we will contact you to arrange a time.': 'Envíe sus datos y nos comunicaremos con usted para fijar una hora.',
  'That time was just taken. Please choose another.': 'Esa hora se acaba de ocupar. Elija otra.',
  'That time is not available. Please choose another.': 'Esa hora no está disponible. Elija otra.',
  'This appointment can no longer be confirmed online. Please call us.': 'Esta cita ya no se puede confirmar en línea. Llámenos.',
  'This appointment can no longer be cancelled online. Please call us.': 'Esta cita ya no se puede cancelar en línea. Llámenos.',
  'This appointment can no longer be changed online. Please call us.': 'Esta cita ya no se puede cambiar en línea. Llámenos.',
};
const PATTERNS: Array<[RegExp, (m: RegExpExecArray) => string]> = [
  [/^Choose one answer for “(.+)”\.$/s, (m) => `Elija una respuesta para “${m[1]}”.`],
  [/^You can pay up to (\$[\d.]+)\.$/, (m) => `Puede pagar hasta ${m[1]}.`],
  [/^Please answer: (.+)$/s, (m) => `Responda: ${m[1]}`],
  [/^Choose one of the options for: (.+)$/s, (m) => `Elija una opción para: ${m[1]}`],
  [/^“(.+)” is a kind of file that cannot be uploaded\./, (m) => `No se puede enviar este tipo de archivo: “${m[1]}”. Use una foto o un PDF.`],
  [/^“(.+)” does not look like a real /, (m) => `No se pudo leer “${m[1]}”. Revise el archivo e intente de nuevo.`],
  [/^.+ not found\.$/, () => 'No se encontró.'],
];

export const spanishSentences = Object.keys(ES);
/** The Spanish for a sentence of ours, or null when there is none. */
export function spanishFor(sentence: string): string | null {
  if (ES[sentence]) return ES[sentence];
  for (const [pattern, words] of PATTERNS) { const m = pattern.exec(sentence); if (m) return words(m); }
  return null;
}
export const wantsSpanish = (headers: Record<string, unknown>) => headers['x-language'] === 'es';
export const errorIn = (headers: Record<string, unknown>, sentence: string) => (wantsSpanish(headers) ? spanishFor(sentence) ?? 'No se pudo completar. Intente de nuevo o llámenos.' : sentence);
