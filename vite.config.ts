import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { quizApiPlugin } from './server/quiz-api';
import { yakbangApiPlugin } from './server/yakbang-api';

export default defineConfig(({ mode }) => {
  // Read credentials in Node only. Never expose them through VITE_ or define.
  const inherited = loadEnv(mode, fileURLToPath(new URL('..', import.meta.url)), '');
  const local = loadEnv(mode, fileURLToPath(new URL('.', import.meta.url)), '');
  const setting = (name: string) => process.env[name] || local[name] || inherited[name];
  return {
    plugins: [react(), quizApiPlugin({
      apiKey: process.env.GEMINI_API_KEY || local.GEMINI_API_KEY || inherited.GEMINI_API_KEY,
      model: process.env.GEMINI_QUIZ_MODEL || local.GEMINI_QUIZ_MODEL || inherited.GEMINI_QUIZ_MODEL,
    }), yakbangApiPlugin({
      supabaseUrl: setting('NEXT_PUBLIC_SUPABASE_URL'),
      supabaseAnonKey: setting('NEXT_PUBLIC_SUPABASE_ANON_KEY'),
      mfdsApiKey: setting('MFDS_API_KEY'), visionApiKey: setting('GOOGLE_VISION_API_KEY'),
      geminiApiKey: setting('GEMINI_API_KEY'), quizModel: setting('GEMINI_QUIZ_MODEL'),
    })],
  };
});
