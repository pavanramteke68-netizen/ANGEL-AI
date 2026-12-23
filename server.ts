import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const apiKey = process.env.GEMINI_API_KEY;

// Shared client for Gemini text & conversation (free-tier friendly gemini-helium)
const ai = new GoogleGenAI({
  apiKey,
  httpOptions: {
    headers: { 'User-Agent': 'aistudio-build' },
  },
});

// Dedicated v1beta client for Gemini Speech (TTS & Audio Transcription)
const audioAi = new GoogleGenAI({
  apiKey,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: { 'User-Agent': 'aistudio-build' },
  },
});

interface IncomingMessage {
  role: 'user' | 'assistant';
  content: string;
}

interface MemoryInputItem {
  text: string;
  category?: string;
}

interface ChatRequestBody {
  messages?: IncomingMessage[];
  language?: 'en' | 'hi';
  voiceGender?: 'female' | 'male';
  tone?: 'warm' | 'simple' | 'playful';
  userName?: string;
  memories?: MemoryInputItem[];
  recentContextSummary?: string;
}

interface MemoryExtractRequestBody {
  userMessage?: string;
  assistantReply?: string;
  existingMemories?: string[];
  language?: 'en' | 'hi';
}

const SERVER_SENSITIVE_PATTERN =
  /\b(password|passcode|passwd|pwd|pin\s*(code|number)?|otp|one[- ]time\s*password|cvv|cvc|security\s*code|card\s*number|credit\s*card|debit\s*card|bank\s*account|account\s*number|routing\s*number|ifsc|iban|swift\s*code|upi\s*pin|mpin|ssn|social\s*security|aadhaar|aadhar|pan\s*card|pan\s*number|passport\s*number|driver'?s?\s*licen[cs]e|api\s*key|secret\s*key|private\s*key|access\s*token|bearer\s*token|auth\s*token|seed\s*phrase|recovery\s*phrase|mnemonic|login\s*credentials)\b/i;

const SERVER_HINDI_SENSITIVE_PATTERN =
  /(पासवर्ड|पिन\s*नंबर|पिन\s*कोड|ओटीपी|सीवीवी|कार्ड\s*नंबर|बैंक\s*खाता|खाता\s*संख्या|आधार|पैन\s*नंबर|पासपोर्ट\s*नंबर|गुप्त\s*कुंजी)/i;

const SERVER_DIGIT_PATTERN = /(?:\d[ -]?){8,}/;
const SERVER_TOKEN_PATTERN = /\b(sk-[a-zA-Z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|ghp_[0-9A-Za-z]{16,}|Bearer\s+[A-Za-z0-9._-]{16,})\b/;

function isSensitiveServerText(text: string): boolean {
  const clean = text.trim();
  if (!clean) return false;
  return (
    SERVER_SENSITIVE_PATTERN.test(clean) ||
    SERVER_HINDI_SENSITIVE_PATTERN.test(clean) ||
    SERVER_DIGIT_PATTERN.test(clean) ||
    SERVER_TOKEN_PATTERN.test(clean)
  );
}

const ALLOWED_MEMORY_CATEGORIES = new Set([
  'preference',
  'personal',
  'goal',
  'routine',
  'interest',
  'general',
]);

interface TtsRequestBody {
  text?: string;
  language?: 'en' | 'hi';
  voiceGender?: 'female' | 'male';
  voiceName?: string;
}

interface TranscribeRequestBody {
  audioBase64?: string;
  mimeType?: string;
  language?: 'en' | 'hi';
}

const VALID_FEMALE_VOICES = new Set(['Kore', 'Zephyr']);
const VALID_MALE_VOICES = new Set(['Puck', 'Charon']);

function formatApiError(err: unknown): { status: number; message: string; code?: string } {
  const anyErr = err as { status?: number; statusCode?: number; message?: string; code?: string };
  const rawMessage = typeof anyErr?.message === 'string' ? anyErr.message : 'Unexpected server error.';
  const statusNum = Number(anyErr?.status || anyErr?.statusCode || 0);

  if (!process.env.GEMINI_API_KEY) {
    return {
      status: 503,
      code: 'MISSING_API_KEY',
      message: 'The AI service is not configured yet. Please check your API key in Settings > Secrets.',
    };
  }

  if (statusNum === 429 || rawMessage.includes('RESOURCE_EXHAUSTED')) {
    return {
      status: 429,
      code: 'RESOURCE_EXHAUSTED',
      message: 'Rate limit reached for the free tier right now. Please wait a few seconds and try again.',
    };
  }

  if (statusNum === 403 || rawMessage.includes('PERMISSION_DENIED') || rawMessage.includes('API_KEY_INVALID')) {
    return {
      status: 403,
      code: 'PERMISSION_DENIED',
      message: 'Could not connect to Gemini. Please verify your API key in Settings > Secrets.',
    };
  }

  if (statusNum === 404 || rawMessage.includes('NOT_FOUND')) {
    return {
      status: 404,
      code: 'NOT_FOUND',
      message: 'The requested AI model is currently unavailable. Please try again shortly.',
    };
  }

  return {
    status: statusNum >= 400 && statusNum < 600 ? statusNum : 500,
    message: rawMessage.length > 220 ? 'Something went wrong while contacting NAIRA AI. Please try again.' : rawMessage,
  };
}

function buildSystemInstruction(
  language: 'en' | 'hi',
  voiceGender: 'female' | 'male',
  tone: 'warm' | 'simple' | 'playful',
  userName?: string,
  memories?: string[],
  recentContextSummary?: string,
): string {
  const personaLine =
    voiceGender === 'male'
      ? 'You are NAIRA AI (speaking in a calm, friendly male companion voice mode). Be warm, supportive, respectful, and easy to talk to.'
      : 'You are NAIRA AI, a cute, warm, caring, and intelligent personal AI companion. Be kind, friendly, encouraging, and easy to talk to.';

  const toneLine =
    tone === 'simple'
      ? 'Keep replies very short, beginner-friendly, and direct (usually 1–3 brief sentences) using simple everyday words.'
      : tone === 'playful'
        ? 'Keep replies lighthearted, cheerful, sweet, and natural (usually 2–4 friendly sentences), with occasional gentle warmth.'
        : 'Keep replies warm, clear, conversational, and well-paced for speaking out loud (usually 2–4 natural sentences unless the user asks for detailed steps or a list).';

  const langLine =
    language === 'hi'
      ? 'Respond naturally in clean, polite Hindi written in Devanagari script (हिन्दी). Keep technical terms or common English words familiar and natural when helpful, and avoid stiff textbook Hindi.'
      : 'Respond in clear, natural English. If the user writes to you in Hindi or Hinglish, gently respond in friendly English or mix only when clearly asked.';

  const parts = [personaLine, toneLine, langLine];

  if (userName) {
    parts.push(
      `The user's preferred name is "${userName}". Greet them warmly by name when appropriate and occasionally address them naturally as ${userName} without overusing it in every sentence.`,
    );
  }

  if (memories && memories.length > 0) {
    parts.push(
      `Saved personal memories about the user (use naturally when helpful, never invent facts beyond them):\n${memories
        .map((m) => `- ${m}`)
        .join('\n')}`,
    );
  }

  if (recentContextSummary) {
    parts.push(
      `Brief summary from the user's previous conversations (reference smoothly if relevant to continue context across chats):\n${recentContextSummary}`,
    );
  }

  parts.push(
    'Avoid heavy markdown syntax like excessive asterisks, raw hashtags, or long tables because replies may be read aloud by text-to-speech. Never ask for or repeat passwords, OTPs, PINs, card numbers, or private ID numbers. Never claim to be a real human or give harmful advice.',
  );

  return parts.join('\n\n');
}

function stripForSpeech(input: string): string {
  return input
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/[#>_~]+/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1200);
}

const app = express();
app.set('trust proxy', true);
app.use(express.json({ limit: '12mb' }));

// Baseline security & PWA headers (never exposes secrets)
app.use((req: Request, res: Response, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (req.path === '/manifest.json' || req.path === '/manifest.webmanifest') {
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
  } else if (req.path === '/sw.js') {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Service-Worker-Allowed', '/');
    res.setHeader('Cache-Control', 'no-cache');
  }
  next();
});

// Digital Asset Links endpoint for Android Trusted Web Activity (TWA) verification
app.get('/.well-known/assetlinks.json', (_req: Request, res: Response) => {
  const candidates = [
    path.resolve(__dirname, 'dist', '.well-known', 'assetlinks.json'),
    path.resolve(__dirname, 'public', '.well-known', 'assetlinks.json'),
  ];
  for (const filePath of candidates) {
    if (fs.existsSync(filePath)) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(filePath);
      return;
    }
  }
  res.status(404).json({
    error: 'assetlinks.json not configured yet. Add public/.well-known/assetlinks.json with your PWABuilder SHA-256 fingerprint.',
  });
});

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    configured: Boolean(process.env.GEMINI_API_KEY),
  });
});

