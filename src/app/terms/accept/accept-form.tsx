'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Alert } from '@/components/ui';

export function AcceptForm({ next, version }: { next: string; version: string }) {
  const router = useRouter();
  const [agreed, setAgreed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function accept() {
    setSubmitting(true);
    setError(null);

    const res = await fetch('/api/terms/accept', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version }),
    });

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body.error ?? 'Could not record your acceptance. Please try again.');
      setSubmitting(false);
      return;
    }

    router.replace(next);
    router.refresh();
  }

  return (
    <div className="quiet-surface mt-6 p-5 sm:p-6">
      {error && (
        <div className="mb-4">
          <Alert tone="error">{error}</Alert>
        </div>
      )}

      <label className="flex cursor-pointer items-start gap-3 text-sm leading-6">
        <input
          type="checkbox"
          className="mt-1 h-4 w-4 shrink-0 rounded border-line accent-brand"
          checked={agreed}
          onChange={(e) => setAgreed(e.target.checked)}
        />
        <span>
          I have read and agree to the terms of use. I understand this material is licensed to
          me personally, and that sharing, copying or redistributing it will end my access and
          may be pursued as copyright infringement.
        </span>
      </label>

      <div className="mt-5 flex flex-wrap gap-3">
        <button
          type="button"
          className="btn-primary px-5 py-3"
          disabled={!agreed || submitting}
          onClick={accept}
        >
          {submitting ? 'Saving…' : 'Agree and continue'}
        </button>

        {/* Declining must be possible, and must actually end the session —
            otherwise "accept" is not a choice. */}
        <form action="/logout" method="post">
          <button type="submit" className="btn-secondary px-5 py-3" disabled={submitting}>
            I don&apos;t agree — sign out
          </button>
        </form>
      </div>

      <p className="mt-4 text-xs leading-relaxed text-muted">
        We record the date, time and version you agreed to, along with your IP address, as proof
        of acceptance.
      </p>
    </div>
  );
}
