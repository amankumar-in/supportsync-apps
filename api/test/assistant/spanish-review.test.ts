// Which drafts to a member need a reviewer qualified in Spanish (TELE-216).
import { expect, it } from 'vitest';
import { isSpanishDraft } from '../../src/modules/ai/spanish-review.js';

it('knows a Spanish draft from an English one', () => {
  expect(isSpanishDraft('Hola, gracias por su mensaje.', null)).toBe(true);
  expect(isSpanishDraft('Nos vemos pronto.', 'spanish')).toBe(true);
  expect(isSpanishDraft('Hello, thank you for your message.', 'spanish')).toBe(false);
  expect(isSpanishDraft('Thank you, see you Monday.', 'english')).toBe(false);
});
