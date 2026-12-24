// Live captions: this device listens to its own microphone, finds each stretch of speech, and hands it over as
// 16 kHz mono 16-bit sound. Because every device sends only its own speech, each caption line has a name. Nothing is
// captured unless captions are on for the visit, and a muted microphone gives silence, which is never sent.

// The audio thread posts blocks of a tenth of a second.
const PRE_ROLL_BLOCKS = 3;      // sound kept from just before speech starts, so the first word is whole
const END_SILENCE_BLOCKS = 7;   // 0.7 s of quiet ends a stretch
const MIN_SPEECH_BLOCKS = 4;    // shorter than 0.4 s of speech is a cough or a click
const MAX_BLOCKS = 100;         // a stretch is cut at 10 s so captions keep up with someone who talks at length
const FLOOR_RMS = 0.012;

export interface SpeechCapture { stop: () => void; /** Hands over what was being said, and then stops. */ finish: () => void }

/** Starts listening. Resolves to null when this browser cannot do it; the visit goes on without this device's captions. */
export async function startSpeechCapture(stream: MediaStream, onSpeech: (pcm: ArrayBuffer) => void): Promise<SpeechCapture | null> {
  const track = stream.getAudioTracks()[0];
  if (!track || typeof AudioWorkletNode === 'undefined') return null;
  let context: AudioContext;
  try { context = new AudioContext({ sampleRate: 16000 }); } catch { context = new AudioContext(); }
  try {
    await context.audioWorklet.addModule('/worklets/speech-capture.js');
  } catch {
    void context.close();
    return null;
  }
  const source = context.createMediaStreamSource(new MediaStream([track]));
  const node = new AudioWorkletNode(context, 'speech-capture', { numberOfInputs: 1, numberOfOutputs: 0 });
  source.connect(node);

  let noise = FLOOR_RMS / 3;
  const before: Int16Array[] = [];
  let current: Int16Array[] | null = null;
  let spoken = 0;
  let quiet = 0;

  const flush = () => {
    const blocks = current;
    current = null;
    if (!blocks || spoken < MIN_SPEECH_BLOCKS) { spoken = 0; quiet = 0; return; }
    spoken = 0; quiet = 0;
    const out = new Int16Array(blocks.reduce((n, b) => n + b.length, 0));
    let at = 0;
    for (const b of blocks) { out.set(b, at); at += b.length; }
    onSpeech(out.buffer);
  };

  node.port.onmessage = (event: MessageEvent<{ pcm: ArrayBuffer; rms: number }>) => {
    const block = new Int16Array(event.data.pcm);
    const rms = event.data.rms;
    const loud = rms > Math.max(FLOOR_RMS, noise * 3);
    // The room's own hum is learned from the quiet blocks, so a fan or traffic is not taken for speech.
    if (!loud) noise = noise * 0.95 + rms * 0.05;
    if (current) {
      current.push(block);
      if (loud) { spoken += 1; quiet = 0; } else { quiet += 1; }
      if (quiet >= END_SILENCE_BLOCKS || current.length >= MAX_BLOCKS) flush();
    } else if (loud) {
      current = [...before, block];
      spoken = 1; quiet = 0;
    }
    before.push(block);
    if (before.length > PRE_ROLL_BLOCKS) before.shift();
  };
  if (context.state === 'suspended') void context.resume().catch(() => undefined);

  const stop = () => {
    node.port.onmessage = null;
    try { source.disconnect(); node.disconnect(); } catch { /* already gone */ }
    void context.close().catch(() => undefined);
  };
  return { stop, finish: () => { flush(); stop(); } };
}


