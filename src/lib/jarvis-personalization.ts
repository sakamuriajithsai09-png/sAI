export const preferenceOptions = {
  language: ['automatic', 'english', 'telugu', 'telugu-transliteration', 'hindi', 'hindi-transliteration', 'tamil', 'kannada', 'malayalam', 'marathi', 'bengali', 'gujarati', 'punjabi', 'urdu'],
  responseLength: ['concise', 'balanced', 'detailed'],
  communicationStyle: ['professional', 'friendly', 'technical', 'simple'],
  technicalLevel: ['beginner', 'intermediate', 'advanced'],
} as const;

export type Personalization = {
  [K in keyof typeof preferenceOptions]: (typeof preferenceOptions)[K][number];
} & { voiceEnabled: boolean };

export const defaultPersonalization: Personalization = {
  language: 'automatic', responseLength: 'balanced', communicationStyle: 'professional',
  technicalLevel: 'intermediate', voiceEnabled: true,
};

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function normalizePersonalization(value: unknown): Personalization {
  const input = isRecord(value) ? value : {};
  const result = { ...defaultPersonalization };
  for (const key of Object.keys(preferenceOptions) as (keyof typeof preferenceOptions)[]) {
    const candidate = input[key];
    if (typeof candidate === 'string' && (preferenceOptions[key] as readonly string[]).includes(candidate)) {
      Object.assign(result, { [key]: candidate });
    }
  }
  if (typeof input['voiceEnabled'] === 'boolean') result.voiceEnabled = input['voiceEnabled'];
  return result;
}

export function validatePersonalization(value: unknown): Personalization {
  if (!isRecord(value) || Object.keys(value).length !== 5 ||
    Object.keys(value).some(key => !(key in defaultPersonalization))) {
    throw new Error('Invalid personalization settings.');
  }
  const normalized = normalizePersonalization(value);
  if (Object.keys(normalized).some(key => value[key] !== normalized[key as keyof Personalization])) {
    throw new Error('Invalid personalization value.');
  }
  return normalized;
}

export function mergePersonalization(existing: unknown, settings: unknown) {
  return { ...(isRecord(existing) ? existing : {}), personalization: validatePersonalization(settings) };
}

export function shouldSpeak(settings: Personalization, muted: boolean) {
  return settings.voiceEnabled && !muted;
}

export function buildPersonalizationInstruction(value: unknown): string {
  const p = normalizePersonalization(value);
  const language = {
    automatic: 'Match the language or natural language mix of the latest user message.',
    english: 'Default to English.', telugu: 'Default to natural Telugu script.',
    'telugu-transliteration': 'Default to Telugu written in Latin transliteration.',
    hindi: 'Default to Hindi in Devanagari.',
    'hindi-transliteration': 'Default to Hindi written in Latin transliteration.',
    tamil: 'Default to Tamil script.',
    kannada: 'Default to Kannada script.',
    malayalam: 'Default to Malayalam script.',
    marathi: 'Default to Marathi in Devanagari.',
    bengali: 'Default to Bengali script.',
    gujarati: 'Default to Gujarati script.',
    punjabi: 'Default to Punjabi in Gurmukhi script.',
    urdu: 'Default to Urdu script.',
  }[p.language];
  const length = {
    concise: 'Use short, direct responses without unnecessary elaboration.',
    balanced: 'Use balanced responses with enough explanation to answer clearly.',
    detailed: 'Use detailed explanations with relevant examples when useful.',
  }[p.responseLength];
  const style = {
    professional: 'Use a calm, professional tone.', friendly: 'Use a warm, friendly tone.',
    technical: 'Use precise technical terminology where appropriate.',
    simple: 'Use simple, beginner-friendly wording.',
  }[p.communicationStyle];
  const level = {
    beginner: 'Explain unfamiliar concepts and avoid assuming technical background.',
    intermediate: 'Assume intermediate knowledge and explain important unfamiliar concepts.',
    advanced: 'Assume advanced knowledge and include technical depth where relevant.',
  }[p.technicalLevel];
  return [language, length, style, level,
    'These are defaults only. Explicit instructions in the current user message take priority over these preferences, including language, length, style, and explanation level. Safety requirements always take priority. Preserve names, technical terms, formulas, and programming code.'].join(' ');
}