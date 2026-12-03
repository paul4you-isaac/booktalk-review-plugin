class BooktalkCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.samples = new Int16Array(4096);
    this.length = 0;
    this.port.onmessage = (event) => {
      if (event.data === 'flush') {
        this.emit();
        this.port.postMessage('complete');
      }
    };
  }

  emit() {
    if (this.length) {
      const output = this.samples.slice(0, this.length);
      this.port.postMessage(output.buffer, [output.buffer]);
    }
    this.length = 0;
  }

  process(inputs) {
    for (const sample of inputs[0]?.[0] ?? []) {
      this.samples[this.length++] = Math.max(-32768, Math.min(32767, Math.round(sample * 32768)));
      if (this.length === this.samples.length) this.emit();
    }
    return true;
  }
}
registerProcessor('booktalk-capture', BooktalkCapture);