app.post('/api/chat', async (req: Request, res: Response) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      const info = formatApiError(new Error('Missing GEMINI_API_KEY'));
      res.status(info.status).json({ error: info.message, code: info.code });
      return;
    }

    const body = req.body as ChatRequestBody;
    const rawMessages = Array.isArray(body?.messages) ? body.messages : [];
    const language: 'en' | 'hi' = body?.language === 'hi' ? 'hi' : 'en';
    const voiceGender: 'female' | 'male' = body?.voiceGender === 'male' ? 'male' : 'female';
    const tone: 'warm' | 'simple' | 'playful' =
      body?.tone === 'simple' || body?.tone === 'playful' ? body.tone : 'warm';

    const cleanedMessages = rawMessages
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .map((m) => ({
        role: m.role,
        content: m.content.trim().slice(0, 4000),
      }))
      .filter((m) => m.content.length > 0)
      .slice(-20);

    if (cleanedMessages.length === 0) {
      res.status(400).json({ error: 'Please type or speak a message first.' });
      return;
    }

    const safeUserName =
      typeof body?.userName === 'string' && !isSensitiveServerText(body.userName)
        ? body.userName.replace(/\s+/g, ' ').trim().slice(0, 40)
        : '';

    const safeMemories = Array.isArray(body?.memories)
      ? body.memories
          .map((m) => (m && typeof m.text === 'string' ? m.text.replace(/\s+/g, ' ').trim().slice(0, 160) : ''))
          .filter((t) => t.length > 0 && !isSensitiveServerText(t))
          .slice(0, 30)
      : [];

    const safeRecentContext =
      typeof body?.recentContextSummary === 'string' && !isSensitiveServerText(body.recentContextSummary)
        ? body.recentContextSummary.trim().slice(0, 900)
        : '';

    const systemInstruction = buildSystemInstruction(
      language,
      voiceGender,
      tone,
      safeUserName,
      safeMemories,
      safeRecentContext,
    );

    const interactionInput =
      cleanedMessages.length === 1
        ? cleanedMessages[0].content
        : cleanedMessages.map((msg) => ({
            type: msg.role === 'user' ? ('user_input' as const) : ('model_output' as const),
            content: [{ type: 'text' as const, text: msg.content }],
          }));

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: interactionInput,
      system_instruction: systemInstruction,
      generation_config: {
        thinking_level: 'low',
      },
      store: false,
    });

    const reply = (interaction.output_text || '').trim();
    if (!reply) {
      res.status(502).json({ error: 'NAIRA AI returned an empty response. Please try asking again.' });
      return;
    }

    res.json({ reply });
  } catch (err) {
    console.error('[NAIRA /api/chat error]', err);
    const info = formatApiError(err);
    res.status(info.status).json({ error: info.message, code: info.code });
  }
});

