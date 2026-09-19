'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Alert } from '@/components/ui';
import { formatNaira } from '@/lib/format';
import type { Product, ProductType } from '@/lib/db/types';

type Draft = {
  name: string;
  slug: string;
  description: string;
  type: ProductType;
  price_ngn: string;
  paystack_plan_code: string;
  drive_folder_ids: string;
  contents: string;
  covers_product_ids: string[];
  active: boolean;
  sort_order: string;
};

const emptyDraft: Draft = {
  name: '',
  slug: '',
  description: '',
  type: 'solo',
  price_ngn: '5000',
  paystack_plan_code: '',
  drive_folder_ids: '',
  contents: '',
  covers_product_ids: [],
  active: true,
  sort_order: '0',
};

function toDraft(product: Product): Draft {
  return {
    name: product.name,
    slug: product.slug,
    description: product.description ?? '',
    type: product.type,
    price_ngn: String(product.price_ngn),
    paystack_plan_code: product.paystack_plan_code ?? '',
    drive_folder_ids: product.drive_folder_ids.join('\n'),
    contents: product.contents.join('\n'),
    covers_product_ids: product.covers_product_ids ?? [],
    active: product.active,
    sort_order: String(product.sort_order),
  };
}

function toPayload(draft: Draft) {
  const lines = (value: string) =>
    value
      .split(/[\n,]/)
      .map((line) => line.trim())
      .filter(Boolean);

  return {
    name: draft.name.trim(),
    slug: draft.slug.trim(),
    description: draft.description.trim() || null,
    type: draft.type,
    price_ngn: Number(draft.price_ngn) || 0,
    paystack_plan_code: draft.paystack_plan_code.trim() || null,
    drive_folder_ids: lines(draft.drive_folder_ids),
    contents: lines(draft.contents),
    covers_product_ids: draft.type === 'bundle' ? draft.covers_product_ids : [],
    active: draft.active,
    sort_order: Number(draft.sort_order) || 0,
  };
}

