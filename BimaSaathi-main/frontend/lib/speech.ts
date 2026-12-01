// F13: browser text-to-speech (speechSynthesis). Free, no backend, works offline once voices exist.
// If the device has no voice for the language we do NOT speak with a wrong voice:
// the UI shows the text and a short notice instead (spec section 2).
import { API_BASE } from './api';
import { localeOf, type LangCode } from './i18n';

export const speechSupported = (): boolean =>
  typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;

const speakingUtterances: SpeechSynthesisUtterance[] = [];
let speechGeneration = 0;

/** Voices load asynchronously on most browsers; wait briefly for them. */
function loadVoices(timeoutMs = 1500): Promise<SpeechSynthesisVoice[]> {
  return new Promise((resolve) => {
    const synth = window.speechSynthesis;
    const now = synth.getVoices();
    if (now.length > 0) return resolve(now);
    const done = () => {
      synth.removeEventListener('voiceschanged', done);
      clearTimeout(timer);
      resolve(synth.getVoices());
    };
    const timer = setTimeout(done, timeoutMs);
    synth.addEventListener('voiceschanged', done);
  });
}

function orderedVoices(lang: string, voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice[] {
  const locale = localeOf(lang).toLowerCase();
  const base = locale.split('-')[0];
  const norm = (v: SpeechSynthesisVoice) => v.lang.toLowerCase().replace(/_/g, '-');
  const exact = voices.filter((v) => norm(v) === locale);
  const sameBase = voices.filter((v) => norm(v).split('-')[0] === base);
  return [
    ...new Set([
      ...exact.filter((v) => v.localService === true),
      ...exact.filter((v) => /Microsoft|Natural/i.test(v.name)),
      ...exact,
      ...sameBase,
    ]),
  ];
}

/** Best installed voice for en-IN / hi-IN / mr-IN, or null when none exists. */
export async function findVoice(lang: string): Promise<SpeechSynthesisVoice | null> {
  if (!speechSupported()) return null;
  const voices = await loadVoices();
  return orderedVoices(lang, voices)[0] ?? null;
}

/** Split into short chunks: long utterances get cut off by Chrome after ~15 seconds. */
export function chunkText(text: string, max = 120): string[] {
  const sentences = text.replace(/\s+/g, ' ').trim().match(/[^.!?।]+[.!?।]*\s*/g) ?? [];
  const out: string[] = [];
  let cur = '';
  const push = () => {
    if (cur.trim()) out.push(cur.trim());
    cur = '';
  };
  for (const s of sentences) {
    if (s.length > max) {
      push();
      const words = s.split(' ');
      for (const w of words) {
        if ((cur + ' ' + w).length > max) push();
        cur += (cur ? ' ' : '') + w;
      }
      push();
    } else if ((cur + s).length > max) {
      push();
      cur = s;
    } else {
      cur += s;
    }
  }
  push();
  return out;
}

export interface SpeakHandlers {
  onEnd: () => void;
  onError: () => void;
}

let serverAudio: HTMLAudioElement | null = null;
let serverAudioUrl: string | null = null;
let serverAudioGeneration = 0;
let serverAudioOnError: (() => void) | null = null;

function disposeServerAudio(audio: HTMLAudioElement | null, url: string | null): void {
  if (audio) {
    audio.onended = null;
    audio.onerror = null;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  }
  if (url) URL.revokeObjectURL(url);
}

function finishServerAudio(generation: number, callback?: () => void): void {
  if (generation !== serverAudioGeneration) return;
  const audio = serverAudio;
  const url = serverAudioUrl;
  serverAudio = null;
  serverAudioUrl = null;
  serverAudioOnError = null;
  serverAudioGeneration += 1;
  disposeServerAudio(audio, url);
  callback?.();
}

export async function speakViaServer(text: string, lang: LangCode, handlers: SpeakHandlers): Promise<boolean> {
  stopServerAudio();
  const generation = serverAudioGeneration;
  try {
    const response = await fetch(`${API_BASE}/api/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, lang }),
    });
    if (!response.ok) throw new Error(`TTS request failed: ${response.status}`);
    const blob = await response.blob();
    if (generation !== serverAudioGeneration) return false;

    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    serverAudio = audio;
    serverAudioUrl = url;
    serverAudioOnError = handlers.onError;
    audio.onended = () => finishServerAudio(generation, handlers.onEnd);
    audio.onerror = () => finishServerAudio(generation, handlers.onError);
    await audio.play();
    return generation === serverAudioGeneration;
  } catch {
    if (generation !== serverAudioGeneration) return false;
    finishServerAudio(generation, handlers.onError);
    return false;
  }
}

export function pauseServerAudio(): void {
  serverAudio?.pause();
}

export function resumeServerAudio(): void {
  const audio = serverAudio;
  if (!audio) return;
  const generation = serverAudioGeneration;
  void audio.play().catch(() => finishServerAudio(generation, serverAudioOnError ?? undefined));
}

export function stopServerAudio(): void {
  serverAudioGeneration += 1;
  const audio = serverAudio;
  const url = serverAudioUrl;
  serverAudio = null;
  serverAudioUrl = null;
  serverAudioOnError = null;
  disposeServerAudio(audio, url);
}

/** Speak text with the given voice. Call stopSpeaking() to cancel. */
export function speak(text: string, lang: string, voice: SpeechSynthesisVoice, h: SpeakHandlers): void {
  const synth = window.speechSynthesis;
  synth.cancel();
  const generation = ++speechGeneration;
  const chunks = chunkText(text);
  if (chunks.length === 0) {
    speakingUtterances.length = 0;
    return h.onEnd();
  }
  const locale = localeOf(lang).toLowerCase();
  const base = locale.split('-')[0];
  const normalize = (v: SpeechSynthesisVoice) => v.lang.toLowerCase().replace(/_/g, '-');
  const sameVoice = (candidate: SpeechSynthesisVoice) =>
    candidate === voice ||
    (candidate.voiceURI !== '' && candidate.voiceURI === voice.voiceURI) ||
    (candidate.name === voice.name && normalize(candidate) === normalize(voice));
  const candidates = orderedVoices(lang, synth.getVoices());
  const voiceIndex = candidates.findIndex(sameVoice);
  const retryVoice = (voiceIndex < 0 ? candidates : candidates.slice(voiceIndex + 1)).find(
    (candidate) => normalize(candidate).split('-')[0] === base && !sameVoice(candidate),
  );

  let attemptNumber = 0;
  const start = (activeVoice: SpeechSynthesisVoice) => {
    if (generation !== speechGeneration) return;
    const attempt = ++attemptNumber;
    let failed = false;
    chunks.forEach((chunk, index) => {
      const utterance = new SpeechSynthesisUtterance(chunk);
      speakingUtterances.push(utterance);
      utterance.voice = activeVoice;
      utterance.lang = activeVoice.lang || localeOf(lang);
      utterance.rate = 0.9; // a little slower is easier to follow
      if (index === chunks.length - 1) {
        utterance.onend = () => {
          if (generation !== speechGeneration || attempt !== attemptNumber) return;
          speakingUtterances.length = 0;
          h.onEnd();
        };
      }
      utterance.onerror = (e) => {
        // "canceled"/"interrupted" happen when we stop on purpose: not an error.
        if (e.error === 'canceled' || e.error === 'interrupted') return;
        console.error('TTS error:', e.error, activeVoice.name, activeVoice.lang);
        if (generation !== speechGeneration || attempt !== attemptNumber || failed) return;
        failed = true;
        if (activeVoice === voice && retryVoice) {
          attemptNumber += 1;
          synth.cancel();
          setTimeout(() => start(retryVoice), 100);
          return;
        }
        speechGeneration += 1;
        speakingUtterances.length = 0;
        h.onError();
      };
      synth.speak(utterance);
    });
  };

  setTimeout(() => start(voice), 100);
}

export const pauseSpeaking = () => speechSupported() && window.speechSynthesis.pause();
export const resumeSpeaking = () => speechSupported() && window.speechSynthesis.resume();
export const stopSpeaking = () => {
  speechGeneration += 1;
  speakingUtterances.length = 0;
  if (speechSupported()) window.speechSynthesis.cancel();
};
