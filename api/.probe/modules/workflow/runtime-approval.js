// Lets an approval decision answer the workflow decision that was waiting for it.
import { query } from '../../db/client.js';
import { actorOf, withInstance } from './runtime.js';
export async function answerFromApproval(ctx, processKey, object, recordId, approved, comment) {
    const instances = await query(`select id from wf_instance where agency_id = $1 and status = 'active' and subject_object = $2 and subject_id = $3`, [ctx.agency.id, object, recordId]);
    let answered = 0;
    for (const { id } of instances) {
        await withInstance(id, actorOf(ctx), async (run) => {
            for (const row of [...run.rows.values()]) {
                const def = run.def.steps.get(row.step_key);
                if (!def || def.completion.approval !== processKey || !['available', 'in_progress'].includes(row.status))
                    continue;
                const outcomes = def.next.filter((b) => b.kind !== 'reference' && b.label);
                const pick = approved
                    ? outcomes.find((b) => /^(yes|approve)/i.test(b.label)) ?? outcomes.find((b) => b.kind === 'flow')
                    : outcomes.find((b) => /^(no|return|reject|den)/i.test(b.label)) ?? outcomes.find((b) => b.kind === 'loop_back');
                if (!pick)
                    continue;
                await run.complete(row, def, { via: 'approval', outcome: pick.label, note: comment, actor: actorOf(ctx) });
                answered += 1;
            }
        });
    }
    return answered;
}
