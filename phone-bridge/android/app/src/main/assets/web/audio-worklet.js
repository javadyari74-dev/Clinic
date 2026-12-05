// Runs on the audio thread. Converts between the device rate and 8 kHz telephone audio.

class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 8000;
    this.pos = 0;          // fractional read position into the incoming stream
    this.acc = 0; this.n = 0;
    this.frame = new Int16Array(160);
    this.fi = 0;
    this.alive = true;
    this.port.onmessage = (e) => { if (e.data === 'stop') this.alive = false; };
  }
  process(inputs) {
    if (!this.alive) return false;
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      // Box-filter average over each 1/8000 s window: simple anti-aliasing + decimation.
      this.acc += ch[i]; this.n++;
      this.pos += 1;
      if (this.pos >= this.ratio) {
        this.pos -= this.ratio;
        const v = Math.max(-1, Math.min(1, this.acc / this.n));
        this.acc = 0; this.n = 0;
        this.frame[this.fi++] = v * 32767;
        if (this.fi === 160) {
          this.port.postMessage(this.frame.slice(0));
          this.fi = 0;
        }
      }
    }
    return true;
  }
}

class PlayerProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.step = 8000 / sampleRate;
    this.buf = new Float32Array(8000 * 2); // 2 s ring buffer at 8 kHz
    this.w = 0; this.r = 0; this.started = false;
    this.alive = true;
    this.port.onmessage = (e) => {
      if (e.data === 'stop') { this.alive = false; return; }
      const pcm = e.data; // Int16Array at 8 kHz
      for (let i = 0; i < pcm.length; i++) {
        this.buf[this.w % this.buf.length] = pcm[i] / 32768;
        this.w++;
      }
      // Keep latency bounded: if more than 400 ms queued, skip ahead to ~120 ms.
      if (this.w - this.r > 3200) this.r = this.w - 960;
    };
  }
  available() { return this.w - this.r; }
  process(_inputs, outputs) {
    if (!this.alive) return false;
    const out = outputs[0][0];
    if (!this.started && this.available() >= 480) this.started = true; // 60 ms jitter buffer
    for (let i = 0; i < out.length; i++) {
      if (!this.started || this.available() < 2) { out[i] = 0; this.started = false; continue; }
      const idx = Math.floor(this.r);
      const frac = this.r - idx;
      const a = this.buf[idx % this.buf.length], b = this.buf[(idx + 1) % this.buf.length];
      out[i] = a + (b - a) * frac;
      this.r += this.step;
    }
    for (let c = 1; c < outputs[0].length; c++) outputs[0][c].set(out);
    return true;
  }
}

registerProcessor('capture', CaptureProcessor);
registerProcessor('player', PlayerProcessor);
