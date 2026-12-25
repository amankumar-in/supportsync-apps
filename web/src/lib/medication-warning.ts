// When the server stops a save because the chart speaks against a medication, the dialog in the shell shows why and asks for the reason.
// `api` calls this and then sends the same request again with the reason.
/** `to` leads to the record that is on file already: another coverage or authorization for the same days (platform/on-file.ts on the server). */
export interface MedicationWarning { text: string; match_id?: string | null; to?: string }
type Ask = (warnings: MedicationWarning[]) => Promise<string | null>;
let ask: Ask | null = null;
export const answerWarningsWith = (fn: Ask | null) => { ask = fn; };
export const askToGoOn = (warnings: MedicationWarning[]): Promise<string | null> => (ask ? ask(warnings) : Promise.resolve(null));
