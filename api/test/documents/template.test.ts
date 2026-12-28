import { describe, expect, it } from 'vitest';
import { emptyParts, dropEmptyOptional, evaluateCondition, evaluateSource, fieldsUsed, parseTemplate, renderTemplate, TemplateError } from '../../src/modules/documents/template.js';

const TODAY = '2026-12-20';
const data = {
  today: TODAY,
  agency: { name: 'ZZTEST Community Care', phone: '8055550100' },
  member: {
    first_name: 'ZZTEST Alex', last_name: 'Rivera', preferred_name: '', date_of_birth: '1980-01-15', phone: '18055551234', interpreter_needed: true, ok_email: false, no_fixed_address: false,
    stage_code: 'enrolled', tags: ['housing', 'diabetes'], balance: 1234.5,
    contacts: [{ first_name: 'ZZTEST Sam', last_name: 'Rivera', relationship: 'Sibling', may_sign: true }, { first_name: 'ZZTEST Jo', last_name: 'Lee', relationship: '', may_sign: false }],
    coverages: [],
  },
};
const render = (source: string) => renderTemplate(source, data, TODAY);

describe('template merge language', () => {
  it('merges values and leaves other text alone', () => {
    expect(render('Dear {{member.first_name}} {{ member.last_name }}, from {{agency.name}}.').text).toBe('Dear ZZTEST Alex Rivera, from ZZTEST Community Care.');
  });

  it('applies formats', () => {
    expect(render('{{member.date_of_birth | date}}').text).toBe('01/15/1980');
    expect(render('{{today | longdate}}').text).toBe('December 20, 2026');
    expect(render('{{member.phone | phone}}').text).toBe('(805) 555-1234');
    expect(render('{{member.last_name | upper}} {{member.phone | last4}}').text).toBe('RIVERA 1234');
    expect(render('{{member.tags | join:" and "}}').text).toBe('housing and diabetes');
    expect(render('{{member.balance | money}}').text).toBe('$1,234.50');
    expect(render('{{member.date_of_birth | age}}').text).toBe('46');
    expect(render('{{member.interpreter_needed | yesno}}/{{member.ok_email | yesno}}').text).toBe('Yes/No');
    expect(render('{{member.contacts | count}}').text).toBe('2');
  });

  it('uses a default for an empty value and reports other empty fields as missing', () => {
    const result = render('Hi {{member.preferred_name | default:"friend"}} {{member.middle_name}}{{member.nope.deeper}}');
    expect(result.text).toBe('Hi friend ');
    expect(result.missing).toEqual(['member.middle_name', 'member.nope.deeper']);
  });

  it('handles conditions with else', () => {
    expect(render('{{#if member.interpreter_needed}}interpreter{{else}}none{{/if}}').text).toBe('interpreter');
    expect(render('{{#if member.ok_email}}email{{else}}no email{{/if}}').text).toBe('no email');
    expect(render('{{#if member.coverages}}has{{else}}no coverage{{/if}}').text).toBe('no coverage');
    expect(render('{{#if member.stage_code == "enrolled"}}in{{/if}}{{#if member.stage_code != "enrolled"}}out{{/if}}').text).toBe('in');
    expect(render('{{#if not member.ok_email and member.interpreter_needed}}both{{/if}}').text).toBe('both');
    expect(render('{{#if member.ok_email or member.no_fixed_address}}either{{else}}neither{{/if}}').text).toBe('neither');
    expect(render('{{#if member.balance > 1000}}big{{/if}}').text).toBe('big');
  });

  it('nests conditions', () => {
    expect(render('{{#if member.interpreter_needed}}A{{#if member.ok_email}}B{{else}}C{{/if}}D{{/if}}').text).toBe('ACD');
  });

  it('loops over lists with position helpers and reaches outer values', () => {
    const out = render('{{#each member.contacts}}{{@number}}. {{first_name}} {{last_name}} ({{relationship | default:"not recorded"}}) for {{member.first_name}}{{#if @last}}.{{else}}; {{/if}}{{/each}}');
    expect(out.text).toBe('1. ZZTEST Sam Rivera (Sibling) for ZZTEST Alex; 2. ZZTEST Jo Lee (not recorded) for ZZTEST Alex.');
  });

  it('renders nothing for an empty or missing list', () => {
    expect(render('[{{#each member.coverages}}x{{/each}}][{{#each member.nothing}}x{{/each}}]').text).toBe('[][]');
  });

  it('filters inside a loop with a condition', () => {
    expect(render('{{#each member.contacts}}{{#if may_sign}}{{first_name}}{{/if}}{{/each}}').text).toBe('ZZTEST Sam');
  });

  it('lists the fields a template uses', () => {
    expect(fieldsUsed('{{member.first_name}} {{#if episode.stage == "x"}}{{#each member.contacts}}{{first_name}}{{/each}}{{/if}}').sort()).toEqual(['episode.stage', 'first_name', 'member.contacts', 'member.first_name']);
  });

  it('explains mistakes in plain words with the line number', () => {
    expect(() => parseTemplate('Hello\n{{#if member.x}}never closed')).toThrow(/Line 2: .*never closed/);
    expect(() => parseTemplate('{{/if}}')).toThrow(TemplateError);
    expect(() => parseTemplate('{{else}}')).toThrow(/no \{\{#if\}\}/);
    expect(() => parseTemplate('{{#each member.contacts}}{{/if}}')).toThrow(/does not match/);
    expect(() => parseTemplate('{{member.first_name | shout}}')).toThrow(/not a known format/);
    expect(() => parseTemplate('{{member first}}')).toThrow(/not a merge field/);
    expect(() => parseTemplate('{{#unless x}}')).toThrow(/Use #if or #each/);
    expect(() => parseTemplate('{{#if a ==}}x{{/if}}')).toThrow(/Line 1/);
  });

  it('cannot reach anything that is not plain data', () => {
    const tricky = { member: { name: 'ZZTEST', run: () => 'ran' } } as unknown as Record<string, unknown>;
    for (const path of ['member.constructor', 'member.__proto__', 'member.constructor.name', 'member.toString', 'member.run', 'constructor', '__proto__.polluted', 'member.name.length']) {
      expect(renderTemplate(`[{{${path}}}]`, tricky, TODAY).text).toBe('[]');
    }
    expect(renderTemplate('{{#if member.constructor}}bad{{else}}safe{{/if}}', tricky, TODAY).text).toBe('safe');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('never runs text as code and does not re-read merged values as template', () => {
    const sneaky = { member: { first_name: '{{agency.name}}', note: '${process.exit(1)} <script>' }, agency: { name: 'SECRET' } };
    expect(renderTemplate('{{member.first_name}} {{member.note}}', sneaky, TODAY).text).toBe('{{agency.name}} ${process.exit(1)} <script>');
  });

  it('stops a template that would produce an enormous document', () => {
    const rows = Array.from({ length: 6000 }, (_, i) => ({ n: i }));
    expect(() => renderTemplate('{{#each rows}}{{n}}{{/each}}', { rows }, TODAY)).toThrow(/too many times/);
  });

  it('evaluates conditions on their own (used by "leave blank when" rules)', () => {
    const scope = { data, parent: null };
    expect(evaluateCondition('member.no_fixed_address', scope)).toBe(false);
    expect(evaluateCondition('not member.ok_email', scope)).toBe(true);
    expect(evaluateCondition('member.stage_code == "enrolled" and member.interpreter_needed', scope)).toBe(true);
    expect(() => evaluateCondition('member.x ==', scope)).toThrow();
    expect(() => evaluateCondition('a b', scope)).toThrow();
  });

  it('evaluates a form source written as a bare field, a field with a format, or text with fields', () => {
    expect(evaluateSource('member.first_name', data, TODAY)).toBe('ZZTEST Alex');
    expect(evaluateSource('member.date_of_birth | date', data, TODAY)).toBe('01/15/1980');
    expect(evaluateSource('{{member.last_name}}, {{member.first_name}}', data, TODAY)).toBe('Rivera, ZZTEST Alex');
    expect(evaluateSource('member.middle_name', data, TODAY)).toBe('');
    expect(evaluateSource('  ', data, TODAY)).toBe('');
  });
});

describe('parts of a letter that say nothing', () => {
  it('names a heading with nothing under it and an empty list item', () => {
    expect(emptyParts('Dear Ana,\n\n**Why**\n\n\n**Who can help you now**\n- \n\nCall us.')).toEqual(['Why', 'Who can help you now']);
  });
  it('passes a finished letter, a title over a subheading and a rule line', () => {
    expect(emptyParts('# Notice\n\n## Your rights\nYou can ask.\n\n**Why**\nYou moved.\n- One clinic\n\n---\n1. First')).toEqual([]);
  });
  it('names a bold label that was left without its answer', () => {
    expect(emptyParts('**Date and time:** \n\n**Where:** \n\n**With:** Dana\n\n**What to bring:** \n\nCall us.')).toEqual(['Date and time', 'Where']);
    expect(emptyParts('**Hora:** Lunes\n\n**Qué traer:** \n\nLlámenos.')).toEqual([]);
    expect(emptyParts('**Date and time:** Monday\n\n**Where:**\nOur office\n\n**With:** Dana')).toEqual([]);
  });
  it('leaves out a part that may be empty', () => {
    expect(dropEmptyOptional('**With:** Dana\n\n**What to bring:** \n\nCall us.')).toBe('**With:** Dana\n\nCall us.');
    expect(dropEmptyOptional('**What to bring:**\nYour card\n\nCall us.')).toBe('**What to bring:**\nYour card\n\nCall us.');
  });
});
