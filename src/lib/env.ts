/**
 * Server-side env access.
 *
 * Every getter throws if the variable is missing, so a misconfigured deploy
 * fails at the first use with a clear message instead of sending `undefined`
 * to Paystack or Google.
 */
function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export const env = {
  get supabaseUrl() {
    return required('NEXT_PUBLIC_SUPABASE_URL');
  },
  get supabaseAnonKey() {
    return required('NEXT_PUBLIC_SUPABASE_ANON_KEY');
  },
  get supabaseServiceRoleKey() {
    return required('SUPABASE_SERVICE_ROLE_KEY');
  },
  get paystackSecretKey() {
    return required('PAYSTACK_SECRET_KEY');
  },
  get googleServiceAccountJson() {
    return required('GOOGLE_SERVICE_ACCOUNT_JSON');
  },
  get cronSecret() {
    return required('CRON_SECRET');
  },
  get resendApiKey() {
    return process.env.RESEND_API_KEY ?? '';
  },
  get emailFrom() {
    return process.env.EMAIL_FROM ?? 'Hush Crash Course <onboarding@resend.dev>';
  },
  get supportEmail() {
    return process.env.SUPPORT_EMAIL ?? '';
  },
  /**
   * Public base URL, used for Paystack callbacks and links in emails.
   *
   * Guards against the commonest deploy mistake: copying `.env.local` into
   * Vercel with NEXT_PUBLIC_SITE_URL still set to localhost. Left unchecked
   * that sends paying students to a dead address after checkout and puts
   * unreachable links in every email, so a localhost value is ignored whenever
   * we can see we are running on Vercel.
   *
   * Prefer deriving the origin from the incoming request where one is
   * available — see the logout and checkout routes.
   */
  get siteUrl() {
    const explicit = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, '');
    const onVercel = !!process.env.VERCEL_URL;
    const looksLocal = !!explicit && /^https?:\/\/(localhost|127\.0\.0\.1)/i.test(explicit);

    if (explicit && !(onVercel && looksLocal)) return explicit;

    if (onVercel) {
      if (looksLocal) {
        console.warn(
          '[env] NEXT_PUBLIC_SITE_URL is set to localhost on a Vercel deployment; ' +
            'falling back to VERCEL_URL. Set it to your real domain.',
        );
      }
      return `https://${process.env.VERCEL_URL}`;
    }

    return 'http://localhost:3000';
  },
};

/** Days of continued access after a failed renewal before revocation. */
export const GRACE_PERIOD_DAYS = 3;

/** Validate deployment invariants that individual lazy getters cannot express. */
export function productionEnvironmentErrors(
  values: Readonly<Record<string, string | undefined>> = process.env,
): string[] {
  const errors: string[] = [];
  const requiredNames = [
    'NEXT_PUBLIC_SUPABASE_URL',
    'NEXT_PUBLIC_SUPABASE_ANON_KEY',
    'SUPABASE_SERVICE_ROLE_KEY',
    'PAYSTACK_SECRET_KEY',
    'GOOGLE_SERVICE_ACCOUNT_JSON',
    'SUPPORT_EMAIL',
    'NEXT_PUBLIC_SITE_URL',
    'CRON_SECRET',
  ] as const;

  for (const name of requiredNames) {
    if (!values[name]?.trim()) errors.push(`${name} is required`);
  }

  const siteUrl = values.NEXT_PUBLIC_SITE_URL ?? '';
  if (siteUrl && !/^https:\/\//i.test(siteUrl)) {
    errors.push('NEXT_PUBLIC_SITE_URL must use HTTPS in production');
  }
  if (values.PAYSTACK_SECRET_KEY && !values.PAYSTACK_SECRET_KEY.startsWith('sk_live_')) {
    errors.push('PAYSTACK_SECRET_KEY must be a live key in production');
  }
  if ((values.CRON_SECRET?.length ?? 0) < 32) {
    errors.push('CRON_SECRET must be at least 32 characters');
  }
  if (values.SUPPORT_EMAIL && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.SUPPORT_EMAIL)) {
    errors.push('SUPPORT_EMAIL must be a valid email address');
  }

  return errors;
}

export function assertProductionEnvironment(
  values: Readonly<Record<string, string | undefined>> = process.env,
): void {
  const errors = productionEnvironmentErrors(values);
  if (errors.length > 0) {
    throw new Error(`Invalid production environment:\n- ${errors.join('\n- ')}`);
  }
}
