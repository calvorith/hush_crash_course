import { timingSafeEqual } from 'crypto';
import { env } from '@/lib/env';

/** Constant-time bearer-token check shared by scheduled maintenance routes. */
export function isCronAuthorized(request: Request): boolean {
  const header = request.headers.get('authorization') ?? '';
  const presented = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!presented) return false;

  const a = Buffer.from(presented);
  const b = Buffer.from(env.cronSecret);
  return a.length === b.length && timingSafeEqual(a, b);
}
