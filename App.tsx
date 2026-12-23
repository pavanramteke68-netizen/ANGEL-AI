import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioLines,
  Clock3,
  Home,
  MessageCircle,
  MessageSquarePlus,
  Settings,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  AppSettings,
  ChatMessage,
  Conversation,
  Language,
  MemoryCategory,
  MemoryItem,
  ScreenId,
  VoiceGender,
} from './types/naira';
import { UI_COPY } from './lib/i18n';
import { containsSensitiveInfo, sanitizeMemoryText } from './lib/privacy';
import {
  buildRecentContextSummary,
  createId,
  createNewConversation,
  loadActiveConversationId,
  loadConversations,
  loadHasCompletedNameStep,
  loadMemories,
  loadSettings,
  loadUserName,
  makeConversationTitle,
  saveActiveConversationId,
  saveConversations,
  saveHasCompletedNameStep,
  saveMemories,
  saveSettings,
  saveUserName,
} from './lib/storage';
import { useVoicePlayer } from './hooks/useVoicePlayer';
import { useVoiceRecorder } from './hooks/useVoiceRecorder';
import { WelcomeScreen } from './components/WelcomeScreen';
import { ChatScreen } from './components/ChatScreen';
import { HistoryScreen } from './components/HistoryScreen';
import { SettingsScreen } from './components/SettingsScreen';
import { CompanionAvatar } from './components/CompanionAvatar';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [userName, setUserName] = useState<string>(() => loadUserName());
  const [hasCompletedNameStep, setHasCompletedNameStep] = useState<boolean>(() =>
    loadHasCompletedNameStep() || Boolean(loadUserName()),
  );
  const [memories, setMemories] = useState<MemoryItem[]>(() => loadMemories());
  const [conversations, setConversations] = useState<Conversation[]>(() => loadConversations());
  const [activeId, setActiveId] = useState<string | null>(() => loadActiveConversationId());
  const [screen, setScreen] = useState<ScreenId>('welcome');
  const [isSending, setIsSending] = useState(false);
  const [isVoiceChatActive, setIsVoiceChatActive] = useState(false);
  const [isMicMuted, setIsMicMuted] = useState(false);
  const [isSpeakerMuted, setIsSpeakerMuted] = useState(false);
  const [voiceChatNotice, setVoiceChatNotice] = useState<string | null>(null);

  const voiceChatActiveRef = useRef(false);
  const isMicMutedRef = useRef(false);
  const isSpeakerMutedRef = useRef(false);
  const screenRef = useRef<ScreenId>('welcome');
  const resumeTimerRef = useRef<number | null>(null);
  const lastSpokenTextRef = useRef('');
  const lastSpokenEndedAtRef = useRef(0);
  const isSpeakingRef = useRef(false);
  const isSendingRef = useRef(false);
  const conversationsRef = useRef<Conversation[]>(conversations);
  const memoriesRef = useRef<MemoryItem[]>(memories);
  const userNameRef = useRef<string>(userName);
  const activeIdRef = useRef<string | null>(activeId);

  useEffect(() => {
    voiceChatActiveRef.current = isVoiceChatActive;
  }, [isVoiceChatActive]);

  useEffect(() => {
    isMicMutedRef.current = isMicMuted;
  }, [isMicMuted]);

  useEffect(() => {
    isSpeakerMutedRef.current = isSpeakerMuted;
  }, [isSpeakerMuted]);

  useEffect(() => {
    screenRef.current = screen;
  }, [screen]);

  useEffect(() => {
    isSendingRef.current = isSending;
  }, [isSending]);

  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);

  useEffect(() => {
    memoriesRef.current = memories;
  }, [memories]);

  useEffect(() => {
    userNameRef.current = userName;
  }, [userName]);

  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  const clearResumeTimer = useCallback(() => {
    if (resumeTimerRef.current !== null) {
      window.clearTimeout(resumeTimerRef.current);
      resumeTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearResumeTimer, [clearResumeTimer]);

  const copy = UI_COPY[settings.language];
  const preferredVoiceURI =
    settings.voiceGender === 'male' ? settings.maleVoiceURI : settings.femaleVoiceURI;

  const speechErrorLabels = useMemo(
    () => ({
      unsupported: copy.ttsUnsupported,
      noVoices: copy.ttsNoVoices,
      noLanguageVoice: copy.ttsNoLanguageVoice,
      blocked: copy.tapToHearBlocked,
      playbackFailed: copy.ttsPlaybackFailed,
    }),
    [
      copy.tapToHearBlocked,
      copy.ttsNoLanguageVoice,
      copy.ttsNoVoices,
      copy.ttsPlaybackFailed,
      copy.ttsUnsupported,
    ],
  );

  const {
    isSupported: ttsSupported,
    voicesLoaded,
    availableVoices,
    activeId: playingMessageId,
    status: playbackStatus,
    isSpeaking,
    isLoadingVoice,
    voiceError,
    unlockAudio,
    speak,
    stop: stopVoicePlayback,
    clearVoiceError,
  } = useVoicePlayer(speechErrorLabels);

  useEffect(() => {
    isSpeakingRef.current = isSpeaking || isLoadingVoice;
  }, [isLoadingVoice, isSpeaking]);

  // Persist state to localStorage cleanly
  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

  useEffect(() => {
    saveConversations(conversations);
  }, [conversations]);

  useEffect(() => {
    saveActiveConversationId(activeId);
  }, [activeId]);

  useEffect(() => {
    saveUserName(userName);
  }, [userName]);

  useEffect(() => {
    saveHasCompletedNameStep(hasCompletedNameStep);
  }, [hasCompletedNameStep]);

  useEffect(() => {
    saveMemories(memories);
  }, [memories]);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeId) || null,
    [conversations, activeId],
  );

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleSaveUserName = useCallback((rawName: string) => {
    const cleaned = sanitizeMemoryText(rawName, 40);
    setHasCompletedNameStep(true);
    if (!cleaned) {
      setUserName('');
      return;
    }
    if (containsSensitiveInfo(cleaned)) return;
    setUserName(cleaned);
  }, []);

  const handleAddMemory = useCallback(
    (rawText: string, category: MemoryCategory = 'preference', source: 'auto' | 'manual' = 'manual'): boolean => {
      const cleaned = sanitizeMemoryText(rawText, 180);
      if (!cleaned || containsSensitiveInfo(cleaned)) return false;

      const normalized = cleaned.toLowerCase();
      setMemories((prev) => {
        const alreadyExists = prev.some((m) => m.text.toLowerCase() === normalized);
        if (alreadyExists) return prev;
        const fresh: MemoryItem = {
          id: createId('mem'),
          text: cleaned,
          category,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          source,
        };
        return [fresh, ...prev].slice(0, 60);
      });
      return true;
    },
    [],
  );

  const handleEditMemory = useCallback((id: string, rawText: string): boolean => {
    const cleaned = sanitizeMemoryText(rawText, 180);
    if (!cleaned || containsSensitiveInfo(cleaned)) return false;
    setMemories((prev) =>
      prev.map((m) => (m.id === id ? { ...m, text: cleaned, updatedAt: Date.now() } : m)),
    );
    return true;
  }, []);

  const handleDeleteMemory = useCallback((id: string) => {
    setMemories((prev) => prev.filter((m) => m.id !== id));
  }, []);

  const handleClearAllMemory = useCallback(() => {
    setMemories([]);
    setUserName('');
    setHasCompletedNameStep(false);
  }, []);

  const ensureActiveConversation = useCallback((): string => {
    const currentActiveId = activeIdRef.current;
    if (currentActiveId && conversationsRef.current.some((c) => c.id === currentActiveId)) {
      return currentActiveId;
    }
    const fresh = createNewConversation(settings.language);
    conversationsRef.current = [fresh, ...conversationsRef.current];
    activeIdRef.current = fresh.id;
    setConversations((prev) => [fresh, ...prev]);
    setActiveId(fresh.id);
    return fresh.id;
  }, [settings.language]);

  const handleStopSpeaking = useCallback(() => {
    clearResumeTimer();
    if (isSpeakingRef.current) {
      lastSpokenEndedAtRef.current = Date.now();
    }
    isSpeakingRef.current = false;
    stopVoicePlayback();
  }, [clearResumeTimer, stopVoicePlayback]);

  // Forward refs so voice callbacks always invoke the latest startRecording/handleSendMessage without circular hooks
  const startRecordingRef = useRef<() => Promise<void>>(async () => {});
  const sendMessageRef = useRef<(text: string, explicitConvId?: string) => Promise<void>>(async () => {});

  const scheduleResumeListening = useCallback(
    (delayMs = 750) => {
      clearResumeTimer();
      resumeTimerRef.current = window.setTimeout(() => {
        if (
          voiceChatActiveRef.current &&
          screenRef.current === 'chat' &&
          !isMicMutedRef.current &&
          !isSpeakingRef.current &&
          !isSendingRef.current &&
          document.visibilityState === 'visible'
        ) {
          void startRecordingRef.current();
        }
      }, delayMs);
    },
    [clearResumeTimer],
  );

  // Echo guard: ignore transcripts bounced back from device speaker matching Naira's last reply
  const isLikelySelfEcho = useCallback((transcript: string): boolean => {
    const lastSpoken = lastSpokenTextRef.current;
    if (!lastSpoken) return false;
    const elapsed = Date.now() - lastSpokenEndedAtRef.current;
    if (elapsed > 4500) return false;

    const norm = (s: string) =>
      s
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s]/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    const heard = norm(transcript);
    const spoken = norm(lastSpoken);
    if (!heard || heard.length < 4) return false;
    if (spoken.includes(heard)) return true;

    const heardWords = heard.split(' ').filter((w) => w.length > 2);
    if (heardWords.length >= 3) {
      const spokenSet = new Set(spoken.split(' '));
      const overlap = heardWords.filter((w) => spokenSet.has(w)).length;
      if (overlap / heardWords.length >= 0.75) return true;
    }
    return false;
  }, []);

  const handleVoiceTranscript = useCallback(
    (transcript: string) => {
      const cleaned = transcript.trim();
      if (!cleaned) {
        if (voiceChatActiveRef.current && !isMicMutedRef.current && !isSpeakingRef.current && !isSendingRef.current) {
          scheduleResumeListening(420);
        }
        return;
      }

      // Never respond to Naira's own spoken voice or overlap an in-flight request
      if (isSendingRef.current) return;
      if (isSpeakingRef.current || isLikelySelfEcho(cleaned)) {
        if (voiceChatActiveRef.current && !isMicMutedRef.current && !isSpeakingRef.current) {
          scheduleResumeListening(500);
        }
        return;
      }

      lastSpokenTextRef.current = '';
      screenRef.current = 'chat';
      setScreen('chat');
      void sendMessageRef.current(cleaned);
    },
    [isLikelySelfEcho, scheduleResumeListening],
  );

  // Keep hands-free listening alive across silent pauses until the user presses Stop or hits a fatal error
  const handleNoSpeech = useCallback(() => {
    if (
      voiceChatActiveRef.current &&
      screenRef.current === 'chat' &&
      !isMicMutedRef.current &&
      !isSpeakingRef.current &&
      !isSendingRef.current &&
      document.visibilityState === 'visible'
    ) {
      scheduleResumeListening(420);
    }
  }, [scheduleResumeListening]);

  const handleFatalMicError = useCallback(() => {
    clearResumeTimer();
    voiceChatActiveRef.current = false;
    isMicMutedRef.current = false;
    setIsVoiceChatActive(false);
    setIsMicMuted(false);
  }, [clearResumeTimer]);

  const errorMessages = useMemo(
    () => ({
      permission: copy.micErrorPermission,
      unsupported: copy.micErrorUnsupported,
      httpsRequired: copy.micErrorHttps,
      micBusy: copy.micErrorBusy,
      noSpeech: copy.micErrorNoSpeech,
      network: copy.micErrorNetwork,
    }),
    [
      copy.micErrorBusy,
      copy.micErrorHttps,
      copy.micErrorNetwork,
      copy.micErrorNoSpeech,
      copy.micErrorPermission,
      copy.micErrorUnsupported,
    ],
  );

  const recorder = useVoiceRecorder({
    language: settings.language,
    handsFree: isVoiceChatActive,
    onTranscriptReady: handleVoiceTranscript,
    onNoSpeech: handleNoSpeech,
    onFatalError: handleFatalMicError,
    errorMessages,
  });

  useEffect(() => {
    startRecordingRef.current = recorder.startRecording;
  }, [recorder.startRecording]);

  const endVoiceChat = useCallback(() => {
    clearResumeTimer();
    voiceChatActiveRef.current = false;
    isMicMutedRef.current = false;
    lastSpokenTextRef.current = '';
    setIsVoiceChatActive(false);
    setIsMicMuted(false);
    recorder.abortRecording();
  }, [clearResumeTimer, recorder]);

  // Only work while the app is open and visible — pause immediately if backgrounded or screen locks
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        if (voiceChatActiveRef.current || isSpeakingRef.current) {
          clearResumeTimer();
          isSpeakingRef.current = false;
          stopVoicePlayback();
          recorder.abortRecording();
          if (voiceChatActiveRef.current) {
            voiceChatActiveRef.current = false;
            isMicMutedRef.current = false;
            setIsVoiceChatActive(false);
            setIsMicMuted(false);
            setVoiceChatNotice(copy.voiceChatPausedBg);
          }
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [clearResumeTimer, copy.voiceChatPausedBg, recorder, stopVoicePlayback]);

  const handleNewChat = useCallback(() => {
    handleStopSpeaking();
    endVoiceChat();
    const fresh = createNewConversation(settings.language);
    setConversations((prev) => [fresh, ...prev]);
    setActiveId(fresh.id);
    setScreen('chat');
  }, [endVoiceChat, handleStopSpeaking, settings.language]);

  const handleSendMessage = useCallback(
    async (rawText: string, explicitConvId?: string) => {
      const text = rawText.trim();
      if (!text || isSendingRef.current) return;

      clearResumeTimer();
      recorder.abortRecording();
      handleStopSpeaking();
      unlockAudio(true);

      const targetId = explicitConvId || ensureActiveConversation();
      const existing = conversationsRef.current.find((c) => c.id === targetId);
      const priorMessages = (existing?.messages || []).filter((m) => !m.isError);

      const userMsg: ChatMessage = {
        id: createId('msg'),
        role: 'user',
        content: text,
        createdAt: Date.now(),
        language: settings.language,
      };

      const nextApiMessages = [...priorMessages, userMsg].map((m) => ({
        role: m.role,
        content: m.content,
      }));

      setConversations((prev) => {
        const found = prev.some((c) => c.id === targetId);
        if (!found) {
          const fresh: Conversation = {
            id: targetId,
            title: makeConversationTitle(text),
            createdAt: Date.now(),
            updatedAt: Date.now(),
            messages: [userMsg],
          };
          return [fresh, ...prev];
        }
        return prev
          .map((c) => {
            if (c.id !== targetId) return c;
            const cleanPrev = c.messages.filter((m) => !(m.isError && m.id === c.messages[c.messages.length - 1]?.id));
            return {
              ...c,
              title: cleanPrev.length === 0 ? makeConversationTitle(text) : c.title,
              updatedAt: Date.now(),
              messages: [...cleanPrev, userMsg],
            };
          })
          .sort((a, b) => b.updatedAt - a.updatedAt);
      });

      isSendingRef.current = true;
      setIsSending(true);

      try {
        const recentContextSummary = settings.memoryEnabled
          ? buildRecentContextSummary(conversationsRef.current, targetId)
          : '';

        const response = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messages: nextApiMessages,
            language: settings.language,
            voiceGender: settings.voiceGender,
            tone: settings.tone,
            userName: userNameRef.current,
            memories: settings.memoryEnabled
              ? memoriesRef.current.slice(0, 30).map((m) => ({ text: m.text, category: m.category }))
              : [],
            recentContextSummary,
          }),
        });

        const data = (await response.json()) as { reply?: string; error?: string };

        if (!response.ok || !data.reply) {
          const errorText = data.error || 'Could not reach NAIRA AI right now. Please try again.';
          const errMsg: ChatMessage = {
            id: createId('err'),
            role: 'assistant',
            content: errorText,
            createdAt: Date.now(),
            language: settings.language,
            isError: true,
          };
          setConversations((prev) =>
            prev.map((c) =>
              c.id === targetId
                ? { ...c, updatedAt: Date.now(), messages: [...c.messages, errMsg] }
                : c,
            ),
          );
          if (voiceChatActiveRef.current) {
            voiceChatActiveRef.current = false;
            isMicMutedRef.current = false;
            setIsVoiceChatActive(false);
            setIsMicMuted(false);
            setVoiceChatNotice(errorText);
          }
          return;
        }

        const replyMsg: ChatMessage = {
          id: createId('msg'),
          role: 'assistant',
          content: data.reply,
          createdAt: Date.now(),
          language: settings.language,
        };

        setConversations((prev) =>
          prev
            .map((c) =>
              c.id === targetId
                ? { ...c, updatedAt: Date.now(), messages: [...c.messages, replyMsg] }
                : c,
            )
            .sort((a, b) => b.updatedAt - a.updatedAt),
        );

        // Speak every AI response aloud unless speaker is muted; always abort mic before speaking to avoid echo
        const shouldSpeakAloud = !isSpeakerMutedRef.current && (settings.autoSpeak || voiceChatActiveRef.current);
        if (shouldSpeakAloud) {
          recorder.abortRecording();
          lastSpokenTextRef.current = replyMsg.content;
          isSpeakingRef.current = true;
          speak({
            id: replyMsg.id,
            text: replyMsg.content,
            language: settings.language,
            voiceGender: settings.voiceGender,
            preferredVoiceURI,
            speechRate: settings.speechRate,
            onComplete: () => {
              isSpeakingRef.current = false;
              lastSpokenEndedAtRef.current = Date.now();
              // Acoustic cooldown (750ms) lets speaker echo die down before listening again
              if (
                voiceChatActiveRef.current &&
                !isMicMutedRef.current &&
                screenRef.current === 'chat' &&
                document.visibilityState === 'visible'
              ) {
                scheduleResumeListening(750);
              }
            },
          });
        } else if (
          voiceChatActiveRef.current &&
          !isMicMutedRef.current &&
          screenRef.current === 'chat' &&
          document.visibilityState === 'visible'
        ) {
          // If speaker is muted in hands-free mode, still return cleanly to listening mode
          scheduleResumeListening(450);
        }

        // Background extraction of safe, non-sensitive preferences & details
        if (settings.memoryEnabled && !containsSensitiveInfo(text)) {
          void fetch('/api/memory/extract', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              userMessage: text,
              assistantReply: replyMsg.content,
              existingMemories: memoriesRef.current.slice(0, 25).map((m) => m.text),
              language: settings.language,
            }),
          })
            .then((r) => (r.ok ? r.json() : null))
            .then(
              (
                extracted: {
                  detectedName?: string;
                  memories?: Array<{ text: string; category: MemoryCategory }>;
                } | null,
              ) => {
                if (!extracted) return;
                if (extracted.detectedName && !userNameRef.current && !containsSensitiveInfo(extracted.detectedName)) {
                  const cleanName = sanitizeMemoryText(extracted.detectedName, 40);
                  if (cleanName) {
                    setUserName(cleanName);
                    setHasCompletedNameStep(true);
                  }
                }
                if (Array.isArray(extracted.memories)) {
                  for (const item of extracted.memories) {
                    if (item?.text && !containsSensitiveInfo(item.text)) {
                      handleAddMemory(item.text, item.category || 'general', 'auto');
                    }
                  }
                }
              },
            )
            .catch(() => {
              // Silent background failure — never disrupt chat
            });
        }
      } catch {
        const netText =
          settings.language === 'hi'
            ? 'नेटवर्क में समस्या आ गई। कृपया इंटरनेट जाँचकर फिर से कोशिश करें।'
            : 'Network connection lost. Please check your connection and try again.';
        const netErr: ChatMessage = {
          id: createId('err'),
          role: 'assistant',
          content: netText,
          createdAt: Date.now(),
          language: settings.language,
          isError: true,
        };
        setConversations((prev) =>
          prev.map((c) =>
            c.id === targetId
              ? { ...c, updatedAt: Date.now(), messages: [...c.messages, netErr] }
              : c,
          ),
        );
        if (voiceChatActiveRef.current) {
          voiceChatActiveRef.current = false;
          isMicMutedRef.current = false;
          setIsVoiceChatActive(false);
          setIsMicMuted(false);
          setVoiceChatNotice(netText);
        }
      } finally {
        isSendingRef.current = false;
        setIsSending(false);
      }
    },
    [
      clearResumeTimer,
      ensureActiveConversation,
      handleAddMemory,
      handleStopSpeaking,
      preferredVoiceURI,
      recorder,
      scheduleResumeListening,
      settings.autoSpeak,
      settings.language,
      settings.memoryEnabled,
      settings.speechRate,
      settings.tone,
      settings.voiceGender,
      speak,
      unlockAudio,
    ],
  );

  useEffect(() => {
    sendMessageRef.current = handleSendMessage;
  }, [handleSendMessage]);

  const handleToggleMic = useCallback(() => {
    setVoiceChatNotice(null);
    // Barge-in: if Naira is speaking, stop speech immediately before recording user
    if (playbackStatus === 'playing' || playbackStatus === 'loading') {
      handleStopSpeaking();
    }
    unlockAudio(true);
    if (isMicMutedRef.current) {
      isMicMutedRef.current = false;
      setIsMicMuted(false);
    }
    recorder.toggleRecording();
  }, [handleStopSpeaking, playbackStatus, recorder, unlockAudio]);

  const handleToggleVoiceChat = useCallback(() => {
    setVoiceChatNotice(null);
    if (voiceChatActiveRef.current) {
      endVoiceChat();
      handleStopSpeaking();
      return;
    }

    // Stop any previous speech first, THEN prime speechSynthesis inside this user tap gesture
    handleStopSpeaking();
    unlockAudio(true);
    clearVoiceError();
    recorder.clearError();

    ensureActiveConversation();
    screenRef.current = 'chat';
    voiceChatActiveRef.current = true;
    isMicMutedRef.current = false;
    isSpeakerMutedRef.current = false;
    lastSpokenTextRef.current = '';

    setScreen('chat');
    setIsMicMuted(false);
    setIsSpeakerMuted(false);
    if (!settings.autoSpeak) {
      updateSettings({ autoSpeak: true });
    }
    setIsVoiceChatActive(true);
    // Start microphone synchronously inside the tap gesture so Android Chrome opens the prompt reliably
    void recorder.startRecording();
  }, [
    clearVoiceError,
    endVoiceChat,
    ensureActiveConversation,
    handleStopSpeaking,
    recorder,
    settings.autoSpeak,
    unlockAudio,
    updateSettings,
  ]);

  const handleToggleMicMute = useCallback(() => {
    setIsMicMuted((prev) => {
      const next = !prev;
      isMicMutedRef.current = next;
      if (next) {
        clearResumeTimer();
        recorder.abortRecording();
      } else if (
        voiceChatActiveRef.current &&
        !isSpeakingRef.current &&
        !isSendingRef.current &&
        screenRef.current === 'chat'
      ) {
        void startRecordingRef.current();
      }
      return next;
    });
  }, [clearResumeTimer, recorder]);

  const handleToggleSpeakerMute = useCallback(() => {
    setIsSpeakerMuted((prev) => {
      const next = !prev;
      isSpeakerMutedRef.current = next;
      if (next) {
        handleStopSpeaking();
        if (voiceChatActiveRef.current && !isMicMutedRef.current && !isSendingRef.current) {
          scheduleResumeListening(420);
        }
      }
      return next;
    });
  }, [handleStopSpeaking, scheduleResumeListening]);

  const handleToggleAutoSpeak = useCallback(() => {
    unlockAudio(false);
    setSettings((prev) => {
      const next = !prev.autoSpeak;
      if (!next) {
        handleStopSpeaking();
      }
      return { ...prev, autoSpeak: next };
    });
  }, [handleStopSpeaking, unlockAudio]);

  const handleRetryLast = useCallback(() => {
    if (!activeConversation) return;
    const lastUser = [...activeConversation.messages].reverse().find((m) => m.role === 'user');
    if (!lastUser) return;
    setConversations((prev) =>
      prev.map((c) =>
        c.id === activeConversation.id
          ? { ...c, messages: c.messages.filter((m) => !m.isError) }
          : c,
      ),
    );
    void handleSendMessage(lastUser.content, activeConversation.id);
  }, [activeConversation, handleSendMessage]);

  const handleStartChat = useCallback(
    (starterPrompt?: string) => {
      unlockAudio();
      if (starterPrompt) {
        const fresh = createNewConversation(settings.language);
        fresh.title = makeConversationTitle(starterPrompt);
        setConversations((prev) => [fresh, ...prev]);
        setActiveId(fresh.id);
        setScreen('chat');
        void handleSendMessage(starterPrompt, fresh.id);
      } else {
        ensureActiveConversation();
        setScreen('chat');
      }
    },
    [ensureActiveConversation, handleSendMessage, settings.language, unlockAudio],
  );

  const handleSpeakMessage = useCallback(
    (msg: ChatMessage) => {
      unlockAudio(false);
      speak({
        id: msg.id,
        text: msg.content,
        language: settings.language,
        voiceGender: settings.voiceGender,
        preferredVoiceURI,
        speechRate: settings.speechRate,
      });
    },
    [
      preferredVoiceURI,
      settings.language,
      settings.speechRate,
      settings.voiceGender,
      speak,
      unlockAudio,
    ],
  );

  const handleTestVoice = useCallback(() => {
    unlockAudio(false);
    speak({
      id: '__settings_voice_test__',
      text: userName ? copy.testSampleTextNamed(userName) : copy.testSampleText,
      language: settings.language,
      voiceGender: settings.voiceGender,
      preferredVoiceURI,
      speechRate: settings.speechRate,
    });
  }, [
    copy,
    preferredVoiceURI,
    settings.language,
    settings.speechRate,
    settings.voiceGender,
    speak,
    unlockAudio,
    userName,
  ]);

  const handleDeleteConversation = useCallback(
    (id: string) => {
      setConversations((prev) => {
        const remaining = prev.filter((c) => c.id !== id);
        if (activeId === id) {
          setActiveId(remaining[0]?.id || null);
        }
        return remaining;
      });
    },
    [activeId],
  );

  const handleRenameConversation = useCallback((id: string, title: string) => {
    setConversations((prev) =>
      prev.map((c) => (c.id === id ? { ...c, title } : c)),
    );
  }, []);

  const handleClearAllHistory = useCallback(() => {
    handleStopSpeaking();
    endVoiceChat();
    setConversations([]);
    setActiveId(null);
  }, [endVoiceChat, handleStopSpeaking]);

  const handleLanguageChange = useCallback(
    (lang: Language) => {
      updateSettings({ language: lang });
      // If hands-free listening is active, switch recognition language live on Android/desktop Chrome
      if (
        voiceChatActiveRef.current &&
        !isMicMutedRef.current &&
        !isSpeakingRef.current &&
        !isSendingRef.current &&
        screenRef.current === 'chat'
      ) {
        recorder.abortRecording();
        scheduleResumeListening(250);
      }
    },
    [recorder, scheduleResumeListening, updateSettings],
  );

  const handleVoiceGenderChange = useCallback(
    (gender: VoiceGender) => updateSettings({ voiceGender: gender }),
    [updateSettings],
  );

  const navigateScreen = useCallback(
    (next: ScreenId) => {
      if (next !== 'chat' && isVoiceChatActive) {
        endVoiceChat();
      }
      setScreen(next);
    },
    [endVoiceChat, isVoiceChatActive],
  );

  const mobileTitle =
    screen === 'history'
      ? copy.historyTitle
      : screen === 'settings'
        ? copy.settingsTitle
        : copy.brand;

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-[#FFF7F9] text-[#2A1A22]">
      {/* Desktop Left Navigation Sidebar */}
      <aside className="hidden lg:flex w-[280px] shrink-0 flex-col border-r border-[#F2DCE4] bg-white">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#F5E5EB]">
          <button
            type="button"
            onClick={() => navigateScreen('welcome')}
            className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0"
          >
            <CompanionAvatar gender={settings.voiceGender} size="xs" active={isSpeaking} />
            <span className="font-display text-lg font-bold tracking-tight text-[#2A1A22]">
              {copy.brand}
            </span>
          </button>
        </div>

        <div className="p-4">
          <button
            type="button"
            onClick={handleNewChat}
            className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl bg-[#D63B74] px-4 text-sm font-semibold text-white shadow-[0_8px_20px_-10px_rgba(214,59,116,0.5)] transition-colors hover:bg-[#B92D61] whitespace-nowrap"
          >
            <MessageSquarePlus className="h-4 w-4" />
            <span>{copy.newChat}</span>
          </button>
        </div>

        {/* Recent Chats List inside Sidebar */}
        <div className="flex-1 overflow-y-auto px-3 pb-3">
          <p className="px-2 pb-2 text-xs font-medium text-[#6E5661]">
            {copy.recentChats}
          </p>
          {conversations.length === 0 ? (
            <p className="px-2 py-3 text-xs text-[#9C838F]">
              {copy.noHistoryTitle}
            </p>
          ) : (
            <div className="flex flex-col gap-0.5">
              {conversations.slice(0, 14).map((conv) => {
                const isSelected = screen === 'chat' && conv.id === activeId;
                return (
                  <button
                    key={conv.id}
                    type="button"
                    onClick={() => {
                      setActiveId(conv.id);
                      navigateScreen('chat');
                    }}
                    className={`min-h-[42px] w-full truncate rounded-xl px-3 py-2 text-left text-sm transition-colors ${
                      isSelected
                        ? 'bg-[#FDEEF3] font-semibold text-[#D63B74]'
                        : 'text-[#2A1A22] hover:bg-[#FFF7F9]'
                    }`}
                  >
                    {conv.title}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Sidebar Bottom Nav */}
        <nav className="border-t border-[#F5E5EB] p-3 flex flex-col gap-1">
          <PWAInstallButton language={settings.language} className="mb-1 w-full" />
          <button
            type="button"
            onClick={() => navigateScreen('welcome')}
            className={`flex min-h-[42px] items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors whitespace-nowrap ${
              screen === 'welcome' ? 'bg-[#FDEEF3] text-[#D63B74]' : 'text-[#6E5661] hover:bg-[#FFF7F9] hover:text-[#2A1A22]'
            }`}
          >
            <Home className="h-4 w-4" />
            <span>{copy.navHome}</span>
          </button>
          <button
            type="button"
            onClick={() => navigateScreen('history')}
            className={`flex min-h-[42px] items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors whitespace-nowrap ${
              screen === 'history' ? 'bg-[#FDEEF3] text-[#D63B74]' : 'text-[#6E5661] hover:bg-[#FFF7F9] hover:text-[#2A1A22]'
            }`}
          >
            <Clock3 className="h-4 w-4" />
            <span>{copy.navHistory}</span>
          </button>
          <button
            type="button"
            onClick={() => navigateScreen('settings')}
            className={`flex min-h-[42px] items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors whitespace-nowrap ${
              screen === 'settings' ? 'bg-[#FDEEF3] text-[#D63B74]' : 'text-[#6E5661] hover:bg-[#FFF7F9] hover:text-[#2A1A22]'
            }`}
          >
            <Settings className="h-4 w-4" />
            <span>{copy.navSettings}</span>
          </button>
        </nav>
      </aside>

      {/* Main Content Shell */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Compact Mobile Top App Bar (56px, shown on sub-screens) */}
        {screen !== 'welcome' && (
          <header className="flex lg:hidden h-14 shrink-0 items-center justify-between border-b border-[#F2DCE4] bg-white/95 px-2.5 backdrop-blur-md pt-safe">
            <button
              type="button"
              onClick={() => navigateScreen('welcome')}
              className="flex min-h-[44px] items-center gap-2 px-1 whitespace-nowrap shrink-0"
            >
              <CompanionAvatar
                gender={settings.voiceGender}
                size="xs"
                active={isSending || isSpeaking || recorder.isListening}
              />
              <span className="font-display text-base font-bold tracking-tight text-[#2A1A22] truncate">
                {mobileTitle}
              </span>
            </button>

            <div className="flex items-center gap-0.5 shrink-0">
              {screen === 'chat' && (
                <>
                  <button
                    type="button"
                    onClick={handleToggleVoiceChat}
                    aria-label={isVoiceChatActive ? copy.voiceChatEnd : copy.voiceChatStart}
                    title={isVoiceChatActive ? copy.voiceChatEnd : copy.voiceChatStart}
                    className={`flex h-11 w-11 items-center justify-center rounded-xl transition-colors ${
                      isVoiceChatActive
                        ? 'bg-[#D63B74] text-white'
                        : 'text-[#D63B74] hover:bg-[#FDEEF3]'
                    }`}
                  >
                    <AudioLines className="h-5 w-5" />
                  </button>

                  <button
                    type="button"
                    onClick={handleToggleAutoSpeak}
                    aria-label={settings.autoSpeak ? copy.voiceOn : copy.voiceOff}
                    title={settings.autoSpeak ? copy.voiceOn : copy.voiceOff}
                    className={`flex h-11 w-11 items-center justify-center rounded-xl transition-colors ${
                      settings.autoSpeak ? 'text-[#D63B74] hover:bg-[#FDEEF3]' : 'text-[#9C838F] hover:bg-[#FDEEF3]'
                    }`}
                  >
                    {settings.autoSpeak ? <Volume2 className="h-5 w-5" /> : <VolumeX className="h-5 w-5" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleLanguageChange(settings.language === 'en' ? 'hi' : 'en')}
                    className="min-h-[36px] rounded-xl bg-[#FDEEF3] px-2.5 text-xs font-semibold text-[#D63B74] whitespace-nowrap"
                  >
                    {settings.language === 'en' ? 'हिन्दी' : 'EN'}
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={handleNewChat}
                aria-label={copy.newChat}
                className="flex h-11 w-11 items-center justify-center rounded-xl text-[#D63B74] hover:bg-[#FDEEF3]"
              >
                <MessageSquarePlus className="h-5 w-5" />
              </button>
            </div>
          </header>
        )}

        {/* Active Screen Viewport */}
        <main className="min-h-0 flex-1 overflow-hidden">
          {screen === 'welcome' && (
            <WelcomeScreen
              settings={settings}
              userName={userName}
              showNamePrompt={!hasCompletedNameStep}
              hasHistory={conversations.length > 0}
              onSaveUserName={handleSaveUserName}
              onLanguageChange={handleLanguageChange}
              onVoiceGenderChange={handleVoiceGenderChange}
              onStartChat={handleStartChat}
              onOpenHistory={() => navigateScreen('history')}
            />
          )}

          {screen === 'chat' && (
            <ChatScreen
              messages={activeConversation?.messages || []}
              settings={settings}
              userName={userName}
              isSending={isSending}
              isVoiceChatActive={isVoiceChatActive}
              isMicMuted={isMicMuted}
              isSpeakerMuted={isSpeakerMuted}
              voiceChatNotice={voiceChatNotice}
              onToggleVoiceChat={handleToggleVoiceChat}
              onToggleMicMute={handleToggleMicMute}
              onToggleSpeakerMute={handleToggleSpeakerMute}
              onClearVoiceChatNotice={() => setVoiceChatNotice(null)}
              onToggleAutoSpeak={handleToggleAutoSpeak}
              onSendMessage={(text) => void handleSendMessage(text)}
              onRetryLast={handleRetryLast}
              onLanguageChange={handleLanguageChange}
              onToggleVoiceGender={() =>
                handleVoiceGenderChange(settings.voiceGender === 'female' ? 'male' : 'female')
              }
              recorderState={recorder.state}
              interimText={recorder.interimText}
              recorderError={recorder.errorMessage}
              onToggleMic={handleToggleMic}
              onClearRecorderError={recorder.clearError}
              playingMessageId={playingMessageId}
              playbackStatus={playbackStatus}
              voiceError={voiceError}
              onSpeakMessage={handleSpeakMessage}
              onStopSpeaking={() => {
                handleStopSpeaking();
                if (voiceChatActiveRef.current && !isMicMutedRef.current) {
                  scheduleResumeListening(500);
                }
              }}
              onClearVoiceError={clearVoiceError}
            />
          )}

          {screen === 'history' && (
            <HistoryScreen
              conversations={conversations}
              activeConversationId={activeId}
              language={settings.language}
              onSelectConversation={(id) => {
                setActiveId(id);
                navigateScreen('chat');
              }}
              onNewChat={handleNewChat}
              onDeleteConversation={handleDeleteConversation}
              onRenameConversation={handleRenameConversation}
            />
          )}

          {screen === 'settings' && (
            <SettingsScreen
              settings={settings}
              userName={userName}
              memories={memories}
              conversationCount={conversations.length}
              availableVoices={availableVoices}
              ttsSupported={ttsSupported}
              voicesLoaded={voicesLoaded}
              voiceError={voiceError}
              onClearVoiceError={clearVoiceError}
              onUpdateSettings={updateSettings}
              onSaveUserName={handleSaveUserName}
              onAddMemory={(text) => handleAddMemory(text, 'preference', 'manual')}
              onEditMemory={handleEditMemory}
              onDeleteMemory={handleDeleteMemory}
              onClearAllMemory={handleClearAllMemory}
              onTestVoice={handleTestVoice}
              isTestingVoice={playingMessageId === '__settings_voice_test__' && isSpeaking}
              isTestingLoading={playingMessageId === '__settings_voice_test__' && isLoadingVoice}
              onClearAllHistory={handleClearAllHistory}
            />
          )}
        </main>

        {/* Mobile Bottom Tab Bar */}
        {screen !== 'welcome' && (
          <nav className="grid lg:hidden grid-cols-3 shrink-0 border-t border-[#F2DCE4] bg-white/95 backdrop-blur-md pb-safe">
            <button
              type="button"
              onClick={() => navigateScreen('chat')}
              className={`flex min-h-[56px] flex-col items-center justify-center gap-0.5 transition-colors ${
                screen === 'chat' ? 'text-[#D63B74]' : 'text-[#6E5661]'
              }`}
            >
              <MessageCircle className={`h-5 w-5 ${screen === 'chat' ? 'fill-[#FDEEF3]' : ''}`} />
              <span className="text-[11px] font-medium whitespace-nowrap">{copy.navChat}</span>
            </button>

            <button
              type="button"
              onClick={() => navigateScreen('history')}
              className={`flex min-h-[56px] flex-col items-center justify-center gap-0.5 transition-colors ${
                screen === 'history' ? 'text-[#D63B74]' : 'text-[#6E5661]'
              }`}
            >
              <Clock3 className="h-5 w-5" />
              <span className="text-[11px] font-medium whitespace-nowrap">{copy.navHistory}</span>
            </button>

            <button
              type="button"
              onClick={() => navigateScreen('settings')}
              className={`flex min-h-[56px] flex-col items-center justify-center gap-0.5 transition-colors ${
                screen === 'settings' ? 'text-[#D63B74]' : 'text-[#6E5661]'
              }`}
            >
              <Settings className="h-5 w-5" />
              <span className="text-[11px] font-medium whitespace-nowrap">{copy.navSettings}</span>
            </button>
          </nav>
        )}
      </div>

      <OfflineIndicator language={settings.language} />
    </div>
  );
}
