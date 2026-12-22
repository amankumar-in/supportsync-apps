// Speech to text for video visits: a transcript of a recording, and live captions. Both exist to help write the visit
// note. No speech-to-text service is connected: sending a member's voice to one needs a signed agreement with that
// service. Until then the only source is a simulator, which produces clearly marked test text that does NOT come from
// what was said, and which works only for an agency that holds no real members.
import type { AgencyRow } from '../../lib/context.js';
import { isFictionalOnly } from '../platform-console/tenant-info.js';
import type { VisitSettings } from './settings.js';

export interface Segment { at: number; speaker: string; text: string }
export interface SpeechAdapter {
  key: string; label: string; test: boolean;
  transcribe(audio: Buffer, mime: string, seconds: number | null): Promise<Segment[]>;
}

const SIMULATED = 'Simulated transcript. No speech-to-text service is connected, so this text does not come from the recording.';
export const simulator: SpeechAdapter = {
  key: 'simulator', label: 'Simulator (test text)', test: true,
  transcribe: async (_audio, _mime, seconds) => [
    { at: 0, speaker: 'Simulator', text: SIMULATED },
    { at: Math.min(5, seconds ?? 5), speaker: 'Simulator', text: `The recording is ${seconds ?? 0} seconds long. Connect a speech-to-text service to get its words.` },
  ],
};

let real: SpeechAdapter | null = null;
/** Where a real service is plugged in once the agency has an agreement with one. */
export const setSpeechAdapter = (adapter: SpeechAdapter | null) => { real = adapter; };

/** The adapter this agency may use right now, or null. The simulator is refused for an agency with real members. */
export function speechAdapter(agency: AgencyRow, settings: VisitSettings): SpeechAdapter | null {
  if (real) return real;
  return settings.speechToText === 'simulator' && isFictionalOnly(agency) ? simulator : null;
}
export const speechStatus = (agency: AgencyRow, settings: VisitSettings) => { const a = speechAdapter(agency, settings); return a ? { connected: true, test: a.test, label: a.label } : { connected: false, test: false, label: 'Not connected' }; };

/** A source of live captions. With the simulator these are numbered test lines, not what anyone said. */
export function captionSource(agency: AgencyRow, settings: VisitSettings): { label: string; test: boolean; line: (n: number) => string } | null {
  const a = speechAdapter(agency, settings);
  if (!a) return null;
  return { label: a.test ? 'Test caption' : 'Caption', test: a.test, line: (n) => (a.test ? `Test caption ${n}. No speech-to-text service is connected.` : '') };
}
