// Pipeline Multimodal de Baixa Latência para a Gemini Live API (Navegador)
// - Captura de microfone via AudioWorklet (PCM 16-bit little-endian, 16 kHz, mono) fora da thread principal (RF04 / RNF01)
// - Reprodução contínua sem engasgos de áudio PCM 24 kHz com corte imediato em Barge-in (RF04 / RF05)
// - Compartilhamento de tela sob demanda (getDisplayMedia) com compressão JPEG e detecção perceptual de mudança (RF06)

const WORKLET_SOURCE = `
class Pcm16kCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.targetRate = 16000;
    this.chunkSamples = 640; // 40ms @ 16kHz -> latência < 1000ms (RNF01)
    this.outBuf = new Int16Array(this.chunkSamples);
    this.outIdx = 0;
    this.readPos = 0;
    this.sumSq = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0] || !input[0].length) return true;
    const ch = input[0];
    const ratio = sampleRate / this.targetRate;

    if (Math.abs(ratio - 1) < 0.001) {
      for (let i = 0; i < ch.length; i++) {
        const s = Math.max(-1, Math.min(1, ch[i]));
        this.sumSq += s * s;
        this.outBuf[this.outIdx++] = s < 0 ? s * 0x8000 : s * 0x7fff;
        if (this.outIdx >= this.chunkSamples) this.flush();
      }
    } else {
      // Reamostragem linear para 16 kHz quando o hardware opera em 44.1 kHz / 48 kHz (Safari / macOS / mobile)
      let pos = this.readPos;
      while (pos < ch.length) {
        const idx = Math.floor(pos);
        const frac = pos - idx;
        const s0 = ch[idx];
        const s1 = idx + 1 < ch.length ? ch[idx + 1] : s0;
        const sample = Math.max(-1, Math.min(1, s0 + (s1 - s0) * frac));
        this.sumSq += sample * sample;
        this.outBuf[this.outIdx++] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
        if (this.outIdx >= this.chunkSamples) this.flush();
        pos += ratio;
      }
      this.readPos = pos - ch.length;
    }
    return true;
  }

  flush() {
    const rms = Math.sqrt(this.sumSq / this.chunkSamples);
    const packet = this.outBuf.slice(0);
    this.port.postMessage({ pcmBuffer: packet.buffer, rms }, [packet.buffer]);
    this.outIdx = 0;
    this.sumSq = 0;
  }
}
registerProcessor('pcm-16k-capture', Pcm16kCaptureProcessor);
`;

export function bytesToBase64(uint8) {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < uint8.length; i += step) {
    const sub = uint8.subarray(i, i + step);
    binary += String.fromCharCode.apply(null, sub);
  }
  return btoa(binary);
}

export function base64ToInt16(base64) {
  const bin = atob(base64);
  const len = bin.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
  return new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
}

function getAudioContextClass() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) {
    throw new Error('Seu navegador não suporta Web Audio API. Utilize Chrome, Edge ou Safari atualizado.');
  }
  return Ctx;
}

