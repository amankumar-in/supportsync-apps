// Runs on the audio thread during a video visit with captions on. It turns the microphone's sound into 16 kHz mono
// 16-bit blocks of a tenth of a second and posts each with its loudness. Deciding where speech starts and ends, and
// sending it, happens on the page (speechCapture.ts).
class SpeechCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.step = sampleRate / 16000; // input samples per output sample
    this.position = 0;
    this.block = new Int16Array(1600);
    this.filled = 0;
    this.energy = 0;
  }

  process(inputs) {
    const input = inputs[0] && inputs[0][0];
    if (!input) return true;
    while (this.position < input.length) {
      const index = Math.floor(this.position);
      const next = Math.min(index + 1, input.length - 1);
      const sample = input[index] + (input[next] - input[index]) * (this.position - index);
      const clipped = Math.max(-1, Math.min(1, sample));
      this.block[this.filled++] = clipped * 32767;
      this.energy += clipped * clipped;
      if (this.filled === this.block.length) {
        const out = this.block.slice();
        this.port.postMessage({ pcm: out.buffer, rms: Math.sqrt(this.energy / out.length) }, [out.buffer]);
        this.filled = 0;
        this.energy = 0;
      }
      this.position += this.step;
    }
    this.position -= input.length;
    return true;
  }
}
registerProcessor('speech-capture', SpeechCapture);
