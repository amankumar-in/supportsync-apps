/** Two short notes, made in the browser. A browser that has not been clicked in yet stays silent. */
export function playTone(): void {
  try {
    const sound = new AudioContext(); if (sound.state === 'suspended') { void sound.close(); return; } const at = sound.currentTime;
    [660, 880].forEach((pitch, i) => { const note = sound.createOscillator(); const loud = sound.createGain(); note.frequency.value = pitch; loud.gain.setValueAtTime(0.0001, at + i * 0.12); loud.gain.exponentialRampToValueAtTime(0.08, at + i * 0.12 + 0.02); loud.gain.exponentialRampToValueAtTime(0.0001, at + i * 0.12 + 0.2); note.connect(loud).connect(sound.destination); note.start(at + i * 0.12); note.stop(at + i * 0.12 + 0.22); });
    window.setTimeout(() => void sound.close(), 800);
  } catch { /* no sound on this device */ }
}
