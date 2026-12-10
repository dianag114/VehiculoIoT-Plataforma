import { audioTypes, voiceLimits } from './config.js';
import { microphoneHelp, microphonePolicyBlocked, speechError } from './microphone.js?v=diana-final-20261210';

export class AudioManager {
  #session;

  get active() { return Boolean(this.#session); }

  async start({ onTranscript, onElapsed, onLevel, onEnd, onError }) {
    if (this.active) return;
    if (microphonePolicyBlocked()) throw new Error(microphoneHelp.blocked);
    const SpeechRecognition = globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition;
    if (!SpeechRecognition) throw new Error('Este navegador requiere la prueba por texto.');

    const recognition = new SpeechRecognition();
    const session = { recognition, bytes: 0, transcript: false, onEnd };
    const current = () => session === this.#session;
    recognition.lang = 'es-MX';
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.onresult = event => {
      if (!current()) return;
      const transcript = Array.from(event.results)
        .filter(result => result.isFinal !== false && result[0]?.transcript)
        .map(result => result[0].transcript.trim()).filter(Boolean).join(' ');
      if (transcript) {
        session.transcript = true;
        onTranscript(transcript);
      }
    };
    recognition.onerror = event => {
      if (!current()) return;
      this.cancel();
      onError(speechError(event.error));
    };
    recognition.onend = () => {
      if (!current()) return;
      this.#clear();
      onEnd(session.transcript);
    };

    this.#session = session;
    try {
      const Record = globalThis.MediaRecorder;
      const devices = navigator.mediaDevices;
      const mimeType = Record && audioTypes.find(type => Record.isTypeSupported(type));
      const local = mimeType && devices?.getUserMedia && 'processLocally' in recognition &&
        typeof SpeechRecognition.available === 'function' && await Promise.race([
          SpeechRecognition.available({ langs: ['es-MX'], processLocally: true }).catch(() => ''),
          new Promise(resolve => { session.probe = setTimeout(resolve, 650); }),
        ]) === 'available';
      clearTimeout(session.probe);
      if (!current()) return false;
      const track = local ? await this.#capture(session, devices, Record, mimeType, onError) : undefined;
      if (!current()) return false;
      if (track) {
        recognition.processLocally = true;
        recognition.start(track);
      } else {
        recognition.start();
      }
      session.started = true;
    } catch (error) {
      if (!current()) return false;
      this.#clear();
      const message = {
        NotAllowedError: microphoneHelp.denied,
        NotFoundError: microphoneHelp.missing,
        NotReadableError: microphoneHelp.unavailable,
      }[error.name];
      if (message) throw new Error(message);
      throw error;
    }

    const start = performance.now();
    session.timer = setInterval(() => {
      if (!current()) return;
      onElapsed(Math.floor((performance.now() - start) / 1000));
      if (!session.analyser) return;
      session.analyser.getByteTimeDomainData(session.samples);
      const power = session.samples.reduce((sum, value) => sum + ((value - 128) / 128) ** 2, 0);
      onLevel(Math.sqrt(power / session.samples.length));
    }, 250);
    session.limit = setTimeout(() => this.finish(), voiceLimits.audioMs);
    return true;
  }

  async #capture(session, devices, Record, mimeType, onError) {
    const stream = await devices.getUserMedia({ audio: true });
    if (session !== this.#session) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    session.stream = stream;
    const track = stream.getAudioTracks()[0];
    if (!track) throw new Error(microphoneHelp.missing);
    const recorder = new Record(stream, { mimeType, audioBitsPerSecond: 48000 });
    session.recorder = recorder;
    const fail = message => {
      if (session !== this.#session) return;
      this.cancel();
      onError(message);
    };
    recorder.ondataavailable = ({ data }) => {
      if (session !== this.#session) return;
      session.bytes += data.size;
      if (session.bytes > voiceLimits.audioBytes) fail('La captura superó los 2 MiB.');
    };
    recorder.onerror = () => fail('No se pudo grabar el audio.');
    recorder.start(250);

    if (globalThis.AudioContext) {
      try {
        session.audio = new AudioContext();
        session.analyser = session.audio.createAnalyser();
        session.audio.createMediaStreamSource(stream).connect(session.analyser);
        session.samples = new Uint8Array(session.analyser.fftSize);
        void session.audio.resume().catch(() => {});
      } catch {
        session.analyser = undefined;
      }
    }
    return track;
  }

  finish() {
    const session = this.#session;
    if (!session?.started || session.finishing) return;
    session.finishing = true;
    clearInterval(session.timer);
    clearTimeout(session.limit);
    if (session.recorder && session.recorder.state !== 'inactive') session.recorder.stop();
    session.finishDeadline = setTimeout(() => {
      if (session !== this.#session) return;
      this.cancel();
      session.onEnd(session.transcript);
    }, 750);
    session.recognition.stop();
  }

  cancel() {
    const session = this.#clear();
    if (session?.started) session.recognition.abort();
  }

  #clear() {
    const session = this.#session;
    if (!session) return;
    this.#session = undefined;
    clearInterval(session.timer);
    clearTimeout(session.limit);
    clearTimeout(session.finishDeadline);
    if (session.recorder && session.recorder.state !== 'inactive') session.recorder.stop();
    for (const track of session.stream?.getTracks() ?? []) track.stop();
    if (session.audio) void session.audio.close().catch(() => {});
    return session;
  }
}
