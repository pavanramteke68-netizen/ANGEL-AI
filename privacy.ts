const SENSITIVE_KEYWORDS_PATTERN =
  /\b(password|passcode|passwd|pwd|pin\s*(code|number)?|otp|one[- ]time\s*password|cvv|cvc|security\s*code|card\s*number|credit\s*card|debit\s*card|bank\s*account|account\s*number|routing\s*number|ifsc|iban|swift\s*code|upi\s*pin|mpin|ssn|social\s*security|aadhaar|aadhar|pan\s*card|pan\s*number|passport\s*number|driver'?s?\s*licen[cs]e|api\s*key|secret\s*key|private\s*key|access\s*token|bearer\s*token|auth\s*token|seed\s*phrase|recovery\s*phrase|mnemonic|login\s*credentials)\b/i;

const HINDI_SENSITIVE_PATTERN =
  /(पासवर्ड|पिन\s*नंबर|पिन\s*कोड|ओटीपी|सीवीवी|कार्ड\s*नंबर|बैंक\s*खाता|खाता\s*संख्या|आधार|पैन\s*नंबर|पासपोर्ट\s*नंबर|गुप्त\s*कुंजी)/i;

// Catches card/bank/ID/phone numbers (8+ digits allowing spaces or dashes between groups)
const LONG_DIGIT_SEQUENCE_PATTERN = /(?:\d[ -]?){8,}/;

// Catches typical API keys / tokens (sk-..., AIza..., ghp_..., long hex/base64 blobs)
const TOKEN_PATTERN = /\b(sk-[a-zA-Z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|ghp_[0-9A-Za-z]{16,}|Bearer\s+[A-Za-z0-9._-]{16,})\b/;

// Catches explicit "my X is ..." credential phrasing
const CREDENTIAL_PHRASE_PATTERN =
  /\b(pw|pass|pin)\s*(is|:|=)\s*\S+/i;

export function containsSensitiveInfo(text: string): boolean {
  const clean = text.trim();
  if (!clean) return false;
  if (SENSITIVE_KEYWORDS_PATTERN.test(clean)) return true;
  if (HINDI_SENSITIVE_PATTERN.test(clean)) return true;
  if (LONG_DIGIT_SEQUENCE_PATTERN.test(clean)) return true;
  if (TOKEN_PATTERN.test(clean)) return true;
  if (CREDENTIAL_PHRASE_PATTERN.test(clean)) return true;
  return false;
}

export function sanitizeMemoryText(text: string, maxLen = 180): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}
