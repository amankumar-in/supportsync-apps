// The to-dos agencies send most, in the product's own words in English and Spanish, so a member who reads Spanish never gets
// them in English (PORT-095). A to-do made from one keeps the Spanish as long as staff keep the words; anything they type
// themselves is marked "English only" and they see that before sending.
export interface StandardTodo { key: string; kind: 'answer' | 'upload' | 'confirm' | 'rsvp' | 'review'; en: Words; es: Words }
interface Words { title: string; question: string | null; detail: string | null }
const w = (title: string, question: string | null = null, detail: string | null = null): Words => ({ title, question, detail });

export const STANDARD_TODOS: StandardTodo[] = [
  { key: 'address', kind: 'confirm', en: w('Check your address', 'Is the home address we have for you still right?'), es: w('Revise su dirección', '¿La dirección de su casa que tenemos sigue siendo correcta?') },
  { key: 'phone', kind: 'confirm', en: w('Check your phone number', 'Is this still your phone number?'), es: w('Revise su número de teléfono', '¿Este sigue siendo su número de teléfono?') },
  { key: 'photo_id', kind: 'upload', en: w('Send a photo of your ID', null, 'A photo of the front is enough.'), es: w('Envíe una foto de su identificación', null, 'Basta con una foto del frente.') },
  { key: 'insurance_card', kind: 'upload', en: w('Send a photo of your insurance card', null, 'A photo of the front and one of the back.'), es: w('Envíe una foto de su tarjeta del seguro', null, 'Una foto del frente y una de atrás.') },
  { key: 'pharmacy', kind: 'answer', en: w('Your pharmacy', 'Which pharmacy do you use?'), es: w('Su farmacia', '¿Qué farmacia usa?') },
  { key: 'home_visit', kind: 'answer', en: w('Best day for a home visit', 'Which day works best for a home visit?'), es: w('El mejor día para una visita en casa', '¿Qué día le conviene más para una visita en su casa?') },
  { key: 'call_time', kind: 'answer', en: w('A good time to call you', 'When is a good time to call you?'), es: w('Una buena hora para llamarle', '¿Cuándo es buena hora para llamarle?') },
  { key: 'privacy_notice', kind: 'review', en: w('Read our privacy notice', null, 'Ask us for a copy, and ask us anything about it.'), es: w('Lea nuestro aviso de privacidad', null, 'Pídanos una copia y pregúntenos lo que quiera sobre él.') },
];

const same = (a: string | null | undefined, b: string | null) => (a ?? '').trim() === (b ?? '');
/** The approved Spanish of a standard to-do, when the words staff send are the standard's own. */
export function standardSpanish(kind: string, said: Words): Words | null {
  return STANDARD_TODOS.find((s) => s.kind === kind && same(said.title, s.en.title) && same(said.question, s.en.question) && same(said.detail, s.en.detail))?.es ?? null;
}
