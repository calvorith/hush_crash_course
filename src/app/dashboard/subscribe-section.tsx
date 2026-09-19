'use client';

import { useState } from 'react';
import { formatNaira } from '@/lib/format';
import { Alert } from '@/components/ui';
import type { Product } from '@/lib/db/types';

export function SubscribeSection({
  products,
  ownedProductIds,
  hasGoogleEmail,
  preselectSlug,
}: {
  products: Product[];
  ownedProductIds: string[];
  hasGoogleEmail: boolean;
  preselectSlug: string | null;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Bundle purchase that would duplicate an existing solo plan. */
  const [overlapWarning, setOverlapWarning] = useState<{
    url: string;
    products: { id: string; name: string }[];
  } | null>(null);

  const owned = new Set(ownedProductIds);
  const available = products.filter((p) => !owned.has(p.id));

  async function subscribe(product: Product) {
    setBusyId(product.id);
    setError(null);
    setOverlapWarning(null);

    const res = await fetch('/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ productId: product.id }),
    });
    const body = await res.json().catch(() => ({}));

    if (!res.ok) {
      setBusyId(null);
      setError(body.error ?? 'Could not start checkout.');
      return;
    }

    // v1 has no proration: warn before sending them to pay for overlapping cover.
    if (body.overlappingProducts?.length > 0) {
      setBusyId(null);
      setOverlapWarning({ url: body.authorizationUrl, products: body.overlappingProducts });
      return;
    }

    window.location.assign(body.authorizationUrl);
  }

  if (available.length === 0) {
    return null;
  }

  return (
    <section>
      <p className="page-kicker">Keep learning</p>
      <h2 className="mb-4 mt-1 section-heading">Add another subscription</h2>

      {error && (
        <div className="mb-4">
          <Alert tone="error">{error}</Alert>
        </div>
      )}

      {!hasGoogleEmail && (
        <div className="mb-4">
          <Alert tone="warning">
            Contact support to verify your Drive delivery account before subscribing.
          </Alert>
        </div>
      )}

      {overlapWarning && (
        <div className="mb-4">
          <Alert tone="warning">
            <p className="font-medium">This bundle already covers what you&apos;re paying for.</p>
            <p className="mt-1">
              You have an active subscription to{' '}
              <strong>{overlapWarning.products.map((p) => p.name).join(', ')}</strong>. Buying this
              bundle won&apos;t reduce that bill — cancel the overlapping plan afterwards, or
              you&apos;ll be charged for both. There&apos;s no proration yet.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <a href={overlapWarning.url} className="btn-primary">
                Continue to payment
              </a>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setOverlapWarning(null)}
              >
                Never mind
              </button>
            </div>
          </Alert>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        {available.map((product) => (
          <div
            key={product.id}
            className={`card card-hover flex flex-col p-5 ${
              preselectSlug === product.slug ? 'border-brand/35 bg-brand-soft/20 ring-2 ring-brand/10' : ''
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <h3 className="font-semibold">{product.name}</h3>
              <span className="badge bg-slate-100 text-slate-600">
                {product.type === 'bundle' ? 'Bundle' : 'Specialty'}
              </span>
            </div>

            {product.description && (
              <p className="mt-1.5 text-sm leading-relaxed text-muted">{product.description}</p>
            )}

            <p className="mt-4 text-xl font-semibold">
              {formatNaira(product.price_ngn)}
              <span className="text-sm font-normal text-muted">/month</span>
            </p>

            <button
              type="button"
              className="btn-primary mt-4"
              onClick={() => subscribe(product)}
              disabled={busyId !== null || !hasGoogleEmail}
            >
              {busyId === product.id ? 'Starting checkout…' : 'Subscribe'}
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}
