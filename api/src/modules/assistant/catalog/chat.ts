// Assistant catalog: staff chat routes (/api/chat).
import { route } from '../catalog.js';

route('GET /api/chat/channels', 'list_chat_channels', 'List staff chat channels', 'read', 'Lists the chat channels and direct messages the user can see.', { fields: { archived: 'true to list the archived channels' } });
route('POST /api/chat/channels', 'create_chat_channel', 'Create a staff chat channel', 'final', 'Creates a channel, private or open, with its members.', { fields: { memberIds: 'staff user ids', teamId: 'id of the team', programId: 'id of the program' } });
route('POST /api/chat/direct', 'open_direct_chat', 'Open a direct chat', 'change', 'Opens or finds the direct chat with one or more staff.', { fields: { userIds: 'staff user ids' } });
route('PATCH /api/chat/channels/:id', 'update_chat_channel', 'Change a chat channel', 'final', 'Changes topic, archives, mutes, joins, leaves or adds and removes members. id: the channel.', { fields: { addMembers: 'staff user ids', removeMembers: 'staff user ids' } });
route('GET /api/chat/channels/:id/messages', 'list_chat_messages', 'Read a chat channel', 'read', 'Lists messages in a channel or one reply thread. id: the channel.', { fields: { around: 'id of a message to show with what was said before and after it', before: 'load messages older than this', parentId: 'id of the message whose replies to list' } });
route('POST /api/chat/channels/:id/messages', 'post_chat_message', 'Post a staff chat message', 'change', 'Posts a message or reply in a staff channel. To name a member write [[member:<id>]] in the body, never the name. @[everyone](everyone) tells everyone in it. id: the channel.', { fields: { parentId: 'id of the message replied to' } });
route('PATCH /api/chat/messages/:id', 'edit_chat_message', 'Edit, delete or react to chat', 'change', 'Edits or deletes your own message, or toggles a reaction on any. id: the message.', { fields: { react: 'emoji', restore: 'true to bring back a deleted message' } });
route('GET /api/chat/search', 'search_chat_messages', 'Search staff chat', 'read', 'Searches chat messages by words.', { fields: { q: 'search words' } });
route('POST /api/chat/channels/:id/read', 'mark_channel_read', 'Mark a channel as read', 'change', 'Marks a team chat channel as read for the signed-in person. id: the channel.');
