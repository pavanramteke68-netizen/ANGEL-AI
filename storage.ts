import type { AppSettings, Conversation, Language, MemoryCategory, MemoryItem } from '../types/naira';
import { containsSensitiveInfo, sanitizeMemoryText } from './privacy';

const STORAGE_KEYS = {
  conversations: 'naira_ai_conversations_v1',
  settings: 'naira_ai_settings_v1',
  activeId: 'naira_ai_active_id_v1',
  userName: 'naira_ai_user_name_v1',
  memories: 'naira_ai_memories_v1',
  onboardedName: 'naira_ai_name_asked_v1',
} as const;

export const DEFAULT_SETTINGS: AppSettings = {
  language: 'en',
  voiceGender: 'female',
  femaleVoice: 'Kore',
  maleVoice: 'Puck',
  autoSpeak: true,
  speechRate: 1.0,
  tone: 'warm',
  memoryEnabled: true,
};

const VALID_CATEGORIES = new Set<MemoryCategory>([
  'preference',
  'personal',
  'goal',
  'routine',
  'interest',
  'general',
]);

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.settings);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      language: parsed.language === 'hi' ? 'hi' : 'en',
      voiceGender: parsed.voiceGender === 'male' ? 'male' : 'female',
      femaleVoice: parsed.femaleVoice === 'Zephyr' ? 'Zephyr' : 'Kore',
      maleVoice: parsed.maleVoice === 'Charon' ? 'Charon' : 'Puck',
      femaleVoiceURI: typeof parsed.femaleVoiceURI === 'string' ? parsed.femaleVoiceURI : undefined,
      maleVoiceURI: typeof parsed.maleVoiceURI === 'string' ? parsed.maleVoiceURI : undefined,
      autoSpeak: typeof parsed.autoSpeak === 'boolean' ? parsed.autoSpeak : true,
      speechRate:
        typeof parsed.speechRate === 'number' && parsed.speechRate >= 0.75 && parsed.speechRate <= 1.35
          ? parsed.speechRate
          : 1.0,
      tone: parsed.tone === 'simple' || parsed.tone === 'playful' ? parsed.tone : 'warm',
      memoryEnabled: typeof parsed.memoryEnabled === 'boolean' ? parsed.memoryEnabled : true,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(STORAGE_KEYS.settings, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadUserName(): string {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.userName) || '';
    const cleaned = sanitizeMemoryText(raw, 40);
    return containsSensitiveInfo(cleaned) ? '' : cleaned;
  } catch {
    return '';
  }
}

export function saveUserName(name: string): void {
  try {
    const cleaned = sanitizeMemoryText(name, 40);
    if (!cleaned || containsSensitiveInfo(cleaned)) {
      localStorage.removeItem(STORAGE_KEYS.userName);
    } else {
      localStorage.setItem(STORAGE_KEYS.userName, cleaned);
    }
  } catch {
    // Ignore
  }
}

export function loadHasCompletedNameStep(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEYS.onboardedName) === '1';
  } catch {
    return false;
  }
}

export function saveHasCompletedNameStep(done: boolean): void {
  try {
    if (done) localStorage.setItem(STORAGE_KEYS.onboardedName, '1');
    else localStorage.removeItem(STORAGE_KEYS.onboardedName);
  } catch {
    // Ignore
  }
}

export function loadMemories(): MemoryItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.memories);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as MemoryItem[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((m) => m && typeof m.id === 'string' && typeof m.text === 'string')
      .map((m) => ({
        id: m.id,
        text: sanitizeMemoryText(m.text),
        category: VALID_CATEGORIES.has(m.category) ? m.category : 'general',
        createdAt: typeof m.createdAt === 'number' ? m.createdAt : Date.now(),
        updatedAt: typeof m.updatedAt === 'number' ? m.updatedAt : Date.now(),
        source: m.source === 'manual' ? ('manual' as const) : ('auto' as const),
      }))
      .filter((m) => m.text.length > 0 && !containsSensitiveInfo(m.text))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 60);
  } catch {
    return [];
  }
}

export function saveMemories(memories: MemoryItem[]): void {
  try {
    const safe = memories
      .map((m) => ({ ...m, text: sanitizeMemoryText(m.text) }))
      .filter((m) => m.text.length > 0 && !containsSensitiveInfo(m.text))
      .slice(0, 60);
    localStorage.setItem(STORAGE_KEYS.memories, JSON.stringify(safe));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadConversations(): Conversation[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.conversations);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Conversation[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((c) => c && typeof c.id === 'string' && Array.isArray(c.messages))
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  } catch {
    return [];
  }
}

export function saveConversations(conversations: Conversation[]): void {
  try {
    localStorage.setItem(STORAGE_KEYS.conversations, JSON.stringify(conversations));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadActiveConversationId(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEYS.activeId);
  } catch {
    return null;
  }
}

export function saveActiveConversationId(id: string | null): void {
  try {
    if (id) localStorage.setItem(STORAGE_KEYS.activeId, id);
    else localStorage.removeItem(STORAGE_KEYS.activeId);
  } catch {
    // Ignore
  }
}

export function createId(prefix = 'id'): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function createNewConversation(language: Language): Conversation {
  const now = Date.now();
  return {
    id: createId('chat'),
    title: language === 'hi' ? 'नई बातचीत' : 'New Conversation',
    createdAt: now,
    updatedAt: now,
    messages: [],
  };
}

export function makeConversationTitle(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return 'New Conversation';
  return clean.length > 42 ? `${clean.slice(0, 42)}…` : clean;
}

export function buildRecentContextSummary(
  conversations: Conversation[],
  excludeId: string | null,
): string {
  const otherChats = conversations
    .filter((c) => c.id !== excludeId && c.messages.length > 0)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 4);

  if (otherChats.length === 0) return '';

  const lines: string[] = [];
  for (const chat of otherChats) {
    const cleanMsgs = chat.messages.filter((m) => !m.isError).slice(-2);
    const snippet = cleanMsgs
      .map((m) => `${m.role === 'user' ? 'User' : 'Naira'}: ${sanitizeMemoryText(m.content, 110)}`)
      .filter((part) => !containsSensitiveInfo(part))
      .join(' | ');
    if (snippet) {
      lines.push(`- ${sanitizeMemoryText(chat.title, 48)}: ${snippet}`);
    }
  }

  return lines.join('\n').slice(0, 900);
}

export function formatRelativeDate(timestamp: number, language: Language, todayLabel: string, yesterdayLabel: string): string {
  const date = new Date(timestamp);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfDate) / 86_400_000);

  if (diffDays === 0) return todayLabel;
  if (diffDays === 1) return yesterdayLabel;
  return date.toLocaleDateString(language === 'hi' ? 'hi-IN' : 'en-IN', {
    day: 'numeric',
    month: 'short',
  });
}

export function formatTime(timestamp: number, language: Language): string {
  return new Date(timestamp).toLocaleTimeString(language === 'hi' ? 'hi-IN' : 'en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
}
