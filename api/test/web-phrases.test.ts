import { describe, expect, it } from 'vitest';
import { expand } from '../../web/src/modules/clinical/notes/expand.js';
const list = [{ shortcut: 'hv', text: 'Home visit done.' }];
describe('text phrases in a note', () => {
  it('puts the text in when the name is finished', () => { expect(expand('Seen. .h', 'Seen. .hv ', list)).toBe('Seen. Home visit done. '); expect(expand('.HV', '.HV ok', list)).toBe('Home visit done. ok'); });
  it('leaves other text alone', () => { expect(expand('a', 'a.hv b', list)).toBe('a.hv b'); expect(expand('x', '.hvx ', list)).toBe('.hvx '); expect(expand('.hv is quoted', '.hv is quoted!', list)).toBe('.hv is quoted!'); });
});
