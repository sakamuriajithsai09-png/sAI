import { describe, expect, it } from 'vitest';
import { buildPersonalizationInstruction, defaultPersonalization, mergePersonalization, normalizePersonalization, preferenceOptions, shouldSpeak, validatePersonalization } from '@/lib/jarvis-personalization';

describe('Personalization rules', () => {
  it('defaults to automatic language, balanced, professional, intermediate and speech enabled', () => {
    expect(normalizePersonalization(undefined)).toEqual({ language: 'automatic', responseLength: 'balanced', communicationStyle: 'professional', technicalLevel: 'intermediate', voiceEnabled: true });
  });
  for (const [key, values] of Object.entries(preferenceOptions)) {
    for (const value of values) it(`accepts ${key}: ${value}`, () => {
      expect(validatePersonalization({ ...defaultPersonalization, [key]: value })[key as keyof typeof defaultPersonalization]).toBe(value);
    });
  }
  it('rejects invalid values before save', () => {
    expect(() => validatePersonalization({ ...defaultPersonalization, language: 'unsupported' })).toThrow();
    expect(() => validatePersonalization({ ...defaultPersonalization, voiceEnabled: 'true' })).toThrow();
  });
  it('rejects extra credential or memory fields', () => {
    expect(() => validatePersonalization({ ...defaultPersonalization, token: 'private' })).toThrow();
  });
  it('normalizes invalid saved values without mutating the saved object', () => {
    const saved = { language: 'invalid', voiceEnabled: false };
    expect(normalizePersonalization(saved)).toEqual({ ...defaultPersonalization, voiceEnabled: false });
    expect(saved).toEqual({ language: 'invalid', voiceEnabled: false });
  });
  it('reset preserves unrelated profile settings', () => {
    expect(mergePersonalization({ unrelated: 42, personalization: { language: 'telugu' } }, defaultPersonalization)).toEqual({ unrelated: 42, personalization: defaultPersonalization });
  });
  it('speech requires the account setting and an unmuted session', () => {
    expect(shouldSpeak({ ...defaultPersonalization, voiceEnabled: false }, false)).toBe(false);
    expect(shouldSpeak(defaultPersonalization, true)).toBe(false);
    expect(shouldSpeak(defaultPersonalization, false)).toBe(true);
  });
  it('English and Telugu preferences generate distinct language defaults', () => {
    expect(buildPersonalizationInstruction({ language: 'english' })).toContain('Default to English.');
    expect(buildPersonalizationInstruction({ language: 'telugu' })).toContain('Default to natural Telugu script.');
  });
  it('concise and detailed preferences generate distinct length instructions', () => {
    expect(buildPersonalizationInstruction({ responseLength: 'concise' })).toContain('short, direct responses');
    expect(buildPersonalizationInstruction({ responseLength: 'detailed' })).toContain('detailed explanations with relevant examples');
  });
  it('current instructions and safety take priority; technical content is preserved', () => {
    const prompt = buildPersonalizationInstruction({ language: 'telugu' });
    expect(prompt).toContain('Explicit instructions in the current user message take priority');
    expect(prompt).toContain('Safety requirements always take priority');
    expect(prompt).toContain('Preserve names, technical terms, formulas, and programming code');
  });
  it('ignores memory, names, credentials, arbitrary fields, and voice in prompts', () => {
    const prompt = buildPersonalizationInstruction({ ...defaultPersonalization, voiceEnabled: false, memory: 'secret-memory', display_name: 'secret-name', token: 'secret-token' });
    expect(prompt).toBe(buildPersonalizationInstruction(defaultPersonalization));
    expect(prompt).not.toContain('secret-');
  });
});