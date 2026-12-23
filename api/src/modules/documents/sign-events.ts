// Other parts of the product hear when every signer has signed, or when one declined. The context is the person who made the request. This file loads nothing but types, so that a part
// which registers itself while the files are still loading always finds it, whatever the order.
import type { Ctx } from '../../lib/context.js';
import type { RequestRow, SignerRow } from './esign.js';

export const completedListeners: Array<(ctx: Ctx, request: RequestRow) => Promise<void>> = [];
export const declinedListeners: Array<(ctx: Ctx, request: RequestRow, signer: SignerRow, reason: string) => Promise<void>> = [];
export const onRequestCompleted = (listener: (typeof completedListeners)[number]) => { completedListeners.push(listener); };
export const onRequestDeclined = (listener: (typeof declinedListeners)[number]) => { declinedListeners.push(listener); };