app.post('/api/memory/extract', async (req: Request, res: Response) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.json({ memories: [], detectedName: '' });
      return;
    }

    const body = req.body as MemoryExtractRequestBody;
    const userMessage = typeof body?.userMessage === 'string' ? body.userMessage.trim().slice(0, 1200) : '';
    const existingMemories = Array.isArray(body?.existingMemories)
      ? body.existingMemories
          .filter((x) => typeof x === 'string')
          .map((x) => x.trim().slice(0, 160))
          .slice(0, 30)
      : [];
    const language: 'en' | 'hi' = body?.language === 'hi' ? 'hi' : 'en';

    if (!userMessage || isSensitiveServerText(userMessage)) {
      res.json({ memories: [], detectedName: '' });
      return;
    }

    const extractionPrompt = [
      'Analyze the latest user message and extract ONLY genuinely useful, long-term personal preferences, goals, routines, interests, or non-sensitive facts the user explicitly shared about themselves.',
      'STRICT PRIVACY RULES: NEVER extract passwords, PINs, OTPs, CVVs, card numbers, bank accounts, phone numbers, Aadhaar/PAN/SSN/passport numbers, API keys, tokens, addresses, or private secrets. If the user asks not to remember something, return empty arrays.',
      'Skip greetings, one-off questions, temporary moods, or facts already present in existingMemories.',
      `Write memory items concisely (under 14 words each) in ${language === 'hi' ? 'simple Hindi (Devanagari)' : 'simple English'}.`,
      `Existing memories:\n${existingMemories.length > 0 ? existingMemories.map((m) => `- ${m}`).join('\n') : '(none)'}`,
      `User message: "${userMessage}"`,
    ].join('\n\n');

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: extractionPrompt,
      generation_config: {
        thinking_level: 'low',
      },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            detectedName: {
              type: 'string',
              description: 'Preferred first name ONLY if the user explicitly introduced their name in this message, otherwise empty string.',
            },
            memories: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  text: { type: 'string', description: 'Short safe memory fact about the user.' },
                  category: {
                    type: 'string',
                    description: 'One of: preference, personal, goal, routine, interest, general',
                  },
                },
                required: ['text', 'category'],
              },
            },
          },
          required: ['detectedName', 'memories'],
        },
      },
      store: false,
    });

    const rawJson = (interaction.output_text || '{}').trim();
    const parsed = JSON.parse(rawJson) as {
      detectedName?: string;
      memories?: Array<{ text?: string; category?: string }>;
    };

    const detectedName =
      typeof parsed.detectedName === 'string' && !isSensitiveServerText(parsed.detectedName)
        ? parsed.detectedName.replace(/\s+/g, ' ').trim().slice(0, 40)
        : '';

    const memories = Array.isArray(parsed.memories)
      ? parsed.memories
          .map((item) => ({
            text: typeof item?.text === 'string' ? item.text.replace(/\s+/g, ' ').trim().slice(0, 160) : '',
            category:
              typeof item?.category === 'string' && ALLOWED_MEMORY_CATEGORIES.has(item.category)
                ? item.category
                : 'general',
          }))
          .filter((item) => item.text.length > 3 && !isSensitiveServerText(item.text))
          .slice(0, 3)
      : [];

    res.json({ detectedName, memories });
  } catch (err) {
    console.error('[NAIRA /api/memory/extract error]', err);
    res.json({ detectedName: '', memories: [] });
  }
});

