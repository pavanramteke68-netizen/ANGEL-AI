import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Language, VoiceGender } from '../types/naira';

interface SpeakOptions {
  id: string;
  text: string;
  language: Language;
  voiceGender: VoiceGender;
  preferredVoiceURI?: string;
  speechRate: number;
  onComplete?: () => void;
}

export interface BrowserVoiceInfo {
  uri: string;
  name: string;
  lang: string;
  detectedGender: 'female' | 'male' | 'unknown';
  isLocal: boolean;
}

export interface SpeechErrorLabels {
  unsupported: string;
  noVoices: string;
  noLanguageVoice: (langLabel: string) => string;
  blocked: string;
  playbackFailed: string;
}

const FEMALE_PATTERN =
  /\b(female|woman|zira|samantha|heera|kalpana|lekha|priya|aditi|raveena|karen|veena|swara|ananya|neerja|tessa|moira|kathy|victoria|susan|aria|jenny|sonia|natasha|libby|sara|maya|naira|meera|kavya|poo|diya)\b|[-_](hi[a-z]?|en[a-z]?)[-_]f\b|\bhia\b|\bhic\b|\bhif\b|\biog\b|\biob\b|\beff\b/i;

const MALE_PATTERN =
  /\b(male|man|david|mark|ravi|prabhat|madhur|daniel|alex|hemant|kunal|arjun|rishi|aaron|george|fred|tom|guy|ryan|brian|liam|connor|rohan|amit|dev)\b|[-_](hi[a-z]?|en[a-z]?)[-_]m\b|\bhid\b|\bhie\b|\bioc\b|\biod\b/i;

function detectVoiceGender(voice: SpeechSynthesisVoice): 'female' | 'male' | 'unknown' {
  const label = `${voice.name} ${voice.voiceURI}`;
  if (FEMALE_PATTERN.test(label) && !MALE_PATTERN.test(label)) return 'female';
  if (MALE_PATTERN.test(label) && !FEMALE_PATTERN.test(label)) return 'male';
  const lower = label.toLowerCase();
  if (
    lower.includes('hia') ||
    lower.includes('hic') ||
    lower.includes('hif') ||
    lower.includes('ena') ||
    lower.includes('enc') ||
    lower.includes('ene')
  ) {
    return 'female';
  }
  if (
    lower.includes('hid') ||
    lower.includes('hie') ||
    lower.includes('end') ||
    lower.includes('ene-male')
  ) {
    return 'male';
  }
  return 'unknown';
}