export function ProductManager({
  initialProducts,
  subscriberCounts,
}: {
  initialProducts: Product[];
  subscriberCounts: Record<string, number>;
}) {
  const router = useRouter();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Candidates for "this bundle replaces" — solo products other than the one
  // being edited.
  const otherSolos = initialProducts.filter((p) => p.type === 'solo' && p.id !== editingId);

  function startCreate() {
    setDraft(emptyDraft);
    setCreating(true);
    setEditingId(null);
    setError(null);
  }

  function startEdit(product: Product) {
    setDraft(toDraft(product));
    setEditingId(product.id);
    setCreating(false);
    setError(null);
  }

  function close() {
    setCreating(false);
    setEditingId(null);
    setError(null);
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);

    const url = editingId ? `/api/admin/products/${editingId}` : '/api/admin/products';
    const res = await fetch(url, {
      method: editingId ? 'PATCH' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(toPayload(draft)),
    });
    const body = await res.json().catch(() => ({}));

    setSaving(false);

    if (!res.ok) {
      setError(body.error ?? 'Could not save the product.');
      return;
    }

    setNotice(editingId ? 'Product updated.' : 'Product created.');
    close();
    router.refresh();
  }

  async function deactivate(product: Product) {
    const count = subscriberCounts[product.id] ?? 0;
    const confirmed = window.confirm(
      count > 0
        ? `${product.name} has ${count} live subscriber(s). Deactivating hides it from the ` +
            `landing page and blocks new checkouts. Existing subscribers keep access until their ` +
            `subscriptions end. Continue?`
        : `Deactivate ${product.name}?`,
    );
    if (!confirmed) return;

    const res = await fetch(`/api/admin/products/${product.id}`, { method: 'DELETE' });
    const body = await res.json().catch(() => ({}));

    if (!res.ok) {
      setError(body.error ?? 'Could not deactivate.');
      return;
    }

    setNotice(body.message ?? 'Deactivated.');
    router.refresh();
  }

  return (
    <div className="space-y-5">
      {error && <Alert tone="error">{error}</Alert>}
      {notice && <Alert tone="success">{notice}</Alert>}

      {!creating && !editingId && (
        <button type="button" className="btn-primary" onClick={startCreate}>
          New product
        </button>
      )}

      {(creating || editingId) && (
        <form onSubmit={save} className="card space-y-5 p-5 sm:p-6">
          <div>
            <p className="page-kicker">Product setup</p>
            <h2 className="section-heading mt-1">{editingId ? 'Edit product' : 'New product'}</h2>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name">
              <input
                className="input"
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                required
              />
            </Field>

            <Field label="Slug" hint="Lowercase letters, numbers and hyphens.">
              <input
                className="input"
                value={draft.slug}
                onChange={(e) => setDraft({ ...draft, slug: e.target.value })}
                pattern="[a-z0-9-]+"
                required
              />
            </Field>

            <Field label="Type">
              <select
                className="input"
                value={draft.type}
                onChange={(e) => setDraft({ ...draft, type: e.target.value as ProductType })}
              >
                <option value="bundle">Bundle (MB level)</option>
                <option value="solo">Solo (single specialty)</option>
              </select>
            </Field>

            <Field label="Price (₦ / month)">
              <input
                type="number"
                min={0}
                step={100}
                className="input"
                value={draft.price_ngn}
                onChange={(e) => setDraft({ ...draft, price_ngn: e.target.value })}
                required
              />
            </Field>

            <Field
              label="Paystack plan code"
              hint="From Paystack → Plans. Required for checkout."
            >
              <input
                className="input"
                value={draft.paystack_plan_code}
                onChange={(e) => setDraft({ ...draft, paystack_plan_code: e.target.value })}
                placeholder="PLN_xxxxxxxxxx"
              />
            </Field>

            <Field label="Sort order" hint="Lower numbers appear first.">
              <input
                type="number"
                className="input"
                value={draft.sort_order}
                onChange={(e) => setDraft({ ...draft, sort_order: e.target.value })}
              />
            </Field>
          </div>

          <Field label="Description">
            <textarea
              className="input"
              rows={2}
              value={draft.description}
              onChange={(e) => setDraft({ ...draft, description: e.target.value })}
            />
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Drive folder IDs"
              hint="One per line — the last path segment of the folder URL. Usually just one: point at the highest folder this product covers and Drive shares everything inside it."
            >
              <textarea
                className="input font-mono text-xs"
                rows={5}
                value={draft.drive_folder_ids}
                onChange={(e) => setDraft({ ...draft, drive_folder_ids: e.target.value })}
                placeholder={'1AbCdEfGhIjKlMnOpQrStUvWxYz'}
              />
            </Field>

            <Field
              label="What's included"
              hint="One per line. Shown on the landing page pricing card. Free text — this does not have to match the folder IDs."
            >
              <textarea
                className="input"
                rows={5}
                value={draft.contents}
                onChange={(e) => setDraft({ ...draft, contents: e.target.value })}
                placeholder={'Anatomic Pathology\nHematology\nChemical Pathology\nMicrobiology'}
              />
            </Field>
          </div>

          {draft.type === 'bundle' && otherSolos.length > 0 && (
            <Field
              label="This bundle replaces"
              hint="Students subscribed to any of these get a warning to cancel it before paying for this bundle — there is no proration, so without it they pay twice."
            >
              <div className="quiet-surface grid gap-2 p-3 sm:grid-cols-2">
                {otherSolos.map((solo) => (
                  <label key={solo.id} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={draft.covers_product_ids.includes(solo.id)}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          covers_product_ids: e.target.checked
                            ? [...draft.covers_product_ids, solo.id]
                            : draft.covers_product_ids.filter((id) => id !== solo.id),
                        })
                      }
                    />
                    {solo.name}
                  </label>
                ))}
              </div>
            </Field>
          )}

          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={draft.active}
              onChange={(e) => setDraft({ ...draft, active: e.target.checked })}
            />
            Active (visible on the landing page and open for checkout)
          </label>

          <div className="flex gap-2 border-t border-line pt-4">
            <button type="submit" className="btn-primary" disabled={saving}>
              {saving ? 'Saving…' : editingId ? 'Save changes' : 'Create product'}
            </button>
            <button type="button" className="btn-secondary" onClick={close} disabled={saving}>
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="card divide-y divide-line overflow-hidden">
        {initialProducts.map((product) => {
          const ready = !!product.paystack_plan_code && product.drive_folder_ids.length > 0;
          const count = subscriberCounts[product.id] ?? 0;

          return (
            <div key={product.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-4 transition hover:bg-brand/[0.025]">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{product.name}</span>
                  <span className="badge bg-gray-100 text-gray-600">{product.type}</span>
                  {!product.active && <span className="badge bg-gray-100 text-gray-500">Inactive</span>}
                  {product.active && !ready && (
                    <span className="badge bg-amber-50 text-amber-700">Not sellable</span>
                  )}
                </div>
                <p className="mt-1 text-sm text-muted">
                  {formatNaira(product.price_ngn)}/month · {product.drive_folder_ids.length} folder(s) ·{' '}
                  {count} live subscriber(s)
                  {product.paystack_plan_code ? ` · ${product.paystack_plan_code}` : ' · no plan code'}
                </p>
                {product.type === 'bundle' && (product.covers_product_ids?.length ?? 0) > 0 && (
                  <p className="mt-1 text-xs text-muted">
                    Replaces:{' '}
                    {product.covers_product_ids
                      .map((id) => initialProducts.find((p) => p.id === id)?.name ?? '?')
                      .join(', ')}
                  </p>
                )}
              </div>

              <div className="flex gap-2">
                <button type="button" className="btn-secondary" onClick={() => startEdit(product)}>
                  Edit
                </button>
                {product.active && (
                  <button type="button" className="btn-danger" onClick={() => deactivate(product)}>
                    Deactivate
                  </button>
                )}
              </div>
            </div>
          );
        })}

        {initialProducts.length === 0 && (
          <p className="px-5 py-10 text-center text-sm text-muted">No products yet.</p>
        )}
      </div>
    </div>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <span className="label">{label}</span>
      {children}
      {hint && <p className="mt-1.5 text-xs text-muted">{hint}</p>}
    </div>
  );
}
