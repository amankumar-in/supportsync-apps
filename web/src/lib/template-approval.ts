// A template nobody approved was about to be used for a real member. The dialog in the shell offers to approve it there, or to ask an administrator; `api` calls this and sends the request again.
export interface Unapproved { template_id: string; name: string; language: string; can_approve: boolean }
type Ask = (template: Unapproved) => Promise<boolean>;
let ask: Ask | null = null;
export const answerUnapprovedWith = (fn: Ask | null) => { ask = fn; };
/** True once the template is approved. */
export const askApproval = (template: Unapproved): Promise<boolean> => (ask ? ask(template) : Promise.resolve(false));
