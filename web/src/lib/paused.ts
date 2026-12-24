// A service that SupportSync has off refused a send. The dialog in the shell offers to leave it waiting; `api` calls this.
type Ask = (message: string) => Promise<boolean>;
let ask: Ask | null = null;
export const answerPausedWith = (fn: Ask | null) => { ask = fn; };
export const askToWait = (message: string): Promise<boolean> => (ask ? ask(message) : Promise.resolve(false));
