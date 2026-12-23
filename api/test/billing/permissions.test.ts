// A permission that no role can be given locks a step for everybody: billing may only ask for ones that exist.
import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { specialPermissions } from '../../src/platform/permissions.js';

it('asks only for permissions that a role can hold', () => {
  const known = new Set<string>(specialPermissions.map((p) => p.key)); const dir = new URL('../../src/modules/billing/', import.meta.url); const unknown: string[] = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.ts'))) {
    const text = readFileSync(new URL(file, dir), 'utf8');
    for (const [key] of text.matchAll(/(?<=')(?:billing|phi|setup|reports|data|payer_contract)\.[a-z_]+(?=')/g)) if (!known.has(key) && !/\.(view|create|edit|delete)$/.test(key)) unknown.push(`${file}: ${key}`);
  }
  expect(unknown).toEqual([]);
});
