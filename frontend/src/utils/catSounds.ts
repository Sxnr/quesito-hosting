// Sonidos del Quesi-Cat hechos con WebAudio (sin archivos).
// Solo suenan si la persona los activó en Ajustes.

let ctx: AudioContext | null = null
const ac = () => {
  if (!ctx) {
    const C = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!C) return null
    ctx = new C()
  }
  if (ctx.state === 'suspended') void ctx.resume()
  return ctx
}

function tone(freqs: [number, number][], dur: number, type: OscillatorType = 'sine', vol = 0.12, delay = 0) {
  const a = ac(); if (!a) return
  const t0 = a.currentTime + delay
  const o = a.createOscillator(); const g = a.createGain()
  o.type = type
  o.frequency.setValueAtTime(freqs[0][1], t0)
  for (const [at, f] of freqs.slice(1)) o.frequency.exponentialRampToValueAtTime(f, t0 + at * dur)
  g.gain.setValueAtTime(0.0001, t0)
  g.gain.exponentialRampToValueAtTime(vol, t0 + 0.03)
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)
  o.connect(g).connect(a.destination)
  o.start(t0); o.stop(t0 + dur + 0.02)
}

export type CatSound = 'meow' | 'alert' | 'happy' | 'party' | 'tour'

export function playCat(s: CatSound) {
  try {
    switch (s) {
      case 'meow':  tone([[0, 520], [0.35, 820], [1, 430]], 0.42, 'triangle', 0.09); break
      case 'alert': tone([[0, 880], [1, 660]], 0.18, 'square', 0.05); tone([[0, 880], [1, 660]], 0.18, 'square', 0.05, 0.22); break
      case 'happy': [660, 830, 990].forEach((f, i) => tone([[0, f], [1, f]], 0.16, 'sine', 0.08, i * 0.1)); break
      case 'party': [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone([[0, f], [1, f]], 0.14, 'triangle', 0.08, i * 0.09)); break
      case 'tour':  tone([[0, 740], [1, 990]], 0.15, 'sine', 0.06); break
    }
  } catch { /* sin audio */ }
}
