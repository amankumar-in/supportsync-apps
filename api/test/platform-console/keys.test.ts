// Every permission key, three ways: held with the role's permission it works, not held it does not, and holding the module gives
// nothing to a role without the permission (CONS-139). And the AI off switch stops only AI (CONS-226).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import '../../src/objects/index.js';
import { heldPermissions, moduleOfPermission } from '../../src/modules/platform-console/holdings.js';
import { allPermissionKeys } from '../../src/platform/permissions.js';

const agency = (modules: string[]) => ({ status: 'active', settings: { entitlements: { modules: Object.fromEntries(modules.map((m) => [m, { on: true }])) } } }) as never;
const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : []; });

describe('package keys', () => {
  it('gives a permission only to an agency that holds its module, and only to a role that has it', () => {
    const keys = allPermissionKeys(); expect(keys.length).toBeGreaterThan(100);
    const floor: string[] = [];
    for (const key of keys) {
      const m = moduleOfPermission(key);
      expect(heldPermissions(agency([m]), [key]).permissions.has(key), `${key} held`).toBe(true);
      if (!heldPermissions(agency(['zz_other']), [key]).permissions.has(key)) expect(heldPermissions(agency(['zz_other']), [key]).withheld.has(key), `${key} withheld`).toBe(true); else floor.push(key);
      expect(heldPermissions(agency([m]), []).permissions.has(key), `${key} without the role`).toBe(false);
    }
    // What stays without any package is the floor that nothing takes away.
    expect(floor.filter((k) => !['safety', 'core'].includes(moduleOfPermission(k)) && !/^(phi|safety|privacy|compliance|audit)\.|^data\.export$/.test(k))).toEqual([]);
  });
  // Every place that calls a model asks through ai/gate.ts, which knows the feature; the others stop work before it starts.
  it('asks the AI off switch only where an AI model is called', () => {
    const askers = files('src').filter((f) => /(switchedOff|assertNotOff)\('ai'/.test(readFileSync(f, 'utf8'))).map((f) => f.replace(/\\/g, '/')).sort();
    const model = readFileSync('src/modules/assistant/provider.ts', 'utf8'); expect(model).toMatch(/assertAiOn\(input\.agencyId, input\.feature\)/); expect(readFileSync('src/modules/visits/hub.ts', 'utf8')).toMatch(/visitPaused\(/);
    expect(askers).toEqual(['src/modules/ai/drafts.ts', 'src/modules/ai/gate.ts', /* tells an Operator why a feature is off, and calls no model */ 'src/modules/platform-console/work/why-not.ts', 'src/modules/visits/capture.ts', 'src/modules/visits/translate.ts']);
  });
});
