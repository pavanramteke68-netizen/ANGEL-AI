import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Language } from '../types/naira';

export type RecorderState = 'idle' | 'listening' | 'transcribing' | 'error';

export type MicPermissionState = 'prompt' | 'granted' | 'denied' | 'unknown';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  readonly resultIndex: number;
  readonly results: {
    readonly length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  readonly error: string;
}

interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

interface WindowWithSpeech extends Window {
  SpeechRecognition?: new () => SpeechRecognitionInstance;
  webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
  AudioContext?: typeof AudioContext;
  webkitAudioContext?: typeof AudioContext;
}

export interface VoiceErrorMessages {
  permission: string;
  unsupported: string;
  httpsRequired: string;
  micBusy: string;
  noSpeech: string;
  network: string;
}

interface UseVoiceRecorderOptions {
  language: Language;
  handsFree?: boolean;
  onTranscriptReady: (text: string) => void;
  onNoSpeech?: () => void;
  onFatalError?: (reason?: string) => void;
  errorMessages: VoiceErrorMessages;
}

function getSpeechConstructor(): (new () => SpeechRecognitionInstance) | null {
  if (typeof window === 'undefined') return null;
  const win = window as WindowWithSpeech;
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

function isInsecureMobileContext(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname;
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  return !window.isSecureContext && !isLocal;
}

function pickSupportedAudioMime(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return '';
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = reader.result;
      if (typeof result === 'string') {
        const commaIndex = result.indexOf(',');
        resolve(commaIndex >= 0 ? result.slice(commaIndex + 1) : result);
      } else {
        reject(new Error('Could not read audio data'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read audio recording'));
    reader.readAsDataURL(blob);
  });
}

function detachRecognition(rec: SpeechRecognitionInstance | null) {
  if (!rec) return;
  rec.onstart = null;
  rec.onresult = null;
  rec.onerror = null;
  rec.onend = null;
}

export function useVoiceRecorder({
  language,
  handsFree = false,
  onTranscriptReady,
  onNoSpeech,
  onFatalError,
  errorMessages,
}: UseVoiceRecorderOptions) {
  const [state, setState] = useState<RecorderState>('idle');
  const [interimText, setInterimText] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [permissionState, setPermissionState] = useState<MicPermissionState>('unknown');

  const sessionIdRef = useRef(0);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const vadTimerRef = useRef<number | null>(null);
  const maxDurationTimerRef = useRef<number | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const finalTranscriptRef = useRef('');
  const stoppedByUserRef = useRef(false);
  const usingFallbackRef = useRef(false);
  const fallbackAttemptedForSessionRef = useRef(false);

  const languageRef = useRef(language);
  const handsFreeRef = useRef(handsFree);
  const onTranscriptRef = useRef(onTranscriptReady);
  const onNoSpeechRef = useRef(onNoSpeech);
  const onFatalErrorRef = useRef(onFatalError);
  const errorMessagesRef = useRef(errorMessages);

  useEffect(() => {
    languageRef.current = language;
  }, [language]);

  useEffect(() => {
    handsFreeRef.current = handsFree;
  }, [handsFree]);

  useEffect(() => {
    onTranscriptRef.current = onTranscriptReady;
  }, [onTranscriptReady]);

  useEffect(() => {
    onNoSpeechRef.current = onNoSpeech;
  }, [onNoSpeech]);

  useEffect(() => {
    onFatalErrorRef.current = onFatalError;
  }, [onFatalError]);

  useEffect(() => {
    errorMessagesRef.current = errorMessages;
  }, [errorMessages]);

  // Query live microphone permission state when supported (Android Chrome / Desktop Chrome)
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.permissions?.query) return;
    let permStatus: PermissionStatus | null = null;
    let cancelled = false;

    navigator.permissions
      .query({ name: 'microphone' as PermissionName })
      .then((status) => {
        if (cancelled) return;
        permStatus = status;
        setPermissionState(status.state as MicPermissionState);
        status.onchange = () => {
          if (!cancelled) {
            setPermissionState(status.state as MicPermissionState);
          }
        };
      })
      .catch(() => {
        // Not all browsers support microphone permission query (e.g. some WebViews)
      });

    return () => {
      cancelled = true;
      if (permStatus) permStatus.onchange = null;
    };
  }, []);

  const clearFallbackMonitors = useCallback(() => {
    if (vadTimerRef.current !== null) {
      window.clearInterval(vadTimerRef.current);
      vadTimerRef.current = null;
    }
    if (maxDurationTimerRef.current !== null) {
      window.clearTimeout(maxDurationTimerRef.current);
      maxDurationTimerRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {
        // Ignore close errors
      });
      audioCtxRef.current = null;
    }
  }, []);

  const cleanupStream = useCallback(() => {
    clearFallbackMonitors();
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  }, [clearFallbackMonitors]);

  const stopRecording = useCallback(() => {
    stoppedByUserRef.current = true;
    clearFallbackMonitors();

    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        detachRecognition(recognitionRef.current);
        recognitionRef.current = null;
        setState('idle');
      }
      return;
    }

    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        cleanupStream();
        mediaRecorderRef.current = null;
        setState('idle');
      }
    }
  }, [cleanupStream, clearFallbackMonitors]);

  const abortRecording = useCallback(() => {
    sessionIdRef.current += 1;
    stoppedByUserRef.current = true;
    usingFallbackRef.current = false;
    fallbackAttemptedForSessionRef.current = false;
    finalTranscriptRef.current = '';
    chunksRef.current = [];
    setInterimText('');

    if (recognitionRef.current) {
      const old = recognitionRef.current;
      recognitionRef.current = null;
      detachRecognition(old);
      try {
        old.abort();
      } catch {
        // Ignore
      }
    }

    if (mediaRecorderRef.current) {
      const oldRec = mediaRecorderRef.current;
      mediaRecorderRef.current = null;
      oldRec.ondataavailable = null;
      oldRec.onstop = null;
      oldRec.onerror = null;
      if (oldRec.state !== 'inactive') {
        try {
          oldRec.stop();
        } catch {
          // Ignore
        }
      }
    }

    cleanupStream();
    setState((prev) => (prev === 'error' ? prev : 'idle'));
  }, [cleanupStream]);

  const startMediaRecorderFallback = useCallback(
    async (mySession: number) => {
      if (sessionIdRef.current !== mySession) return;

      const msgs = errorMessagesRef.current;
      if (isInsecureMobileContext()) {
        setErrorMessage(msgs.httpsRequired);
        setState('error');
        onFatalErrorRef.current?.('https');
        return;
      }

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices?.getUserMedia ||
        typeof MediaRecorder === 'undefined'
      ) {
        setErrorMessage(msgs.unsupported);
        setState('error');
        onFatalErrorRef.current?.('unsupported');
        return;
      }

      usingFallbackRef.current = true;
      fallbackAttemptedForSessionRef.current = true;
      chunksRef.current = [];

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });

        // If aborted while waiting for permission prompt, release tracks immediately
        if (sessionIdRef.current !== mySession) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        streamRef.current = stream;
        setPermissionState('granted');

        const mimeType = pickSupportedAudioMime();
        const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
        mediaRecorderRef.current = recorder;

        let sawVoice = false;

        recorder.ondataavailable = (event) => {
          if (sessionIdRef.current !== mySession) return;
          if (event.data && event.data.size > 0) {
            chunksRef.current.push(event.data);
          }
        };

        recorder.onerror = () => {
          if (sessionIdRef.current !== mySession) return;
          cleanupStream();
          mediaRecorderRef.current = null;
          setErrorMessage(errorMessagesRef.current.micBusy);
          setState('error');
          onFatalErrorRef.current?.('mic-busy');
        };

        recorder.onstop = async () => {
          if (sessionIdRef.current !== mySession) return;

          const blobMime = (recorder.mimeType || mimeType || 'audio/webm').split(';')[0];
          const recordedChunks = [...chunksRef.current];
          chunksRef.current = [];
          cleanupStream();
          mediaRecorderRef.current = null;
          usingFallbackRef.current = false;

          if (recordedChunks.length === 0) {
            setState('idle');
            if (!stoppedByUserRef.current) {
              if (!handsFreeRef.current) {
                setErrorMessage(errorMessagesRef.current.noSpeech);
              }
              onNoSpeechRef.current?.();
            }
            return;
          }

          // In hands-free silence timeout with no speech detected, skip uploading empty noise
          if (handsFreeRef.current && !sawVoice && !stoppedByUserRef.current) {
            setState('idle');
            onNoSpeechRef.current?.();
            return;
          }

          const audioBlob = new Blob(recordedChunks, { type: blobMime });
          if (audioBlob.size < 500) {
            setState('idle');
            if (!handsFreeRef.current && !stoppedByUserRef.current) {
              setErrorMessage(errorMessagesRef.current.noSpeech);
            }
            onNoSpeechRef.current?.();
            return;
          }

          setState('transcribing');
          setInterimText('');

          try {
            const audioBase64 = await blobToBase64(audioBlob);
            if (sessionIdRef.current !== mySession) return;

            const response = await fetch('/api/transcribe', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                audioBase64,
                mimeType: blobMime,
                language: languageRef.current,
              }),
            });

            if (sessionIdRef.current !== mySession) return;

            const data = (await response.json()) as { text?: string; error?: string };
            const transcript = (data.text || '').trim();

            if (!response.ok || !transcript) {
              setState('idle');
              if (!handsFreeRef.current) {
                setErrorMessage(data.error || errorMessagesRef.current.noSpeech);
              }
              onNoSpeechRef.current?.();
              return;
            }

            setErrorMessage(null);
            setState('idle');
            onTranscriptRef.current(transcript);
          } catch {
            if (sessionIdRef.current !== mySession) return;
            setErrorMessage(errorMessagesRef.current.network);
            setState('error');
            onFatalErrorRef.current?.('network');
          }
        };

        recorder.start(250);
        setErrorMessage(null);
        setInterimText('');
        setState('listening');

        // Lightweight silence detection (VAD) so hands-free mode auto-stops after user finishes speaking
        if (handsFreeRef.current) {
          const win = window as WindowWithSpeech;
          const AudioCtx = win.AudioContext || win.webkitAudioContext;
          const startedAt = Date.now();
          let lastLoudAt = startedAt;

          if (AudioCtx) {
            try {
              const ctx = new AudioCtx();
              audioCtxRef.current = ctx;
              const source = ctx.createMediaStreamSource(stream);
              const analyser = ctx.createAnalyser();
              analyser.fftSize = 512;
              source.connect(analyser);
              const data = new Uint8Array(analyser.frequencyBinCount);

              vadTimerRef.current = window.setInterval(() => {
                if (sessionIdRef.current !== mySession || !mediaRecorderRef.current || mediaRecorderRef.current.state !== 'recording') {
                  clearFallbackMonitors();
                  return;
                }
                analyser.getByteTimeDomainData(data);
                let sum = 0;
                for (let i = 0; i < data.length; i += 1) {
                  const centered = (data[i] - 128) / 128;
                  sum += centered * centered;
                }
                const rms = Math.sqrt(sum / data.length);
                const now = Date.now();

                if (rms > 0.025) {
                  sawVoice = true;
                  lastLoudAt = now;
                }

                // Stop 1.5s after speech ends, or 7s if pure silence so loop can keep cycling
                if (sawVoice && now - lastLoudAt >= 1500) {
                  clearFallbackMonitors();
                  try {
                    mediaRecorderRef.current.stop();
                  } catch {
                    // Ignore
                  }
                } else if (!sawVoice && now - startedAt >= 7000) {
                  clearFallbackMonitors();
                  try {
                    mediaRecorderRef.current.stop();
                  } catch {
                    // Ignore
                  }
                }
              }, 140);
            } catch {
              // If Web Audio analysis fails, safety max duration timer below still stops cleanly
            }
          }

          maxDurationTimerRef.current = window.setTimeout(() => {
            if (sessionIdRef.current !== mySession || !mediaRecorderRef.current || mediaRecorderRef.current.state !== 'recording') {
              return;
            }
            sawVoice = true;
            clearFallbackMonitors();
            try {
              mediaRecorderRef.current.stop();
            } catch {
              // Ignore
            }
          }, 18000);
        }
      } catch (err) {
        if (sessionIdRef.current !== mySession) return;
        cleanupStream();
        usingFallbackRef.current = false;
        const anyErr = err as { name?: string };
        const msgsNow = errorMessagesRef.current;
        if (anyErr?.name === 'NotAllowedError' || anyErr?.name === 'PermissionDeniedError') {
          setPermissionState('denied');
          setErrorMessage(msgsNow.permission);
          setState('error');
          onFatalErrorRef.current?.('permission');
        } else if (anyErr?.name === 'NotFoundError') {
          setErrorMessage(msgsNow.unsupported);
          setState('error');
          onFatalErrorRef.current?.('unsupported');
        } else {
          setErrorMessage(msgsNow.micBusy);
          setState('error');
          onFatalErrorRef.current?.('mic-busy');
        }
      }
    },
    [cleanupStream, clearFallbackMonitors],
  );

  const startRecording = useCallback(async () => {
    // Always invalidate & clean up any prior active recognition/recorder before starting a fresh session
    if (recognitionRef.current) {
      const old = recognitionRef.current;
      recognitionRef.current = null;
      detachRecognition(old);
      try {
        old.abort();
      } catch {
        // Ignore
      }
    }
    if (mediaRecorderRef.current) {
      const oldRec = mediaRecorderRef.current;
      mediaRecorderRef.current = null;
      oldRec.ondataavailable = null;
      oldRec.onstop = null;
      oldRec.onerror = null;
      if (oldRec.state !== 'inactive') {
        try {
          oldRec.stop();
        } catch {
          // Ignore
        }
      }
    }
    cleanupStream();

    const mySession = sessionIdRef.current + 1;
    sessionIdRef.current = mySession;

    setErrorMessage(null);
    setInterimText('');
    finalTranscriptRef.current = '';
    stoppedByUserRef.current = false;
    usingFallbackRef.current = false;
    fallbackAttemptedForSessionRef.current = false;

    const msgs = errorMessagesRef.current;
    if (isInsecureMobileContext()) {
      setErrorMessage(msgs.httpsRequired);
      setState('error');
      onFatalErrorRef.current?.('https');
      return;
    }

    const SpeechCtor = getSpeechConstructor();
    if (!SpeechCtor) {
      await startMediaRecorderFallback(mySession);
      return;
    }

    try {
      const recognition = new SpeechCtor();
      recognition.lang = languageRef.current === 'hi' ? 'hi-IN' : 'en-IN';
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;
      recognitionRef.current = recognition;

      let hadFinalOrInterim = false;
      let hadNoSpeech = false;
      let hadFatalError = false;
      let fellBack = false;
      let ended = false;

      recognition.onstart = () => {
        if (sessionIdRef.current !== mySession) return;
        setState('listening');
      };

      recognition.onresult = (event) => {
        if (sessionIdRef.current !== mySession) return;
        let interim = '';
        let finalText = '';
        for (let i = 0; i < event.results.length; i += 1) {
          const result = event.results[i];
          const chunk = result[0]?.transcript || '';
          if (result.isFinal) {
            finalText += chunk;
          } else {
            interim += chunk;
          }
        }
        const combined = `${finalText}${interim}`.trim();
        if (combined) {
          hadFinalOrInterim = true;
          setPermissionState('granted');
          finalTranscriptRef.current = combined;
          setInterimText(combined);
        }
      };

      recognition.onerror = (event) => {
        if (sessionIdRef.current !== mySession) return;
        const code = event.error;

        if (code === 'not-allowed' || code === 'service-not-allowed') {
          hadFatalError = true;
          detachRecognition(recognition);
          recognitionRef.current = null;
          setPermissionState('denied');
          setErrorMessage(errorMessagesRef.current.permission);
          setState('error');
          onFatalErrorRef.current?.('permission');
          return;
        }

        if (code === 'no-speech') {
          hadNoSpeech = true;
          return;
        }

        if (code === 'aborted') {
          return;
        }

        if (code === 'audio-capture') {
          hadFatalError = true;
          detachRecognition(recognition);
          recognitionRef.current = null;
          setErrorMessage(errorMessagesRef.current.micBusy);
          setState('error');
          onFatalErrorRef.current?.('mic-busy');
          return;
        }

        if (code === 'network' && typeof navigator !== 'undefined' && navigator.onLine === false) {
          hadFatalError = true;
          detachRecognition(recognition);
          recognitionRef.current = null;
          setErrorMessage(errorMessagesRef.current.network);
          setState('error');
          onFatalErrorRef.current?.('network');
          return;
        }

        // On Android WebViews / embedded browsers where Web Speech throws 'network' or engine errors while online,
        // fall back cleanly to MediaRecorder + Gemini transcription once for this session
        if (!hadFinalOrInterim && !stoppedByUserRef.current && !fallbackAttemptedForSessionRef.current) {
          fellBack = true;
          detachRecognition(recognition);
          recognitionRef.current = null;
          void startMediaRecorderFallback(mySession);
        }
      };

      recognition.onend = () => {
        if (sessionIdRef.current !== mySession || ended) return;
        ended = true;
        detachRecognition(recognition);
        recognitionRef.current = null;

        if (fellBack || usingFallbackRef.current || hadFatalError) return;

        const text = finalTranscriptRef.current.trim();
        finalTranscriptRef.current = '';
        setInterimText('');
        setState('idle');

        if (text) {
          onTranscriptRef.current(text);
        } else if (!stoppedByUserRef.current) {
          // Notify parent on BOTH explicit 'no-speech' AND silent empty onend (common on Android Chrome)
          if (!handsFreeRef.current && hadNoSpeech) {
            setErrorMessage(errorMessagesRef.current.noSpeech);
          }
          onNoSpeechRef.current?.();
        }
      };

      setState('listening');
      recognition.start();
    } catch {
      if (sessionIdRef.current !== mySession) return;
      if (recognitionRef.current) {
        detachRecognition(recognitionRef.current);
        recognitionRef.current = null;
      }
      await startMediaRecorderFallback(mySession);
    }
  }, [cleanupStream, startMediaRecorderFallback]);

  const toggleRecording = useCallback(() => {
    if (state === 'listening') {
      stopRecording();
    } else if (state === 'idle' || state === 'error') {
      void startRecording();
    }
  }, [state, startRecording, stopRecording]);

  const clearError = useCallback(() => {
    setErrorMessage(null);
    setState((prev) => (prev === 'error' ? 'idle' : prev));
  }, []);

  useEffect(() => {
    return () => {
      sessionIdRef.current += 1;
      if (recognitionRef.current) {
        const old = recognitionRef.current;
        recognitionRef.current = null;
        detachRecognition(old);
        try {
          old.abort();
        } catch {
          // Ignore
        }
      }
      if (mediaRecorderRef.current) {
        const oldRec = mediaRecorderRef.current;
        mediaRecorderRef.current = null;
        oldRec.ondataavailable = null;
        oldRec.onstop = null;
        oldRec.onerror = null;
        if (oldRec.state !== 'inactive') {
          try {
            oldRec.stop();
          } catch {
            // Ignore
          }
        }
      }
      cleanupStream();
    };
  }, [cleanupStream]);

  return useMemo(
    () => ({
      state,
      permissionState,
      isListening: state === 'listening',
      isTranscribing: state === 'transcribing',
      interimText,
      errorMessage,
      startRecording,
      stopRecording,
      abortRecording,
      toggleRecording,
      clearError,
    }),
    [
      abortRecording,
      clearError,
      errorMessage,
      interimText,
      permissionState,
      startRecording,
      state,
      stopRecording,
      toggleRecording,
    ],
  );
}
