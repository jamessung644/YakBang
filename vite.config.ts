import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { quizProviderConfig } from './server/quiz-provider';
import { quizApiPlugin } from './server/quiz-api';
import { yakbangApiPlugin } from './server/yakbang-api';

export default defineConfig(({ mode }) => {
  // Read credentials in Node only. Never expose them through VITE_ or define.
  const inherited = loadEnv(mode, fileURLToPath(new URL('..', import.meta.url)), '');
  const local = loadEnv(mode, fileURLToPath(new URL('.', import.meta.url)), '');
  const setting = (name: string) => process.env[name] || local[name] || inherited[name];
  const quiz = quizProviderConfig(setting);
  return {
    plugins: [react(), quizApiPlugin(quiz), yakbangApiPlugin({
      supabaseUrl: setting('NEXT_PUBLIC_SUPABASE_URL'),
      supabaseAnonKey: setting('NEXT_PUBLIC_SUPABASE_ANON_KEY'),
      mfdsApiKey: setting('MFDS_API_KEY'), visionApiKey: setting('GOOGLE_VISION_API_KEY'),
      quiz,
    })],
  };
});
