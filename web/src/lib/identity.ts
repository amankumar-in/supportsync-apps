// When the server asks who is signing, the dialog in the shell answers. `api` calls this and then sends the signature again.
type Ask = () => Promise<boolean>;
let ask: Ask | null = null; let open: Promise<boolean> | null = null;
export const answerIdentityWith = (fn: Ask | null) => { ask = fn; };
export function confirmIdentity(): Promise<boolean> { if (!ask) return Promise.resolve(false); open ??= ask().finally(() => { open = null; }); return open; }
