export type Language = 'en' | 'hi';

export type VoiceGender = 'female' | 'male';

export type CompanionTone = 'warm' | 'simple' | 'playful';

export type ScreenId = 'welcome' | 'chat' | 'history' | 'settings';

export type MemoryCategory = 'preference' | 'personal' | 'goal' | 'routine' | 'interest' | 'general';

export interface VoicePersona {
  id: string;
  gender: VoiceGender;
  nameEn: string;
  nameHi: string;
  descEn: string;
  descHi: string;
}

export interface MemoryItem {
  id: string;
  text: string;
  category: MemoryCategory;
  createdAt: number;
  updatedAt: number;
  source: 'auto' | 'manual';
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: number;
  language: Language;
  isError?: boolean;
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: ChatMessage[];
}

export interface AppSettings {
  language: Language;
  voiceGender: VoiceGender;
  femaleVoice: string;
  maleVoice: string;
  femaleVoiceURI?: string;
  maleVoiceURI?: string;
  autoSpeak: boolean;
  speechRate: number;
  tone: CompanionTone;
  memoryEnabled: boolean;
}
