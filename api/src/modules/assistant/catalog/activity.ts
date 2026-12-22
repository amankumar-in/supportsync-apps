// Assistant catalog: timeline entries (/api/activity).
import { route, skip } from '../catalog.js';

route('PATCH /api/activity/:id', 'update_timeline_entry', 'Change a timeline entry', 'change', 'Edits your own timeline entry, or pins any entry. id: the entry.', { fields: { meta: 'extra details of the entry', occurredAt: 'when it happened' } });
route('DELETE /api/activity/:id', 'delete_timeline_entry', 'Delete a timeline entry', 'change', 'Removes a timeline entry you wrote (or any, for people who manage users). id: the entry.');