// ---------------------------------------------------------------------------
// 1. Captura de Microfone em Tempo Real (PCM 16-bit, 16 kHz, mono)
// ---------------------------------------------------------------------------
export async function createMicCapture({ onChunk, onVolume, onError } = {}) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Captura de microfone indisponível neste navegador ou conexão não segura (HTTPS).');
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      sampleRate: { ideal: 16000 },
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });

  const AudioCtx = getAudioContextClass();
  let audioCtx;
  try {
    audioCtx = new AudioCtx({ sampleRate: 16000 });
  } catch {
    audioCtx = new AudioCtx();
  }
  if (audioCtx.state === 'suspended') {
    await audioCtx.resume();
  }

  const source = audioCtx.createMediaStreamSource(stream);
  let muted = false;
  let stopped = false;
  let workletNode = null;
  let fallbackNode = null;
  let blobUrl = null;

  const handlePcm = (buffer, rms) => {
    if (stopped) return;
    if (muted) {
      onVolume?.(0);
      return;
    }
    onVolume?.(Math.min(1, rms * 4.5));
    const uint8 = new Uint8Array(buffer);
    const base64 = bytesToBase64(uint8);
    const durationSec = uint8.byteLength / 2 / 16000;
    onChunk?.(base64, { rms, durationSec });
  };

  if (audioCtx.audioWorklet) {
    try {
      const blob = new Blob([WORKLET_SOURCE], { type: 'application/javascript' });
      blobUrl = URL.createObjectURL(blob);
      await audioCtx.audioWorklet.addModule(blobUrl);
      workletNode = new AudioWorkletNode(audioCtx, 'pcm-16k-capture');
      workletNode.port.onmessage = (ev) => {
        if (ev.data?.pcmBuffer) handlePcm(ev.data.pcmBuffer, ev.data.rms || 0);
      };
      // Conecta em ganho zero apenas para manter o grafo ativo em todos os navegadores (Safari/Chromium)
      const silentGain = audioCtx.createGain();
      silentGain.gain.value = 0;
      source.connect(workletNode);
      workletNode.connect(silentGain);
      silentGain.connect(audioCtx.destination);
    } catch (err) {
      if (blobUrl) {
        URL.revokeObjectURL(blobUrl);
        blobUrl = null;
      }
      workletNode = null;
      console.warn('[liveMedia] Fallback de AudioWorklet ativado:', err?.message);
    }
  }

  // Fallback seguro caso WebView móvel bloqueie Blob AudioWorklet (RNF03)
  if (!workletNode) {
    const bufSize = 2048;
    fallbackNode = audioCtx.createScriptProcessor(bufSize, 1, 1);
    const ratio = audioCtx.sampleRate / 16000;
    fallbackNode.onaudioprocess = (e) => {
      if (stopped || muted) {
        onVolume?.(0);
        return;
      }
      const ch = e.inputBuffer.getChannelData(0);
      const outLen = Math.floor(ch.length / ratio);
      const pcm = new Int16Array(outLen);
      let sumSq = 0;
      for (let i = 0; i < outLen; i++) {
        const s = Math.max(-1, Math.min(1, ch[Math.min(ch.length - 1, Math.floor(i * ratio))]));
        sumSq += s * s;
        pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
      }
      handlePcm(pcm.buffer, Math.sqrt(sumSq / Math.max(1, outLen)));
    };
    const silentGain = audioCtx.createGain();
    silentGain.gain.value = 0;
    source.connect(fallbackNode);
    fallbackNode.connect(silentGain);
    silentGain.connect(audioCtx.destination);
  }

  stream.getAudioTracks().forEach((track) => {
    track.onended = () => {
      if (!stopped) onError?.(new Error('O microfone foi desconectado pelo sistema.'));
    };
  });

  return {
    setMuted(nextMuted) {
      muted = Boolean(nextMuted);
      if (muted) onVolume?.(0);
    },
    isMuted() {
      return muted;
    },
    async stop() {
      if (stopped) return;
      stopped = true;
      onVolume?.(0);
      try { workletNode?.disconnect(); } catch { /* ignore */ }
      try { fallbackNode?.disconnect(); } catch { /* ignore */ }
      try { source.disconnect(); } catch { /* ignore */ }
      if (blobUrl) URL.revokeObjectURL(blobUrl);
      stream.getTracks().forEach((t) => t.stop());
      try { await audioCtx.close(); } catch { /* ignore */ }
    },
  };
}

// ---------------------------------------------------------------------------
// 2. Reprodutor de Áudio PCM 24 kHz de Baixa Latência com Barge-in (RF04 / RF05)
// ---------------------------------------------------------------------------
export function createPcmPlayer({ onSpeakingChange } = {}) {
  const AudioCtx = getAudioContextClass();
  let audioCtx;
  try {
    audioCtx = new AudioCtx({ sampleRate: 24000 });
  } catch {
    audioCtx = new AudioCtx();
  }

  const activeSources = new Set();
  let nextPlayTime = 0;
  let speaking = false;
  let destroyed = false;

  const setSpeaking = (val) => {
    if (speaking !== val) {
      speaking = val;
      onSpeakingChange?.(val);
    }
  };

  return {
    async resume() {
      if (!destroyed && audioCtx.state === 'suspended') {
        await audioCtx.resume();
      }
    },
    enqueueBase64Pcm(base64Data) {
      if (destroyed || !base64Data) return 0;
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }

      const int16 = base64ToInt16(base64Data);
      if (!int16.length) return 0;

      const float32 = new Float32Array(int16.length);
      for (let i = 0; i < int16.length; i++) {
        float32[i] = int16[i] / 32768;
      }

      const buffer = audioCtx.createBuffer(1, float32.length, 24000);
      buffer.copyToChannel(float32, 0);

      const src = audioCtx.createBufferSource();
      src.buffer = buffer;
      src.connect(audioCtx.destination);

      const now = audioCtx.currentTime;
      const startAt = Math.max(now + 0.012, nextPlayTime);
      nextPlayTime = startAt + buffer.duration;

      activeSources.add(src);
      setSpeaking(true);

      src.onended = () => {
        activeSources.delete(src);
        if (activeSources.size === 0 && !destroyed) {
          setSpeaking(false);
        }
      };

      src.start(startAt);
      return buffer.duration;
    },
    /** Interrompe imediatamente toda reprodução local (Barge-in RF05). */
    interrupt() {
      for (const src of activeSources) {
        try { src.onended = null; src.stop(0); } catch { /* ignore */ }
        try { src.disconnect(); } catch { /* ignore */ }
      }
      activeSources.clear();
      nextPlayTime = audioCtx ? audioCtx.currentTime : 0;
      setSpeaking(false);
    },
    isPlaying() {
      return activeSources.size > 0;
    },
    async destroy() {
      if (destroyed) return;
      destroyed = true;
      this.interrupt();
      try { await audioCtx.close(); } catch { /* ignore */ }
    },
  };
}

