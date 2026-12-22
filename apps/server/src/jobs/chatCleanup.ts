// Daily job (ARCHITECTURE 7): delete chat_messages older than online.chat.retainDays.
// A Redis lock (SET NX EX) lets one server run it per day.
import type { Redis } from 'ioredis';
import type { ChatService } from '../services/chat.js';

const DAY_MS = 24 * 3600 * 1000;

export async function runChatCleanup(
  chat: ChatService,
  redis: Redis,
  prefix: string,
): Promise<number | null> {
  const got = await redis.set(`${prefix}job:chat-cleanup`, '1', 'EX', DAY_MS / 1000 - 60, 'NX');
  if (got !== 'OK') return null;
  return chat.cleanup();
}

export function scheduleChatCleanup(
  chat: ChatService,
  redis: Redis,
  prefix: string,
  log: { info: (o: object, m: string) => void; error: (o: object, m: string) => void },
): () => void {
  const run = (): void => {
    runChatCleanup(chat, redis, prefix)
      .then((n) => {
        if (n !== null) log.info({ deleted: n }, 'chat log cleaned');
      })
      .catch((err: unknown) => log.error({ err }, 'chat cleanup failed'));
  };
  run();
  const timer = setInterval(run, DAY_MS);
  timer.unref();
  return () => clearInterval(timer);
}
