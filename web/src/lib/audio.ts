/**
 * Conversion d'un enregistrement du navigateur (WebM/Opus sous Chrome, MP4 sous Safari…) en WAV mono 16 kHz, 16 bits :
 * un format qu'accepte l'API Gemini pour l'audio, quel que soit le navigateur, et qui garde la voix intacte.
 */
export interface WavResult { blob: Blob; peak: number; seconds: number }

export async function blobToWav16k(blob: Blob): Promise<WavResult> {
  const Ctx: typeof AudioContext = (window as any).AudioContext ?? (window as any).webkitAudioContext;
  const ctx = new Ctx();
  try {
    const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
    const rate = 16000;
    const frames = Math.max(1, Math.ceil(decoded.duration * rate));
    const off = new OfflineAudioContext(1, frames, rate);
    const src = off.createBufferSource();
    src.buffer = decoded; // le rééchantillonnage et le mixage en mono sont faits par le navigateur
    src.connect(off.destination);
    src.start();
    const pcm = (await off.startRendering()).getChannelData(0);
    let peak = 0;
    const out = new DataView(new ArrayBuffer(44 + pcm.length * 2));
    const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i)); };
    str(0, 'RIFF'); out.setUint32(4, 36 + pcm.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
    out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true);
    out.setUint32(24, rate, true); out.setUint32(28, rate * 2, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true);
    str(36, 'data'); out.setUint32(40, pcm.length * 2, true);
    for (let i = 0; i < pcm.length; i++) {
      const v = Math.max(-1, Math.min(1, pcm[i]));
      if (Math.abs(v) > peak) peak = Math.abs(v);
      out.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true);
    }
    return { blob: new Blob([out.buffer], { type: 'audio/wav' }), peak, seconds: decoded.duration };
  } finally {
    void ctx.close();
  }
}
