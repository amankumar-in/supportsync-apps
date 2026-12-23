// Wires the workflow, automation and approval engines into the record engine. Called once when the
// routes are registered (and by tests and scripts that run without the web server).
import { onRecordEvent } from '../../platform/engine.js';
import { installApprovalLocks } from './approvals.js';
import { handleAutomationEvent } from './automation.js';
import { actorOf, handleRecordEvent } from './runtime.js';
import { ensureWorkflowTables } from './store.js';
let started = false;
export async function initWorkflowModule() {
    if (started)
        return ensureWorkflowTables();
    started = true;
    onRecordEvent(async (event) => {
        // The tables are made on first use if they could not be made at start-up (for example before the first migration has run).
        try {
            await ensureWorkflowTables();
        }
        catch (error) {
            console.error('Workflow tables are not ready', error);
            return;
        }
        // Rules run first (they may assign an owner), then workflows look at the record as the rules left it.
        try {
            await handleAutomationEvent(event);
        }
        catch (error) {
            console.error('Automation failed', event.object, error);
        }
        try {
            await handleRecordEvent({ type: event.type, object: event.object, record: event.record, previous: event.previous, changes: event.changes, actor: actorOf(event.ctx), agencyId: event.ctx.agency.id });
        }
        catch (error) {
            console.error('Workflow failed', event.object, error);
        }
    });
    await ensureWorkflowTables();
    await installApprovalLocks();
}
