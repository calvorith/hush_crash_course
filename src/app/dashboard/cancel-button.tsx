'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

export function CancelButton({
  subscriptionId,
  productName,
}: {
  subscriptionId: string;
  productName: string;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [manageUrl, setManageUrl] = useState<string | null>(null);

  async function cancel() {
    setWorking(true);
    setMessage(null);

    const res = await fetch(`/api/subscriptions/${subscriptionId}/cancel`, { method: 'POST' });
    const body = await res.json().catch(() => ({}));

    setWorking(false);

    if (body.manageUrl) {
      setManageUrl(body.manageUrl);
      setMessage(body.message ?? body.error ?? 'Finish cancelling on Paystack.');
      return;
    }

    if (!res.ok) {
      setMessage(body.error ?? 'Could not cancel. Please try again.');
      return;
    }

    setConfirming(false);
    setMessage(body.message ?? 'Cancelled.');
    router.refresh();
  }

  if (message) {
    return (
      <div className="text-right text-sm">
        <p className="text-muted">{message}</p>
        {manageUrl && (
          <a
            href={manageUrl}
            target="_blank"
            rel="noreferrer"
            className="font-medium text-brand hover:underline"
          >
            Open Paystack ↗
          </a>
        )}
      </div>
    );
  }

  if (!confirming) {
    return (
      <button type="button" className="btn-secondary" onClick={() => setConfirming(true)}>
        Cancel
      </button>
    );
  }

  return (
    <div className="text-right">
      <p className="mb-2 max-w-xs text-sm text-muted">
        Cancel {productName}? You keep access until the end of the period you&apos;ve paid for.
      </p>
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-danger" onClick={cancel} disabled={working}>
          {working ? 'Cancelling…' : 'Yes, cancel'}
        </button>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => setConfirming(false)}
          disabled={working}
        >
          Keep it
        </button>
      </div>
    </div>
  );
}
