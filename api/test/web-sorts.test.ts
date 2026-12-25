// A list that the server sorts may offer only fields that the record type has: the column's key is what is sent. A column named 'amount' on claims broke the list.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { getObject } from '../src/platform/registry.js';
import '../src/objects/index.js';

const LISTS = [{ file: 'modules/billing/ClaimsPage.tsx', object: 'claim' }, { file: 'modules/billing/FollowUpPage.tsx', object: 'work_item' }];

describe('sorting on the web', () => {
  it.each(LISTS)('asks $object only for fields it has', ({ file, object }) => {
    const text = readFileSync(path.resolve(import.meta.dirname, '../../web/src', file), 'utf8');
    const asked = [...text.matchAll(/sorted\(([^()]*(?:\([^()]*\))?[^()]*)\)/g)].flatMap((m) => [...m[1]!.matchAll(/(?:^|[?:])\s*'([a-z_]+)'/g)].map((x) => x[1]!));
    const fields = new Set([...getObject(object)!.fields.map((f) => f.key), 'number', 'created_at', 'updated_at']);
    expect(asked.length).toBeGreaterThan(0); expect(asked.filter((k) => !fields.has(k))).toEqual([]);
    // The column's key is what the table hands back: a key of its own beside the sorter would be sent instead of the field.
    expect([...text.matchAll(/key: '([a-z_]+)', \.\.\.sorted\('([a-z_]+)'\)/g)].filter((m) => m[1] !== m[2])).toEqual([]);
  });
});
