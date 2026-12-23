// The template editor: what is opened and not changed is saved letter for letter, and half a condition is found.
import { describe, expect, it } from 'vitest';
import { labelOf, readCondition, readField, toDoc, toText, unpaired, writeCondition, writeField } from '../../../web/src/modules/documents/merge/model.js';

const LETTER = `# Welcome to {{agency.name}}

Dear {{member.preferred_name | default:"member"}},
{{#if episode.program}}You are in {{ episode.program }}.{{else}}Not yet.{{/if}}

## How to reach us
{{#if agency.phone}}- Phone: {{agency.phone | phone}}{{/if}}
  - indented
• dot
**Bold line**
a **b** c
****
---
{{#each member.contacts}}- {{first_name}} ({{relationship | default:"not recorded"}})
{{/each}}
`;
const groups = [{ key: 'agency', label: 'Your agency', fields: [{ path: 'agency.phone | phone', label: 'Phone' }] }, { key: 'member', label: 'Member', fields: [{ path: 'member.preferred_name', label: 'Preferred name' }] }, { key: 'member.contacts', label: 'Contacts (a list)', list: true, fields: [{ path: 'first_name', label: 'First name' }] }];

describe('template editor text', () => {
  it('gives back what it was given', () => { for (const t of [LETTER, '', '\n\n', '#No heading', '-No bullet', '{{#each a}}{{/each}}', '- ', '-----', '{{#if a}}## Head', '- {{#if a}}x{{/if}}', '{{/each}}{{#if b}}- x{{/if}}', '{{a}}- x', '{{#if a}}{{/if}}']) expect(toText(toDoc(t))).toBe(t); });
  it('sees a heading or bullet behind the start of a condition', () => { expect(toDoc('{{#if a}}## Head').content[0]!.attrs).toEqual({ kind: 'h2', indent: '', lead: 1 }); expect(toDoc('- {{#if a}}x').content[0]!.attrs).toEqual({ kind: 'bullet', indent: '- ' }); });
  it('finds what lost its other half', () => {
    expect(unpaired(['#if a', 'else', '/if', '#each b', '/each'])).toEqual([]); expect(unpaired(['#if a', 'else'])).toEqual([0, 1]); expect(unpaired(['else', '/if'])).toEqual([0, 1]);
    expect(unpaired(['#if a', '#each b', '/if'])).toEqual([1]); expect(unpaired(['#each b', 'else', '/each'])).toEqual([1]);
  });
  it('names fields and conditions in words', () => {
    expect(labelOf('agency.phone | phone', groups)).toBe('Agency: Phone'); expect(labelOf('member.preferred_name | default:"member"', groups)).toBe('Member: Preferred name, or “member”');
    expect(labelOf('#each member.contacts', groups)).toBe('For each: Contacts'); expect(labelOf('first_name', groups, 'member.contacts')).toBe('First name');
    expect(labelOf('#if not member.preferred_name', groups)).toBe('If Member: Preferred name is empty'); expect(labelOf('#if a.b == "x"', groups)).toBe('If B is “x”');
  });
  it('writes a field and a condition back the way they were read', () => {
    for (const c of ['a.b', 'a.b | phone', 'a.b | phone | default:"none"']) expect(writeField(readField(c))).toBe(c);
    for (const c of ['#if a.b', '#if not a.b', '#if a.b == "x y"', '#if a.b != "x"']) expect(writeCondition(readCondition(c)!)).toBe(c);
    expect(readCondition('#if a and b')).toBeNull();
  });
});
