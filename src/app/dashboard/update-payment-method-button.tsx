'use client';

import Link from 'next/link';
import { useState } from 'react';

export function UpdatePaymentMethodButton({ subscriptionId }: { subscriptionId: string }) {
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function openUpdatePage() {
    setWorking(true);
    setError(null);

    const response = await fetch(`/api/subscriptions/${subscriptionId}/payment-method`, {
      method: 'POST',
    });
    const body = (await response.json().catch(() => ({}))) as {
      url?: string;
      error?: string;
    };

    if (!response.ok || !body.url) {
      setWorking(false);
      setError(body.error ?? 'Could not open the payment update page.');
      return;
    }

    window.location.assign(body.url);
  }

  return (
    <div>
      <button
        type="button"
        className="btn-primary"
        onClick={openUpdatePage}
        disabled={working}
      >
        {working ? 'Opening Paystack…' : 'Update payment method'}
      </button>
      {error && (
        <p className="mt-2 max-w-md text-xs text-red-700" role="alert">
          {error}{' '}
          <Link href="/support" className="font-medium underline">
            Contact support
          </Link>
        </p>
      )}
    </div>
  );
}
