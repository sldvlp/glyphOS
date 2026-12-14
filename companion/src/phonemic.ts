// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The phone's own microphone, for Juno when the glasses are not at hand: what is said between
 * start() and stop(), as the glasses' microphone gives it (16 kHz, 16 bit, one channel), for the
 * same transcription.
 */
export class PhoneMic {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private node: ScriptProcessorNode | null = null;
  private chunks: Float32Array[] = [];
  get on(): boolean { return !!this.ctx; }

  async start(): Promise<void> {
    if (this.ctx) return;
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("no microphone here");
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    const ctx = new AudioContext();
    await ctx.resume().catch(() => {});
    const src = ctx.createMediaStreamSource(this.stream);
    const node = ctx.createScriptProcessor(4096, 1, 1);
    const mute = ctx.createGain();
    mute.gain.value = 0; // it has to lead somewhere to run; not to the speaker
    this.chunks = [];
    node.onaudioprocess = e => { this.chunks.push(new Float32Array(e.inputBuffer.getChannelData(0))); };
    src.connect(node);
    node.connect(mute);
    mute.connect(ctx.destination);
    this.ctx = ctx;
    this.node = node;
  }

  /** What was said, at 16 kHz; empty if nothing. */
  async stop(): Promise<Int16Array> {
    const ctx = this.ctx;
    if (!ctx) return new Int16Array(0);
    const rate = ctx.sampleRate;
    this.node?.disconnect();
    this.stream?.getTracks().forEach(t => t.stop());
    await ctx.close().catch(() => {});
    this.ctx = null; this.node = null; this.stream = null;
    const n = this.chunks.reduce((a, c) => a + c.length, 0);
    const all = new Float32Array(n);
    let at = 0;
    for (const c of this.chunks) { all.set(c, at); at += c.length; }
    this.chunks = [];
    // To 16 kHz: each sample the mean of what it covers (48 kHz: three of them).
    const step = rate / 16000, out = new Int16Array(Math.floor(n / step));
    for (let i = 0; i < out.length; i++) {
      const a = Math.floor(i * step), b = Math.max(a + 1, Math.floor((i + 1) * step));
      let sum = 0;
      for (let k = a; k < b; k++) sum += all[k];
      out[i] = Math.max(-32768, Math.min(32767, Math.round((sum / (b - a)) * 32767)));
    }
    return out;
  }
}