function cleanTextForSpeech(input: string): string {
  return input
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/[#>_~|]+/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[\u{1F300}-\u{1FAFF}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Android Chrome silently stops speaking single utterances longer than ~200 characters.
function splitIntoSpeechChunks(text: string, maxLen = 190): string[] {
  const sentences = text.match(/[^.!?।\n]+[.!?।\n]*/g) || [text];
  const chunks: string[] = [];
  let current = '';

  for (const rawSentence of sentences) {
    const sentence = rawSentence.trim();
    if (!sentence) continue;

    if ((current + ' ' + sentence).trim().length <= maxLen) {
      current = (current + ' ' + sentence).trim();
    } else {
      if (current) chunks.push(current);
      if (sentence.length <= maxLen) {
        current = sentence;
      } else {
        const words = sentence.split(/\s+/);
        let piece = '';
        for (const word of words) {
          if ((piece + ' ' + word).trim().length <= maxLen) {
            piece = (piece + ' ' + word).trim();
          } else {
            if (piece) chunks.push(piece);
            piece = word;
          }
        }
        current = piece;
      }
    }
  }

  if (current) chunks.push(current);
  return chunks.length > 0 ? chunks : [text];
}

function selectBestVoice(
  voices: SpeechSynthesisVoice[],
  language: Language,
  gender: VoiceGender,
  preferredVoiceURI?: string,
): { voice: SpeechSynthesisVoice | null; exactLanguageMatch: boolean } {
  if (voices.length === 0) {
    return { voice: null, exactLanguageMatch: false };
  }

  if (preferredVoiceURI) {
    const explicit = voices.find((v) => v.voiceURI === preferredVoiceURI);
    if (explicit) {
      const langPrefix = language === 'hi' ? 'hi' : 'en';
      return {
        voice: explicit,
        exactLanguageMatch: explicit.lang.toLowerCase().startsWith(langPrefix),
      };
    }
  }

  const targetPrefix = language === 'hi' ? 'hi' : 'en';
  const regionPreferred = language === 'hi' ? 'hi-in' : 'en-in';

  const langVoices = voices.filter((v) => v.lang.toLowerCase().startsWith(targetPrefix));
  if (langVoices.length === 0) {
    return { voice: null, exactLanguageMatch: false };
  }

  const scored = langVoices.map((voice) => {
    let score = 0;
    const detected = detectVoiceGender(voice);
    const langLower = voice.lang.toLowerCase().replace('_', '-');
    const nameLower = voice.name.toLowerCase();

    if (detected === gender) score += 100;
    else if (detected === 'unknown') score += 35;

    if (langLower === regionPreferred) score += 30;
    else if (langLower.startsWith('en-us') || langLower.startsWith('en-gb')) score += 18;

    if (nameLower.includes('google')) score += 14;
    if (nameLower.includes('natural') || nameLower.includes('neural') || nameLower.includes('online')) score += 12;
    if (voice.localService) score += 5;

    return { voice, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return { voice: scored[0].voice, exactLanguageMatch: true };
}

function getSynthesis(): SpeechSynthesis | null {
  if (
    typeof window === 'undefined' ||
    !('speechSynthesis' in window) ||
    typeof SpeechSynthesisUtterance === 'undefined'
  ) {
    return null;
  }
  return window.speechSynthesis;
}

export function useVoicePlayer(errorLabels: SpeechErrorLabels) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const [status, setStatus] = useState<'idle' | 'loading' | 'playing'>('idle');
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [activeVoiceLabel, setActiveVoiceLabel] = useState<string | null>(null);
  const [rawVoices, setRawVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voicesLoaded, setVoicesLoaded] = useState(false);

  const sessionTokenRef = useRef(0);
  const chunksRef = useRef<string[]>([]);
  const chunkIndexRef = useRef(0);
  const keepAliveTimerRef = useRef<number | null>(null);
  const watchdogTimerRef = useRef<number | null>(null);
  const chunkHangTimerRef = useRef<number | null>(null);
  const errorLabelsRef = useRef(errorLabels);
  const rawVoicesRef = useRef<SpeechSynthesisVoice[]>([]);
  const activeIdRef = useRef<string | null>(null);
  const statusRef = useRef<'idle' | 'loading' | 'playing'>('idle');
  const unlockedRef = useRef(false);

  useEffect(() => {
    errorLabelsRef.current = errorLabels;
  }, [errorLabels]);

  useEffect(() => {
    rawVoicesRef.current = rawVoices;
  }, [rawVoices]);

  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  const clearTimers = useCallback(() => {
    if (keepAliveTimerRef.current !== null) {
      window.clearInterval(keepAliveTimerRef.current);
      keepAliveTimerRef.current = null;
    }
    if (watchdogTimerRef.current !== null) {
      window.clearTimeout(watchdogTimerRef.current);
      watchdogTimerRef.current = null;
    }
    if (chunkHangTimerRef.current !== null) {
      window.clearTimeout(chunkHangTimerRef.current);
      chunkHangTimerRef.current = null;
    }
  }, []);

  // Load Web Speech API voices reliably (Android Chrome loads them asynchronously via voiceschanged)
  useEffect(() => {
    const synth = getSynthesis();
    if (!synth) {
      setVoicesLoaded(true);
      return;
    }

    const load = () => {
      try {
        const list = synth.getVoices();
        if (list && list.length > 0) {
          setRawVoices(list);
          setVoicesLoaded(true);
        }
      } catch {
        setVoicesLoaded(true);
      }
    };

    load();
    if (typeof synth.addEventListener === 'function') {
      synth.addEventListener('voiceschanged', load);
    } else {
      synth.onvoiceschanged = load;
    }

    const retryA = window.setTimeout(load, 250);
    const retryB = window.setTimeout(() => {
      load();
      setVoicesLoaded(true);
    }, 1000);

    return () => {
      window.clearTimeout(retryA);
      window.clearTimeout(retryB);
      if (typeof synth.removeEventListener === 'function') {
        synth.removeEventListener('voiceschanged', load);
      } else if (synth.onvoiceschanged === load) {
        synth.onvoiceschanged = null;
      }
    };
  }, []);

  const stop = useCallback(() => {
    sessionTokenRef.current += 1;
    clearTimers();
    chunksRef.current = [];
    chunkIndexRef.current = 0;

    const synth = getSynthesis();
    if (synth) {
      try {
        synth.cancel();
      } catch {
        // Ignore
      }
    }

    activeIdRef.current = null;
    statusRef.current = 'idle';
    setActiveId(null);
    setStatus('idle');
    setActiveVoiceLabel(null);
  }, [clearTimers]);

  // Prime Android Chrome speechSynthesis inside a user gesture so async speak() after fetch('/api/chat') plays reliably.
  // Pass primeSilent=true when speech will occur later asynchronously (e.g. Start Voice Chat / Send).
  const unlockAudio = useCallback((primeSilent = false) => {
    const synth = getSynthesis();
    if (!synth) return;
    try {
      if (synth.paused) {
        synth.resume();
      }
      if (primeSilent && !unlockedRef.current && !synth.speaking && !synth.pending) {
        const primer = new SpeechSynthesisUtterance(' ');
        primer.volume = 0;
        primer.rate = 2;
        primer.onend = () => {
          unlockedRef.current = true;
        };
        primer.onerror = () => {
          // Ignore primer error; next user tap will retry
        };
        synth.speak(primer);
        unlockedRef.current = true;
      }
    } catch {
      // Ignore
    }
  }, []);

  const availableVoices: BrowserVoiceInfo[] = useMemo(
    () =>
      rawVoices.map((v) => ({
        uri: v.voiceURI,
        name: v.name,
        lang: v.lang,
        detectedGender: detectVoiceGender(v),
        isLocal: v.localService,
      })),
    [rawVoices],
  );

  const isSupported =
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined';

  const speak = useCallback(
    ({ id, text, language, voiceGender, preferredVoiceURI, speechRate, onComplete }: SpeakOptions) => {
      const synth = getSynthesis();
      if (!synth) {
        setVoiceError(errorLabelsRef.current.unsupported);
        activeIdRef.current = null;
        statusRef.current = 'idle';
        setActiveId(null);
        setStatus('idle');
        onComplete?.();
        return;
      }

      // Clicking Listen on the message currently playing toggles it cleanly to Stop
      if (
        activeIdRef.current === id &&
        (statusRef.current === 'playing' || statusRef.current === 'loading')
      ) {
        stop();
        return;
      }

      const cleaned = cleanTextForSpeech(text);
      if (!cleaned) {
        setVoiceError(errorLabelsRef.current.playbackFailed);
        onComplete?.();
        return;
      }

      sessionTokenRef.current += 1;
      const myToken = sessionTokenRef.current;
      clearTimers();
      setVoiceError(null);

      let completed = false;
      const finishOnce = () => {
        if (completed || sessionTokenRef.current !== myToken) return;
        completed = true;
        clearTimers();
        chunksRef.current = [];
        chunkIndexRef.current = 0;
        activeIdRef.current = null;
        statusRef.current = 'idle';
        setActiveId(null);
        setStatus('idle');
        setActiveVoiceLabel(null);
        onComplete?.();
      };

      try {
        if (synth.speaking || synth.pending) {
          synth.cancel();
        }
        if (synth.paused) {
          synth.resume();
        }
      } catch {
        // Continue anyway
      }

      // Fetch freshest voices directly in case Android Chrome populated them late
      let voices: SpeechSynthesisVoice[] = [];
      try {
        voices = synth.getVoices();
        if (voices.length > 0 && rawVoicesRef.current.length === 0) {
          setRawVoices(voices);
          setVoicesLoaded(true);
        }
      } catch {
        voices = rawVoicesRef.current;
      }

      const { voice: selectedVoice, exactLanguageMatch } = selectBestVoice(
        voices,
        language,
        voiceGender,
        preferredVoiceURI,
      );

      if (voices.length > 0 && !exactLanguageMatch) {
        const langName = language === 'hi' ? 'Hindi (हिन्दी)' : 'English';
        setVoiceError(errorLabelsRef.current.noLanguageVoice(langName));
      }

      const chunks = splitIntoSpeechChunks(cleaned, 190);
      chunksRef.current = chunks;
      chunkIndexRef.current = 0;

      activeIdRef.current = id;
      statusRef.current = 'loading';
      setActiveId(id);
      setStatus('loading');
      setActiveVoiceLabel(selectedVoice ? selectedVoice.name : language === 'hi' ? 'hi-IN' : 'en-IN');

      const detected = selectedVoice ? detectVoiceGender(selectedVoice) : 'unknown';
      let pitch = 1.0;
      if (detected === 'unknown' || detected !== voiceGender) {
        pitch = voiceGender === 'female' ? 1.14 : 0.86;
      }

      const clampedRate = Math.max(0.75, Math.min(1.35, speechRate));

      const speakNextChunk = () => {
        if (sessionTokenRef.current !== myToken || completed) return;

        if (watchdogTimerRef.current !== null) {
          window.clearTimeout(watchdogTimerRef.current);
          watchdogTimerRef.current = null;
        }
        if (chunkHangTimerRef.current !== null) {
          window.clearTimeout(chunkHangTimerRef.current);
          chunkHangTimerRef.current = null;
        }

        const index = chunkIndexRef.current;
        const chunkText = chunksRef.current[index];
        if (!chunkText) {
          finishOnce();
          return;
        }

        const utterance = new SpeechSynthesisUtterance(chunkText);
        utterance.lang = selectedVoice?.lang || (language === 'hi' ? 'hi-IN' : 'en-IN');
        if (selectedVoice) {
          utterance.voice = selectedVoice;
        }
        utterance.rate = clampedRate;
        utterance.pitch = pitch;
        utterance.volume = 1.0;

        let started = false;

        utterance.onstart = () => {
          started = true;
          unlockedRef.current = true;
          if (sessionTokenRef.current !== myToken || completed) return;
          statusRef.current = 'playing';
          setStatus('playing');
          if (watchdogTimerRef.current !== null) {
            window.clearTimeout(watchdogTimerRef.current);
            watchdogTimerRef.current = null;
          }
          // Safety cap so Android WebView never stalls forever if onend is dropped
          const maxChunkMs = Math.max(12000, chunkText.length * 220);
          chunkHangTimerRef.current = window.setTimeout(() => {
            if (sessionTokenRef.current !== myToken || completed) return;
            try {
              synth.cancel();
            } catch {
              // Ignore
            }
            chunkIndexRef.current += 1;
            speakNextChunk();
          }, maxChunkMs);
        };

        utterance.onend = () => {
          started = true;
          if (sessionTokenRef.current !== myToken || completed) return;
          chunkIndexRef.current += 1;
          speakNextChunk();
        };

        utterance.onerror = (event) => {
          started = true;
          if (sessionTokenRef.current !== myToken || completed) return;
          const errCode = (event as SpeechSynthesisErrorEvent).error;
          if (errCode === 'canceled' || errCode === 'interrupted') {
            return;
          }

          if (errCode === 'not-allowed') {
            setVoiceError(errorLabelsRef.current.blocked);
          } else if (errCode === 'language-unavailable' || errCode === 'voice-unavailable') {
            const langName = language === 'hi' ? 'Hindi (हिन्दी)' : 'English';
            setVoiceError(errorLabelsRef.current.noLanguageVoice(langName));
          } else if (errCode === 'synthesis-unavailable') {
            setVoiceError(errorLabelsRef.current.noVoices);
          } else {
            setVoiceError(errorLabelsRef.current.playbackFailed);
          }
          finishOnce();
        };

        try {
          synth.speak(utterance);
          if (synth.paused) {
            synth.resume();
          }

          // Catch silent WebView failures without cutting off slower Android Google Hindi TTS downloads
          watchdogTimerRef.current = window.setTimeout(() => {
            if (sessionTokenRef.current !== myToken || completed || started) return;
            try {
              if (!synth.speaking && !synth.pending) {
                setVoiceError(
                  voices.length === 0
                    ? errorLabelsRef.current.noVoices
                    : errorLabelsRef.current.playbackFailed,
                );
                finishOnce();
              } else if (synth.speaking) {
                statusRef.current = 'playing';
                setStatus('playing');
              }
            } catch {
              finishOnce();
            }
          }, 3200);
        } catch {
          setVoiceError(errorLabelsRef.current.playbackFailed);
          finishOnce();
        }
      };

      speakNextChunk();

      // Workaround for Chrome / Android WebView pausing long utterances after ~14 seconds
      keepAliveTimerRef.current = window.setInterval(() => {
        if (sessionTokenRef.current !== myToken || completed) {
          clearTimers();
          return;
        }
        try {
          if (synth.speaking && synth.paused) {
            synth.resume();
          }
        } catch {
          // Ignore
        }
      }, 6000);
    },
    [clearTimers, stop],
  );

  const clearVoiceError = useCallback(() => setVoiceError(null), []);

  useEffect(() => {
    return () => {
      stop();
    };
  }, [stop]);

  return useMemo(
    () => ({
      isSupported,
      voicesLoaded,
      availableVoices,
      activeId,
      activeVoiceLabel,
      status,
      isSpeaking: status === 'playing',
      isLoadingVoice: status === 'loading',
      voiceError,
      unlockAudio,
      speak,
      stop,
      clearVoiceError,
    }),
    [
      activeId,
      activeVoiceLabel,
      availableVoices,
      clearVoiceError,
      isSupported,
      speak,
      status,
      stop,
      unlockAudio,
      voiceError,
      voicesLoaded,
    ],
  );
}