// ---------------------------------------------------------------------------
// 3. Compartilhamento de Tela Sob Demanda com Compressão JPEG e Diff Perceptual (RF06)
// ---------------------------------------------------------------------------
export function isScreenShareSupported() {
  return Boolean(navigator.mediaDevices?.getDisplayMedia);
}

export async function createScreenCapture({ onFrame, onEnded, maxWidth = 1024, quality = 0.72 } = {}) {
  if (!isScreenShareSupported()) {
    throw new Error('Compartilhamento de tela não é suportado neste dispositivo/navegador.');
  }

  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: {
      width: { ideal: 1280, max: 1600 },
      height: { ideal: 720, max: 1000 },
      frameRate: { ideal: 2, max: 5 },
    },
    audio: false,
  });

  const video = document.createElement('video');
  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  await video.play();

  const mainCanvas = document.createElement('canvas');
  const mainCtx = mainCanvas.getContext('2d', { willReadFrequently: false });

  // Mini canvas 32x18 para detectar alterações visuais significativas economizando banda e tokens (RF06)
  const diffW = 32;
  const diffH = 18;
  const diffCanvas = document.createElement('canvas');
  diffCanvas.width = diffW;
  diffCanvas.height = diffH;
  const diffCtx = diffCanvas.getContext('2d', { willReadFrequently: true });

  let prevLuma = null;
  let lastSentAt = 0;
  let stopped = false;

  const captureTick = () => {
    if (stopped || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;

    diffCtx.drawImage(video, 0, 0, diffW, diffH);
    const rgba = diffCtx.getImageData(0, 0, diffW, diffH).data;
    const currLuma = new Uint8Array(diffW * diffH);
    let diffSum = 0;

    for (let i = 0, p = 0; i < rgba.length; i += 4, p++) {
      const y = (rgba[i] * 77 + rgba[i + 1] * 150 + rgba[i + 2] * 29) >> 8;
      currLuma[p] = y;
      if (prevLuma) diffSum += Math.abs(y - prevLuma[p]);
    }

    const avgDelta = prevLuma ? diffSum / currLuma.length : 999;
    const elapsedSinceLast = Date.now() - lastSentAt;
    // Envia até 1 FPS quando há mudança na tela (>= 2.8 de delta médio de luminância)
    // ou a cada 6s como heartbeat visual caso a tela permaneça estática em uma questão longa
    const shouldSend = !prevLuma || avgDelta >= 2.8 || elapsedSinceLast >= 6000;
    if (!shouldSend) return;

    prevLuma = currLuma;
    lastSentAt = Date.now();

    const scale = Math.min(1, maxWidth / video.videoWidth);
    const outW = Math.max(1, Math.round(video.videoWidth * scale));
    const outH = Math.max(1, Math.round(video.videoHeight * scale));
    if (mainCanvas.width !== outW || mainCanvas.height !== outH) {
      mainCanvas.width = outW;
      mainCanvas.height = outH;
    }

    mainCtx.drawImage(video, 0, 0, outW, outH);
    const dataUrl = mainCanvas.toDataURL('image/jpeg', quality);
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx > 0) {
      onFrame?.(dataUrl.slice(commaIdx + 1), { width: outW, height: outH, changed: avgDelta >= 2.8 });
    }
  };

  // Envia o frame inicial rapidamente e mantém cadência controlada de 1 FPS
  const initialTimer = setTimeout(captureTick, 250);
  const interval = setInterval(captureTick, 1000);

  const stopInternal = (triggerEnded = false) => {
    if (stopped) return;
    stopped = true;
    clearTimeout(initialTimer);
    clearInterval(interval);
    video.pause();
    video.srcObject = null;
    stream.getTracks().forEach((t) => t.stop());
    if (triggerEnded) onEnded?.();
  };

  stream.getVideoTracks().forEach((track) => {
    track.onended = () => stopInternal(true);
  });

  return {
    stream,
    stop() {
      stopInternal(false);
    },
  };
}
