'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { Product } from '@/lib/db/types';

export function ManualAccessControls({
  userId,
  googleEmail,
  hasGoogleEmail,
  hasAdminGrants,
  products,
}: {
  userId: string;
  googleEmail: string | null;
  hasGoogleEmail: boolean;
  hasAdminGrants: boolean;
  products: Product[];
}) {
  const router = useRouter();
  const [productId, setProductId] = useState('');
  const [note, setNote] = useState('');
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [movingEmail, setMovingEmail] = useState(false);
  const [newEmail, setNewEmail] = useState(googleEmail ?? '');

  const grantable = products.filter((p) => p.drive_folder_ids.length > 0);

  type AccessResponse = {
    ok?: boolean;
    error?: string;
    errors?: string[];
    granted?: string[];
    revoked?: string[];
  };

  async function call(
    body: Record<string, unknown>,
    successText: (data: AccessResponse) => string,
  ) {
    setWorking(true);
    setMessage(null);

    const res = await fetch('/api/admin/access', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as AccessResponse;

    setWorking(false);

    if (!res.ok || data.ok === false) {
      // Partial failures come back as an `errors` array rather than `error`.
      const detail = data.error ?? (data.errors?.length ? data.errors.join('; ') : null);
      setMessage({ ok: false, text: detail ?? 'Something went wrong.' });
      router.refresh();
      return;
    }

    setMessage({ ok: true, text: successText(data) });
    router.refresh();
  }

  /**
   * Move a subscriber's Drive delivery address.
   *
   * Sign-in is Google OAuth, so this is normally correct by construction. It
   * exists for the one case OAuth can't fix itself: someone who paid on one
   * Google account and needs the resources on another.
   */
  async function moveEmail() {
    setWorking(true);
    setMessage(null);

    const res = await fetch('/api/admin/google-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, googleEmail: newEmail }),
    });
    const data = await res.json().catch(() => ({}));

    setWorking(false);

    if (!res.ok) {
      setMessage({ ok: false, text: data.error ?? 'Could not move the Drive email.' });
      return;
    }

    setMovingEmail(false);
    setMessage({
      ok: true,
      text:
        data.warning ??
        (data.unchanged
          ? 'No change.'
          : `Moved to ${data.googleEmail} — ${data.revoked} revoked, ${data.granted} granted.`),
    });
    router.refresh();
  }

  if (!hasGoogleEmail) {
    return (
      <p className="text-sm text-muted">
        This account has no Google email on file, so access cannot be granted yet.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-[200px] flex-1">
          <label className="label text-xs">Grant a product manually</label>
          <select
            className="input"
            value={productId}
            onChange={(e) => setProductId(e.target.value)}
          >
            <option value="">Choose a product…</option>
            {grantable.map((product) => (
              <option key={product.id} value={product.id}>
                {product.name}
              </option>
            ))}
          </select>
        </div>

        <div className="min-w-[180px] flex-1">
          <label className="label text-xs">Reason (optional)</label>
          <input
            className="input"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Paid by transfer, 12 Mar"
          />
        </div>

        <button
          type="button"
          className="btn-primary"
          disabled={!productId || working}
          onClick={() =>
            call(
              { action: 'grant', userId, productId, note: note.trim() || undefined },
              (data) => `Granted ${data.granted?.length ?? 0} folder(s).`,
            )
          }
        >
          {working ? 'Working…' : 'Grant'}
        </button>

        {hasAdminGrants && (
          <button
            type="button"
            className="btn-danger"
            disabled={working}
            onClick={() => {
              if (!window.confirm('Revoke all manual grants for this user?')) return;
              call({ action: 'revoke', userId }, (data) =>
                `Revoked ${data.revoked?.length ?? 0} manual grant(s).`,
              );
            }}
          >
            Revoke manual grants
          </button>
        )}
      </div>

      {movingEmail ? (
        <div className="flex flex-wrap items-end gap-2 border-t border-line pt-3">
          <div className="min-w-[240px] flex-1">
            <label className="label text-xs">Move Drive access to another Google account</label>
            <input
              type="email"
              className="input"
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              placeholder="them@gmail.com"
            />
          </div>
          <button
            type="button"
            className="btn-primary"
            disabled={working || !newEmail.trim()}
            onClick={moveEmail}
          >
            {working ? 'Moving…' : 'Move access'}
          </button>
          <button
            type="button"
            className="btn-secondary"
            disabled={working}
            onClick={() => {
              setNewEmail(googleEmail ?? '');
              setMovingEmail(false);
            }}
          >
            Cancel
          </button>
        </div>
      ) : (
        <button
          type="button"
          className="text-sm text-muted underline hover:text-ink"
          onClick={() => setMovingEmail(true)}
        >
          Move Drive access to another Google account
        </button>
      )}

      {message && (
        <p className={`text-sm ${message.ok ? 'text-emerald-700' : 'text-red-700'}`}>
          {message.text}
        </p>
      )}
    </div>
  );
}
