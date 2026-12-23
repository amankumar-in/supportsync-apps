import { describe, expect, it } from 'vitest';
import { noDash, noDashes, past } from '../../src/modules/assistant/wording.js';
describe('how the assistant words its steps', () => {
  it('says what was done', () => { expect(['Get a claim batch', 'List members', 'Fill in a plan form', 'Verify coverage', 'Send a message', 'Create a goal', 'Submit a form', 'Created care plan CP-1'].map(past)).toEqual(['Read a claim batch', 'Read members', 'Filled in a plan form', 'Verified coverage', 'Sent a message', 'Created a goal', 'Submitted a form', 'Created care plan CP-1']); });
  it('writes no long dash', () => { expect(noDash('Leave it blank — for now')).toBe('Leave it blank, for now'); expect(noDash('2—3 days')).toBe('2 to 3 days'); expect(noDashes({ a: ['x — y'], n: 2 })).toEqual({ a: ['x, y'], n: 2 }); });
});
