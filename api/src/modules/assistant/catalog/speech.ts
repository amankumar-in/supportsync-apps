// Assistant catalog: speech transcription worker (/api/speech).
import { skip } from '../catalog.js';
skip('worker', 'POST /api/speech/worker/next', 'POST /api/speech/worker/result/:id');
