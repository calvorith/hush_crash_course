'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import {
  checkoutProgressStage,
  type CheckoutProgressSnapshot,
} from '@/lib/checkout/progress';

const SELECT_COLUMNS = 'reference,status,payment_confirmed_at,access_ready_at';

export function CheckoutProgress({
  reference,
  initialAttempt,
}: {
  reference: string | null;
  initialAttempt: CheckoutProgressSnapshot | null;
}) {
  const router = useRouter();
  const [attempt, setAttempt] = useState(initialAttempt);
  const [delayed, setDelayed] = useState(false);
  const refreshedReady = useRef(false);
  const stage = checkoutProgressStage(attempt);

  useEffect(() => {
    if (!reference) return;

    const supabase = createSupabaseBrowserClient();
    let mounted = true;

    async function refreshProgress() {
      const { data } = await supabase
        .from('checkout_attempts')
        .select(SELECT_COLUMNS)
        .eq('reference', reference)
        .maybeSingle<CheckoutProgressSnapshot>();

      if (mounted && data) setAttempt(data);
    }

    const channel = supabase
      .channel(`checkout-progress:${reference}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'checkout_attempts',
          filter: `reference=eq.${reference}`,
        },
        (payload) => {
          if (mounted) setAttempt(payload.new as CheckoutProgressSnapshot);
        },
      )
      .subscribe(() => {
        // Fetch after subscribing to close the read/subscribe timing gap.
        void refreshProgress();
      });

    // Polling is a fallback for disabled Realtime, a dropped socket, or a
    // change that lands during the subscription handshake.
    const poll = window.setInterval(refreshProgress, 4_000);
    const slow = window.setTimeout(() => setDelayed(true), 90_000);

    return () => {
      mounted = false;
      window.clearInterval(poll);
      window.clearTimeout(slow);
      void supabase.removeChannel(channel);
    };
  }, [reference]);

  useEffect(() => {
    if (stage === 'ready' && !refreshedReady.current) {
      refreshedReady.current = true;
      router.refresh();
    }
  }, [router, stage]);

  const steps = [
    {
      label: 'Payment confirmed',
      done: stage === 'granting' || stage === 'ready',
      active: stage === 'confirming',
    },
    {
      label: 'Granting Drive access',
      done: stage === 'ready',
      active: stage === 'granting',
    },
    {
      label: 'Ready to study',
      done: stage === 'ready',
      active: false,
    },
  ];

  return (
    <section className="card overflow-hidden border-brand/20 bg-gradient-to-r from-brand-soft/70 to-white p-4 sm:p-5" aria-live="polite">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-brand-dark">
            {stage === 'ready'
              ? 'Your course access is ready'
              : stage === 'failed'
                ? 'Checkout needs attention'
                : 'Finishing your checkout'}
          </p>
          <p className="mt-1 text-sm text-muted">
            {stage === 'confirming' && 'Waiting for Paystack to confirm the payment.'}
            {stage === 'granting' && 'Payment confirmed. We are sharing your Drive folders now.'}
            {stage === 'ready' && 'Your folders are available below—no refresh needed.'}
            {stage === 'failed' && 'The payment session expired or could not be completed.'}
          </p>
        </div>
        {stage === 'failed' && (
          <Link href="/support" className="btn-secondary">
            Contact support
          </Link>
        )}
      </div>

      {stage !== 'failed' && (
        <ol className="mt-4 grid gap-2 sm:grid-cols-3">
          {steps.map((step, index) => (
            <li
              key={step.label}
              className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${
                step.done
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : step.active
                    ? 'border-brand/30 bg-white text-brand-dark'
                    : 'border-line bg-white/70 text-muted'
              }`}
            >
              <span
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] ${
                  step.done ? 'bg-emerald-600 text-white' : 'border border-current'
                }`}
                aria-hidden
              >
                {step.done ? '✓' : index + 1}
              </span>
              {step.label}
            </li>
          ))}
        </ol>
      )}

      {delayed && stage !== 'ready' && stage !== 'failed' && (
        <p className="mt-3 text-xs text-muted">
          This is taking longer than usual. You can leave this page safely or{' '}
          <Link href="/support" className="font-medium text-brand underline">
            contact support
          </Link>{' '}
          with your payment reference.
        </p>
      )}
    </section>
  );
}
