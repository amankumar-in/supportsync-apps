import { z } from 'zod';
import { defineAction } from '../../platform/actions.js';
import { logFailure } from '../../lib/errors.js';
import { addressFinderConnected, suggestAddresses } from './drive-time.js';

defineAction({
  name: 'suggest_addresses', title: 'Find an address', effect: 'read', permission: [], description: 'Suggests whole street addresses for what was typed. Only the typed words go to the address finder.',
  input: z.object({ typed: z.string().trim().min(5).max(120).describe('The start of a street address.') }),
  run: async (_ctx, i) => {
    if (!addressFinderConnected()) return { connected: false, suggestions: [] };
    // A finder that does not answer only takes the suggestions away: the address can still be typed.
    const suggestions = await suggestAddresses(i.typed).catch((error: unknown) => { logFailure('address finder')(error); return []; });
    return { connected: true, suggestions };
  },
});
