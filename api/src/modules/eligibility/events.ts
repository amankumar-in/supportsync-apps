// What eligibility, authorizations and billing holds say on the shared event feed (ELIG-248). An event holds a record's ID and nothing about anybody. Heard from the
// saves themselves, so every way of recording says it: a check, a file, an entry by hand. The two reminders about an authorization publish where they are sent.
import { onRecordEvent } from '../../platform/engine.js';
import { publish } from '../developer/events.js';

const WAITING = ['pending', 'queued'];
onRecordEvent(async ({ type, ctx, object, record, previous, changes }) => {
  const say = (event: string) => publish(ctx.agency.id, event, { object, id: record.id });
  if (type !== 'created' && type !== 'updated') return;
  if (object === 'eligibility_check' && changes.status && !WAITING.includes(String(record.status))) return say('eligibility.recorded');
  if (object === 'coverage_change' && type === 'created') return say('coverage.change_found');
  if (object === 'authorization' && changes.status && ['approved', 'partial'].includes(String(record.status))) return say('authorization.recorded');
  // A charge is on hold when the hold has a reason; one that is only being checked has none yet.
  if (object === 'service_line') {
    const held = (r: typeof record | null) => Boolean(r && r.status === 'held' && r.hold_reason);
    if (held(record) && !held(previous)) return say('hold.opened');
    if (type === 'updated' && !held(record) && held(previous)) return say('hold.cleared');
  }
});
