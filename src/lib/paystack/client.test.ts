import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  generateUpdatePaymentMethodLink,
  parseMetadata,
  paystackEventKey,
  type PaystackWebhookEvent,
} from './client';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('Paystack event helpers', () => {
  it('parses object and JSON-string metadata', () => {
    expect(parseMetadata({ user_id: 'user-1' })).toEqual({ user_id: 'user-1' });
    expect(parseMetadata('{"product_id":"product-1"}')).toEqual({
      product_id: 'product-1',
    });
    expect(parseMetadata('not json')).toEqual({});
  });

  it('creates a stable event key from the transaction reference', () => {
    const event: PaystackWebhookEvent = {
      event: 'charge.success',
      data: { reference: 'hcc-reference' },
    };
    const raw = JSON.stringify(event);
    expect(paystackEventKey(event, raw)).toBe(paystackEventKey(event, raw));
    expect(paystackEventKey(event, raw)).toMatch(/^charge\.success:hcc-reference:[a-f0-9]{32}$/);
  });

  it('does not collapse two states of the same mutable event', () => {
    const pending: PaystackWebhookEvent = {
      event: 'invoice.update',
      data: { id: 42, status: 'pending' },
    };
    const successful: PaystackWebhookEvent = {
      event: 'invoice.update',
      data: { id: 42, status: 'success' },
    };

    expect(paystackEventKey(pending, JSON.stringify(pending))).not.toBe(
      paystackEventKey(successful, JSON.stringify(successful)),
    );
  });

  it('falls back to a stable body hash when Paystack has no identifier', () => {
    const event: PaystackWebhookEvent = { event: 'unknown.event', data: {} };
    const raw = JSON.stringify(event);
    expect(paystackEventKey(event, raw)).toBe(paystackEventKey(event, raw));
  });

  it('generates a Paystack-hosted card update link with the secret kept server-side', async () => {
    vi.stubEnv('PAYSTACK_SECRET_KEY', 'sk_test_server_only');
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          status: true,
          data: { link: 'https://paystack.com/manage/subscriptions/example' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(generateUpdatePaymentMethodLink('SUB_123')).resolves.toBe(
      'https://paystack.com/manage/subscriptions/example',
    );
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.paystack.co/subscription/SUB_123/manage/link',
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({ Authorization: 'Bearer sk_test_server_only' }),
      }),
    );
  });
});
