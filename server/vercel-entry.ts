import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApiHandler } from './api-handler';

// Created once per function instance. The in-memory quiz cache and rate limits are per instance,
// so on Vercel they reset on cold starts and are not shared between instances.
const handler = createApiHandler(process.env);

export default function yakbangApi(request: IncomingMessage, response: ServerResponse): Promise<void> {
  return handler(request, response);
}