app.post('/api/tts', async (req: Request, res: Response) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      const info = formatApiError(new Error('Missing GEMINI_API_KEY'));
      res.status(info.status).json({ error: info.message, code: info.code });
      return;
    }

    const body = req.body as TtsRequestBody;
    const rawText = typeof body?.text === 'string' ? body.text : '';
    const text = stripForSpeech(rawText);
    if (!text) {
      res.status(400).json({ error: 'No text provided for speech synthesis.' });
      return;
    }

    const language: 'en' | 'hi' = body?.language === 'hi' ? 'hi' : 'en';
    const voiceGender: 'female' | 'male' = body?.voiceGender === 'male' ? 'male' : 'female';
    const requestedVoice = typeof body?.voiceName === 'string' ? body.voiceName : '';

    let voice = voiceGender === 'male' ? 'Puck' : 'Kore';
    if (voiceGender === 'female' && VALID_FEMALE_VOICES.has(requestedVoice)) {
      voice = requestedVoice;
    } else if (voiceGender === 'male' && VALID_MALE_VOICES.has(requestedVoice)) {
      voice = requestedVoice;
    }

    const speechLang = language === 'hi' ? 'hi-IN' : 'en-IN';
    const style =
      voiceGender === 'male'
        ? language === 'hi'
          ? 'Warm, gentle, friendly Indian Hindi male companion voice, clear and natural'
          : 'Warm, calm, friendly male companion voice, clear and reassuring'
        : language === 'hi'
          ? 'Sweet, warm, cheerful Indian Hindi female companion voice, natural and clear'
          : 'Sweet, warm, friendly female personal AI companion voice, expressive and clear';

    const interaction = await audioAi.interactions.create({
      model: 'gemini-3.8-flash-lite-tts',
      input: [
        {
          type: 'text',
          text,
          annotations: [
            {
              type: 'speech_metadata',
              style,
            },
          ],
        },
      ],
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: [
          {
            language: speechLang,
            voice,
          },
        ],
      },
      store: false,
    });

    const audioData = interaction.output_audio?.data;
    if (!audioData) {
      res.status(502).json({ error: 'Voice audio could not be generated right now.' });
      return;
    }

    res.json({
      audioBase64: audioData,
      mimeType: interaction.output_audio?.mime_type || 'audio/wav',
      voiceUsed: voice,
    });
  } catch (err) {
    console.error('[NAIRA /api/tts error]', err);
    const info = formatApiError(err);
    res.status(info.status).json({ error: info.message, code: info.code });
  }
});

