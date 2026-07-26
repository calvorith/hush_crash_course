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
  get adminEmail() {
    return process.env.ADMIN_EMAIL ?? '';
  },
  get siteUrl() {
    const explicit = process.env.NEXT_PUBLIC_SITE_URL;
    if (explicit) return explicit.replace(/\/$/, '');
    if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
    return 'http://localhost:3000';
  },
};

/** Days of continued access after a failed renewal before revocation. */
export const GRACE_PERIOD_DAYS = 3;
