// Assistant catalog: task board routes (/api/tasks).
import { route, skip } from '../catalog.js';

route('POST /api/tasks/:id/follow', 'follow_task', 'Follow or unfollow a task', 'change', 'Starts or stops telling the current user about a task. id: the task.');
route('POST /api/tasks/:id/comments', 'add_task_comment', 'Comment on a task', 'change', 'Adds a comment to a task. id: the task.');
route('POST /api/tasks/:id/restore', 'restore_task', 'Restore a deleted task', 'change', 'Brings back a deleted task. id: the task.');
route('GET /api/tasks/deleted', 'list_deleted_tasks', 'List deleted tasks', 'read', 'Lists deleted tasks that can be restored.');
route('GET /api/tasks/my', 'get_my_task_board', 'Get my tasks by section', 'read', 'Returns the current user\'s tasks grouped in their own sections.', { fields: { show: 'incomplete, completed or all' } });
route('POST /api/tasks/my/sections', 'create_task_section', 'Add a section to my tasks', 'change', 'Adds a personal section to the current user\'s task board.');
route('PATCH /api/tasks/my/sections/:id', 'update_task_section', 'Rename or move a task section', 'change', 'Changes a personal section\'s name or position. id: the section.');
route('DELETE /api/tasks/my/sections/:id', 'delete_task_section', 'Delete a task section', 'change', 'Removes a personal section from the task board. id: the section.');
route('POST /api/tasks/my/place', 'move_task_to_section', 'Put a task in a section', 'change', 'Places a task in one of the current user\'s sections.', { fields: { taskId: 'id of the task', sectionId: 'id of the section' } });
route('GET /api/tasks/queues', 'list_task_queues', 'List team task queues', 'read', 'Lists tasks waiting in team queues.');
route('POST /api/tasks/take', 'take_tasks', 'Take tasks from a queue', 'change', 'Assigns queued tasks to the current user.', { fields: { ids: 'task ids' } });
route('GET /api/tasks/setup', 'get_task_settings', 'Get task settings', 'read', 'Returns task statuses, due days and which task types need a member.');
route('PUT /api/tasks/setup', 'update_task_settings', 'Change task settings', 'change', 'Changes task statuses, default due days, the usual priority of each task type and daily capacity. Needs the permission to customize setup.', { fields: { memberRequired: 'task types that must name a member' } });
route('GET /api/tasks/away', 'get_people_off', 'See who is off', 'read', 'The people who are off on a day, so that work is not given to them.', { fields: { on: 'YYYY-MM-DD, today when left out' } });
route('GET /api/tasks/workload', 'get_task_workload', 'Get task workload by person', 'read', 'Returns open, overdue and due tasks per person, the share of each day they fill, and the days people are off.', { fields: { scope: 'team for your team only', from: 'YYYY-MM-DD', days: '1 to 28' } });
route('POST /api/tasks/comments/:id/react', 'react_to_comment', 'React to a comment', 'change', 'Adds or takes back your reaction on a task comment. id: the comment.', { fields: { emoji: 'the reaction' } });
route('GET /api/tasks/subtask-counts', 'count_subtasks', 'Count subtasks', 'read', 'For each task with subtasks: how many are done and how many there are.');
route('PUT /api/tasks/:id/subtask-order', 'order_subtasks', 'Reorder subtasks', 'change', 'Puts the subtasks of a task in the order given. id: the task.', { fields: { ids: 'the subtask ids in order' } });
