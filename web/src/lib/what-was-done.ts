// The urgent task of a possible crisis closes only with a word on what was done. The server asks (`what_was_done`), the dialog in the shell answers, and the same request goes again with the words, wherever it came from.
type Ask = () => Promise<string | null>;
let ask: Ask | null = null;
export const answerDoneWith = (fn: Ask | null) => { ask = fn; };
export const askWhatWasDone = (): Promise<string | null> => (ask ? ask() : Promise.resolve(null));
