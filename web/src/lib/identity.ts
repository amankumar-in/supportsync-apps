// When the server asks who is signing, the dialog in the shell answers. `api` calls this and then sends the signature again.
/** `meaning`: the person also says what the signature means. */
type Ask = (meaning: boolean) => Promise<boolean>;
let ask: Ask | null = null; let open: Promise<boolean> | null = null;
export const answerIdentityWith = (fn: Ask | null) => { ask = fn; };
export function confirmIdentity(meaning = false): Promise<boolean> { if (!ask) return Promise.resolve(false); open ??= ask(meaning).finally(() => { open = null; }); return open; }
