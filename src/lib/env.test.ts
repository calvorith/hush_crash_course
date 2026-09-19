import { describe, expect, it } from 'vitest';
import { productionEnvironmentErrors } from './env';

const valid = {
  NEXT_PUBLIC_SUPABASE_URL: 'https://project.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  PAYSTACK_SECRET_KEY: 'sk_live_example',
  GOOGLE_SERVICE_ACCOUNT_JSON: 'encoded-json',
  SUPPORT_EMAIL: 'support@example.com',
  NEXT_PUBLIC_SITE_URL: 'https://example.com',
  CRON_SECRET: 'x'.repeat(32),
};

describe('productionEnvironmentErrors', () => {
  it('accepts a production-shaped environment', () => {
    expect(productionEnvironmentErrors(valid)).toEqual([]);
  });

  it('rejects test payments, HTTP URLs, and weak cron secrets', () => {
    const errors = productionEnvironmentErrors({
      ...valid,
      PAYSTACK_SECRET_KEY: 'sk_test_example',
      NEXT_PUBLIC_SITE_URL: 'http://localhost:3000',
      CRON_SECRET: 'short',
    });
    expect(errors).toContain('PAYSTACK_SECRET_KEY must be a live key in production');
    expect(errors).toContain('NEXT_PUBLIC_SITE_URL must use HTTPS in production');
    expect(errors).toContain('CRON_SECRET must be at least 32 characters');
  });

  it('does not require Resend but requires a valid support address', () => {
    expect(productionEnvironmentErrors({ ...valid, SUPPORT_EMAIL: 'not-an-email' })).toContain(
      'SUPPORT_EMAIL must be a valid email address',
    );
    expect(productionEnvironmentErrors({ ...valid, SUPPORT_EMAIL: '' })).toContain(
      'SUPPORT_EMAIL is required',
    );
  });
});
