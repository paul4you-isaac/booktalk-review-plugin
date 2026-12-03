const rate = 24000;

export async function audioContext() {
  const context = new AudioContext({ sampleRate: rate });
  try {
    await context.resume();
    if (context.sampleRate !== rate) throw new Error('이 브라우저에서는 24kHz 음성을 사용할 수 없습니다.');
    return context;
  } catch (error) {
    await context.close().catch(() => {});
    throw error;
  }
}

export async function capture(context) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('이 브라우저에서 마이크를 사용할 수 없습니다.');
  await context.resume();
  await context.audioWorklet.addModule('/pcm-worklet.js');
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  });
  let source, node;
  try {
    source = context.createMediaStreamSource(stream);
    node = new AudioWorkletNode(context, 'booktalk-capture');
    const chunks = [];
    let done;
    const finished = new Promise((resolve) => { done = resolve; });
    node.port.onmessage = ({ data }) => {
      if (data === 'complete') done();
      else chunks.push(data);
    };
    const silent = context.createGain();
    silent.gain.value = 0;
    source.connect(node).connect(silent).connect(context.destination);
    return {
      async stop() {
        source.disconnect();
        stream.getTracks().forEach((track) => track.stop());
        node.port.postMessage('flush');
        let timeout;
        try {
          await Promise.race([finished, new Promise((resolve) => { timeout = setTimeout(resolve, 1000); })]);
          return new Blob(chunks, { type: 'application/octet-stream' });
        } finally {
          clearTimeout(timeout);
          node.disconnect();
          silent.disconnect();
          node.port.close();
        }
      },
    };
  } catch (error) {
    stream.getTracks().forEach((track) => track.stop());
    source?.disconnect();
    node?.disconnect();
    throw error;
  }
}

export async function play(context, bytes) {
  await context.resume();
  const pcm = new Int16Array(bytes);
  if (!pcm.length) return;
  const audio = context.createBuffer(1, pcm.length, rate);
  const data = audio.getChannelData(0);
  for (let i = 0; i < pcm.length; i++) data[i] = pcm[i] / 32768;
  const source = context.createBufferSource();
  source.buffer = audio;
  source.connect(context.destination);
  await new Promise((resolve) => {
    source.onended = resolve;
    source.start();
  });
  source.disconnect();
}