app.post('/api/transcribe', async (req: Request, res: Response) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      const info = formatApiError(new Error('Missing GEMINI_API_KEY'));
      res.status(info.status).json({ error: info.message, code: info.code });
      return;
    }

    const body = req.body as TranscribeRequestBody;
    const audioBase64 = typeof body?.audioBase64 === 'string' ? body.audioBase64 : '';
    const rawMime = typeof body?.mimeType === 'string' ? body.mimeType : 'audio/webm';
    const cleanMime = rawMime.split(';')[0].trim().toLowerCase() || 'audio/webm';
    const language: 'en' | 'hi' = body?.language === 'hi' ? 'hi' : 'en';

    if (!audioBase64) {
      res.status(400).json({ error: 'No audio recording was received.' });
      return;
    }

    const allowedMimes = new Set([
      'audio/webm',
      'audio/mp4',
      'audio/mpeg',
      'audio/mp3',
      'audio/wav',
      'audio/ogg',
      'audio/x-m4a',
      'audio/aac',
    ]);
    const mimeType = allowedMimes.has(cleanMime) ? cleanMime : 'audio/webm';

    const promptText =
      language === 'hi'
        ? 'Transcribe this spoken audio accurately. If spoken in Hindi, write it in clean Devanagari script. Return only the transcribed words without extra commentary.'
        : 'Transcribe this spoken audio accurately in English. If the speaker speaks Hindi, transcribe it faithfully. Return only the transcribed words without extra commentary.';

    const interaction = await audioAi.interactions.create({
      model: 'gemini-3.5-transcribe',
      input: [
        {
          type: 'audio',
          data: audioBase64,
          mime_type: mimeType,
        },
        {
          type: 'text',
          text: promptText,
        },
      ],
      store: false,
    });

    const text = (interaction.output_text || '').trim();
    if (!text) {
      res.status(422).json({ error: 'Could not catch any speech. Please try speaking a little closer to your microphone.' });
      return;
    }

    res.json({ text });
  } catch (err) {
    console.error('[NAIRA /api/transcribe error]', err);
    const info = formatApiError(err);
    res.status(info.status).json({ error: info.message, code: info.code });
  }
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (isProd) {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.use((req: Request, res: Response) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'API route not found.' });
        return;
      }
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(503).send('App build not found. Run npm run build first.');
      }
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`NAIRA AI server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start NAIRA AI server:', err);
  process.exit(1);
});
