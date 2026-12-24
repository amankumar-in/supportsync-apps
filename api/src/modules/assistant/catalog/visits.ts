// Assistant catalog: video visit routes (/api/visits).
import { FILE, card, route, skip } from '../catalog.js';


route('GET /api/visits/queue', 'list_video_visit_queue', 'List the video visit queue', 'read', 'Lists video visits coming up and people waiting.');
route('GET /api/visits/history', 'list_video_visit_history', 'List past video visits', 'read', 'Lists past visit sessions.', { fields: { member: 'member id', staff: 'user id', outcome: 'visit outcome', note: 'note status' } });
route('GET /api/visits/:id', 'get_video_visit', 'Get a video visit', 'read', 'Returns one visit with its checks, people and log. id: the visit.');
route('POST /api/visits/for-event', 'open_visit_for_appointment', 'Set up a visit for an appointment', 'change', 'Opens or finds the video visit of an appointment.', { fields: { event: 'appointment id or occurrence id' } });
route('POST /api/visits/:id/invite', 'send_video_visit_invite', 'Send the video visit link', 'final', 'Sends the member the visit link by text or email. id: the visit.', { contacts: true, fields: { channel: 'sms or email' } });
route('POST /api/visits/:id/invite-staff', 'invite_staff_to_visit', 'Invite a colleague to a visit', 'change', 'Invites a staff member to the visit. id: the visit.', { fields: { user_id: 'user id of the colleague' } });
route('POST /api/visits/:id/staff-notes', 'save_visit_staff_notes', 'Save staff notes on a visit', 'change', 'Saves the staff-only notes of a visit. id: the visit.');
route('POST /api/visits/:id/checks', 'record_visit_checks', 'Record visit start checks', 'final', 'Records identity, location, callback number and consent as confirmed in a telehealth visit. Only record what staff confirmed. id: the visit.');
route('POST /api/visits/:id/modality', 'set_visit_modality', 'Set video or audio only', 'change', 'Records whether the visit is video or audio only. id: the visit.');
route('POST /api/visits/:id/lock', 'lock_video_visit', 'Lock or unlock a visit room', 'change', 'Locks or unlocks the room to new people. id: the visit.');
route('POST /api/visits/:id/fallback', 'record_visit_fallback', 'Record a connection fallback', 'change', 'Records what was done when the connection failed. id: the visit.', { fields: { what: 'called_callback_number, resent_link or other' } });
route('POST /api/visits/:id/outcome', 'record_visit_outcome', 'Record how a visit ended', 'change', 'Sets the visit outcome, ends the visit and updates the appointment; changing an outcome needs a reason. id: the visit.', { fields: { outcome: 'how it ended' } });
route('POST /api/visits/:id/log/corrections', 'correct_visit_log', 'Correct the visit log', 'final', 'Adds a permanent correction to one entry of the visit log. id: the visit.', { fields: { entryId: 'number of the log entry' } });
route('POST /api/visits/:id/note', 'start_video_visit_note', 'Start a note from a visit', 'draft', 'Opens or creates the draft note for a visit. id: the visit.');
route('GET /api/visits/:id/recordings', 'list_visit_recordings', 'List visit recordings', 'read', 'Lists recordings and transcripts of a visit. id: the visit.');
route('POST /api/visits/:id/recordings/:rid/transcribe', 'transcribe_visit_recording', 'Transcribe a recording', 'change', 'Asks the agency\'s speech service to transcribe a recording. id: the visit. rid: the recording.');
route('POST /api/visits/:id/recordings/:rid/to-note', 'put_transcript_in_note', 'Put a transcript into a note', 'draft', 'Copies a recording\'s transcript into the visit\'s draft note. id: the visit. rid: the recording.');
route('POST /api/visits/:id/recordings/:rid/delete', 'delete_visit_recording', 'Delete a visit recording', 'final', 'Deletes a recording, its sound only or its transcript only, with a reason. id: the visit. rid: the recording.', { fields: { part: 'all, audio or transcript' } });
route('GET /api/visits/:id/live-transcript', 'get_live_transcript', 'Get a visit\'s live transcript', 'read', 'Returns the live transcript of a visit. id: the visit.');
route('POST /api/visits/:id/live-transcript/to-note', 'put_live_transcript_in_note', 'Put the live transcript into a note', 'draft', 'Copies the live transcript into the visit\'s draft note. id: the visit.');
route('POST /api/visits/:id/live-transcript/delete', 'delete_live_transcript', 'Delete the live transcript', 'final', 'Deletes the live transcript, with a reason. id: the visit.');
route('GET /api/visits/settings', 'get_video_visit_settings', 'Get video visit settings', 'read', 'Returns video visit settings, wording and the media service in use.');
route('PATCH /api/visits/settings', 'update_video_visit_settings', 'Change video visit settings', 'final', 'Changes visit timing, features and the wording members see, including consent wording and its approval. Needs the permission to customize setup.', { fields: { consentText: 'English and Spanish wording', consentApprovedBy: 'who approved the wording' } });
route('GET /api/visits/speech-health', 'get_speech_service_health', 'Check the speech service', 'read', 'Says whether the transcription service is working.');
// What happens inside a live room: its connection, its files and pictures, and the recording while it runs. The room itself opens from the chat.
skip('live', 'GET /api/visits/live', 'POST /api/visits/:id/recordings', 'POST /api/visits/:id/snapshot', 'POST /api/visits/:id/whiteboard', 'POST /api/visits/seat/files', 'GET /api/visits/seat/files/:id', 'GET /api/visits/media/:id');
card('GET /api/visits/dictations/:id/audio', 'download_dictation', 'Download a dictation', 'The sound of a dictation. id: the dictation.', { does: 'file', button: 'Download' });
card('GET /api/visits/:id/recordings/:rid/audio', 'download_session_recording', 'Download a session recording', 'The sound of a recorded visit. id: the visit; rid: the recording.', { does: 'file', button: 'Download' });
card('GET /api/visits/:id/recordings/:rid/transcript', 'download_transcript', 'Download a transcript', 'id: the visit; rid: the recording; format: txt, docx or pdf.', { does: 'file', button: 'Download' });
card('POST /api/visits/:id/seat', 'join_video_visit', 'Join a video visit', 'Opens the room of a video visit. id: the visit.', { does: 'go', button: 'the video visit', page: '/visits/:id' });
card('POST /api/visits/:id/passcode', 'set_visit_passcode', 'Set the passcode of a video visit', 'The person types a passcode for the room, or leaves it empty for none. id: the visit.', { does: 'secret', button: 'Save passcode', asks: [{ key: 'code', label: 'Passcode (empty for none)', kind: 'secret', optional: true, clears: true }] });
card('POST /api/visits/:id/guest-links', 'make_visit_guest_link', 'Make a guest link for a video visit', 'A link for a guest, such as an interpreter or a family member. id: the visit; role: who they are.', { does: 'link', button: 'Make link', show: [{ key: 'url', label: 'Guest link', kind: 'link' }] });
card('POST /api/visits/dictations', 'add_dictation', 'Add a dictation', 'The person chooses a sound file, and it is written out. member, visit and template when known.', { does: 'upload', button: 'Add dictation', send: 'raw', asks: [FILE('Sound file', 'audio/*')], tell: ['id'] });
card('POST /api/visits/settings/media', 'upload_waiting_room_media', 'Upload a picture or video for the waiting room', 'The person chooses it. Then set it in the video visit settings with its id.', { does: 'upload', button: 'Upload', send: 'raw', asks: [FILE('Picture or video', 'image/*,video/*')], tell: ['id'] });
skip('webhook', 'POST /api/public/visit-call/:id/connect', 'POST /api/public/visit-call/:id/done', 'POST /api/public/visit-call/:id/status');
