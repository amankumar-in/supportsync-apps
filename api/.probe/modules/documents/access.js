// Who may open and change a shared file or folder, the way Google Drive decides it: rights flow down folders, a folder
// can be limited so that rights from above stop at it, and a grant on something opens it even inside a limited folder.
import { query } from '../../db/client.js';
import { forbidden } from '../../lib/errors.js';
import './library-tables.js';
export const LEVELS = ['viewer', 'commenter', 'editor', 'manager'];
const rank = (level) => (level ? LEVELS.indexOf(level) : -1);
export const atLeast = (have, need) => rank(have) >= rank(need);
export const highest = (levels) => levels.reduce((best, l) => (rank(l) > rank(best) ? l : best), null);
export const isMine = (ctx, g) => (g.who_type === 'agency' ? true : g.who_type === 'user' ? g.who_id === ctx.user.id : g.who_type === 'role' ? g.who_id === ctx.role.id : g.who_id === ctx.membership.team_id);
const myLevel = (ctx, grants) => highest((grants ?? []).filter((g) => isMine(ctx, g)).map((g) => g.level));
/** An administrator opens and manages every folder. */
const administers = (ctx) => ctx.can('setup.customize');
/**
 * What this person may do with a folder and what is in it. `null` means closed. A folder that no one limited is open:
 * the person's role decides, as if they managed it, but only an explicit grant lifts "own records only" (see `granted`).
 */
export function folderAccess(ctx, folders, id) {
    const byId = new Map(folders.map((f) => [f.id, f]));
    const grants = [];
    let limited = false;
    for (let cursor = id ? byId.get(id) : undefined, depth = 0; cursor && depth < 50; cursor = cursor.parent_id ? byId.get(cursor.parent_id) : undefined, depth++) {
        grants.push(myLevel(ctx, cursor.grants));
        // Grants above a limited folder do not flow into it.
        if (cursor.restricted) {
            limited = true;
            break;
        }
    }
    const granted = highest(grants);
    if (administers(ctx))
        return { level: 'manager', limited, granted };
    return { level: limited ? granted : 'manager', limited, granted };
}
/** Folders this person may not open. */
export const blockedFolderIds = (ctx, folders) => new Set(folders.filter((f) => folderAccess(ctx, folders, f.id).level === null).map((f) => f.id));
/** Folders shared with this person, with everything under them that is not limited again. */
export const grantedFolderIds = (ctx, folders) => folders.filter((f) => folderAccess(ctx, folders, f.id).granted !== null).map((f) => f.id);
/** SQL that is true for a document shared with this person by itself. */
export function fileGrantSql(ctx, alias, param) {
    const who = [`(g.who_type = 'agency')`, `(g.who_type = 'user' and g.who_id = ${param(ctx.user.id)})`, `(g.who_type = 'role' and g.who_id = ${param(ctx.role.id)})`];
    if (ctx.membership.team_id)
        who.push(`(g.who_type = 'team' and g.who_id = ${param(ctx.membership.team_id)})`);
    return `exists (select 1 from doc_grant g where g.target_type = 'file' and g.target_id = ${alias}.id and (${who.join(' or ')}))`;
}
export async function fileGrants(agencyId, documentId) {
    return query(`select who_type, who_id, level from doc_grant where agency_id = $1 and target_type = 'file' and target_id = $2`, [agencyId, documentId]);
}
/** What this person may do with a file they can already see. */
export async function fileLevel(ctx, folders, doc) {
    if (administers(ctx) || (doc.owner_id ?? doc.created_by) === ctx.user.id)
        return 'manager';
    const own = myLevel(ctx, await fileGrants(ctx.agency.id, doc.id));
    const folder = folderAccess(ctx, folders, doc.folder_id);
    // Shared by itself or through a limited folder: exactly what was given. Otherwise the person's role decides.
    if (folder.limited)
        return highest([own, folder.granted]) ?? 'viewer';
    return own ?? folder.granted ?? 'editor';
}
export function assertLevel(have, need, what) {
    if (!atLeast(have, need))
        throw forbidden(`You have ${have ? `${have} access` : 'no access'} to ${what}. ${need === 'manager' ? 'Sharing' : 'This'} needs ${need} access.`);
}
