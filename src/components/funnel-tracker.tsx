'use client';

import { useEffect, useRef } from 'react';

type BrowserFunnelEvent = 'pricing_viewed' | 'sign_in_started';

export function trackBrowserFunnelEvent(
  eventName: BrowserFunnelEvent,
  productId?: string | null,
): void {
  const payload = JSON.stringify({
    eventName,
    productId: productId ?? null,
    path: `${window.location.pathname}${window.location.search}`,
    idempotencyKey: crypto.randomUUID(),
  });

  if (navigator.sendBeacon) {
    navigator.sendBeacon(
      '/api/analytics/events',
      new Blob([payload], { type: 'application/json' }),
    );
    return;
  }

  void fetch('/api/analytics/events', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: payload,
    keepalive: true,
  });
}

/** Records a view only after the target actually enters the viewport. */
export function FunnelViewTracker({ eventName }: { eventName: 'pricing_viewed' }) {
  const marker = useRef<HTMLSpanElement>(null);
  const recorded = useRef(false);

  useEffect(() => {
    const target = marker.current;
    if (!target || recorded.current) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting || recorded.current) return;
        recorded.current = true;
        trackBrowserFunnelEvent(eventName);
        observer.disconnect();
      },
      { threshold: 0.1 },
    );

    observer.observe(target);
    return () => observer.disconnect();
  }, [eventName]);

  return <span ref={marker} aria-hidden className="sr-only" />;
}
