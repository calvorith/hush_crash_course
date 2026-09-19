import { assertProductionEnvironment } from '@/lib/env';

/** Fail a production server instance before it accepts traffic with unsafe config. */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.VERCEL_ENV === 'production') {
    assertProductionEnvironment();
  }
}
