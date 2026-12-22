// Assistant catalog: speech transcription worker (/api/speech).
import { route, skip } from '../catalog.js';

skip('called by the transcription worker', 'POST /api/speech/worker/next', 'POST /api/speech/worker/result/:id');
