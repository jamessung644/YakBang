export type QuizProvider = 'openai' | 'gemini';
export interface QuizProviderConfig { provider: QuizProvider; apiKey?: string; model?: string }

/**
 * GPT is used whenever an OpenAI key is configured. Until then the existing Gemini
 * key keeps the quiz available. One request never mixes or falls back between providers.
 */
export function quizProviderConfig(setting: (name: string) => string | undefined): QuizProviderConfig {
  const openai = setting('OPENAI_API_KEY')?.trim();
  if (openai) return { provider: 'openai', apiKey: openai, model: setting('OPENAI_QUIZ_MODEL')?.trim() || undefined };
  return { provider: 'gemini', apiKey: setting('GEMINI_API_KEY'), model: setting('GEMINI_QUIZ_MODEL') };
}

/** OpenAI strict mode does not accept string lengths: state them in words, and check them on the server. */
export function openaiStrictSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(openaiStrictSchema);
  if (typeof schema !== 'object' || schema === null) return schema;
  const limit = (schema as { maxLength?: unknown }).maxLength;
  return Object.fromEntries([...Object.entries(schema), ...(typeof limit === 'number' ? [['description', `공백 포함 ${limit}자 이내`] as const] : [])]
    .filter(([key, value]) => !((key === 'minLength' || key === 'maxLength') && typeof value === 'number'))
    .map(([key, value]) => [key, openaiStrictSchema(value)]));
}
