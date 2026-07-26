import { NextResponse } from 'next/server';
import { z } from 'zod';
import { randomUUID } from 'crypto';
import { requireAdminApi } from '@/lib/auth/api';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { syncUserAccess } from '@/lib/access/sync';
import { grantFolderAccess, revokeFolderAccess, errorMessage } from '@/lib/google/drive';
import type { AccessGrant, Product, Profile } from '@/lib/db/types';

export const runtime = 'nodejs';

const grantSchema = z.object({
  action: z.literal('grant'),
  userId: z.string().uuid(),
  productId: z.string().uuid(),
  note: z.string().max(500).optional(),
});

const revokeSchema = z.object({
  action: z.literal('revoke'),
  userId: z.string().uuid(),
  /** Omit to revoke every live admin grant for the user. */
  folderIds: z.array(z.string()).optional(),
});

const bodySchema = z.discriminatedUnion('action', [grantSchema, revokeSchema]);

/**
 * Manual grant / revoke, for offline payments and comp access.
 *
 * Admin grants are recorded with `source = 'admin'` and no subscription, which
 * makes them permanent as far as the sync engine is concerned: the nightly
 * reconcile treats them as desired state and never expires them. Only an admin
 * revoke removes them.
 */
export async function POST(request: Request) {
  const session = await requireAdminApi();
  if ('response' in session) return session.response;

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Invalid request.' },
      { status: 400 },
    );
  }

  const db = supabaseAdmin();
  const body = parsed.data;

  const { data: profile } = await db
    .from('profiles')
    .select('id, google_email, full_name')
    .eq('id', body.userId)
    .maybeSingle<Pick<Profile, 'id' | 'google_email' | 'full_name'>>();

  if (!profile) {
    return NextResponse.json({ error: 'User not found.' }, { status: 404 });
  }
  if (!profile.google_email) {
    return NextResponse.json(
      { error: 'That user has not set a Google account email yet.' },
      { status: 409 },
    );
  }

  const runId = randomUUID();
  const googleEmail = profile.google_email.toLowerCase();

  // ---------------------------------------------------------------------------
  if (body.action === 'grant') {
    const { data: product } = await db
      .from('products')
      .select('*')
      .eq('id', body.productId)
      .maybeSingle<Product>();

    if (!product) {
      return NextResponse.json({ error: 'Product not found.' }, { status: 404 });
    }
    if (product.drive_folder_ids.length === 0) {
      return NextResponse.json(
        { error: `${product.name} has no Drive folder IDs configured yet.` },
        { status: 409 },
      );
    }

    const granted: string[] = [];
    const errors: string[] = [];

    for (const folderId of product.drive_folder_ids) {
      try {
        const { permissionId } = await grantFolderAccess(folderId, googleEmail);

        // Promote an existing subscription-sourced grant to an admin grant so
        // it survives the subscription lapsing.
        const { data: existing } = await db
          .from('access_grants')
          .select('id')
          .eq('user_id', body.userId)
          .eq('folder_id', folderId)
          .is('revoked_at', null)
          .maybeSingle<{ id: string }>();

        if (existing) {
          await db
            .from('access_grants')
            .update({ source: 'admin', note: body.note ?? null, drive_permission_id: permissionId })
            .eq('id', existing.id);
        } else {
          await db.from('access_grants').insert({
            user_id: body.userId,
            folder_id: folderId,
            google_email: googleEmail,
            drive_permission_id: permissionId,
            source: 'admin',
            note: body.note ?? null,
          });
        }

        granted.push(folderId);
      } catch (error) {
        errors.push(`${folderId}: ${errorMessage(error)}`);
      }
    }

    await db.from('sync_logs').insert({
      run_id: runId,
      trigger: 'admin',
      action: errors.length ? 'error' : 'grant',
      user_id: body.userId,
      google_email: googleEmail,
      ok: errors.length === 0,
      detail:
        `admin grant "${product.name}": ${granted.length}/${product.drive_folder_ids.length} folders` +
        (errors.length ? ` — ${errors.join('; ')}` : ''),
    });

    return NextResponse.json({ ok: errors.length === 0, granted, errors });
  }

  // ---------------------------------------------------------------------------
  // revoke
  // ---------------------------------------------------------------------------
  let query = db
    .from('access_grants')
    .select('*')
    .eq('user_id', body.userId)
    .eq('source', 'admin')
    .is('revoked_at', null);

  if (body.folderIds?.length) {
    query = query.in('folder_id', body.folderIds);
  }

  const { data: grants } = await query;
  const revoked: string[] = [];
  const errors: string[] = [];

  for (const grant of (grants ?? []) as AccessGrant[]) {
    try {
      if (grant.drive_permission_id) {
        await revokeFolderAccess(grant.folder_id, grant.drive_permission_id);
      }
      await db
        .from('access_grants')
        .update({ revoked_at: new Date().toISOString() })
        .eq('id', grant.id);
      revoked.push(grant.folder_id);
    } catch (error) {
      errors.push(`${grant.folder_id}: ${errorMessage(error)}`);
    }
  }

  await db.from('sync_logs').insert({
    run_id: runId,
    trigger: 'admin',
    action: errors.length ? 'error' : 'revoke',
    user_id: body.userId,
    google_email: googleEmail,
    ok: errors.length === 0,
    detail:
      `admin revoke: ${revoked.length} folder(s)` + (errors.length ? ` — ${errors.join('; ')}` : ''),
  });

  // Re-sync so any folders the user is still entitled to via a paid
  // subscription are restored immediately.
  await syncUserAccess({ userId: body.userId, trigger: 'admin', runId });

  return NextResponse.json({ ok: errors.length === 0, revoked, errors });
}
