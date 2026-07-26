import { randomUUID } from 'crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { GRACE_PERIOD_DAYS } from '@/lib/env';
import {
  errorMessage,
  getFolderInfo,
  grantFolderAccess,
  isDirectPermission,
  listFolderPermissions,
  revokeFolderAccess,
  revokeFolderAccessByEmail,
  verifyFolderLockdown,
} from '@/lib/google/drive';
import { sendAccessGrantedEmail, sendAccessRevokedEmail } from '@/lib/email/send';
import type { AccessGrant, Product, Subscription } from '@/lib/db/types';
import type { ReconcileReport, UserSyncResult } from '@/lib/access/types';

export type { ReconcileReport, UserSyncResult };

/**
 * The access-sync engine.
 *
 * One rule governs everything: `access_grants` rows with `revoked_at is null`
 * are a mirror of real Drive permissions, and the desired state is derived
 * fresh from subscriptions + admin grants. Every entry point — webhook, admin
 * action, profile edit, nightly cron — computes the desired state and moves
 * Drive toward it. Nothing incrementally patches Drive on its own, which is
 * what makes a missed webhook a non-event.
 */

export type SyncTrigger = 'webhook' | 'cron' | 'admin' | 'profile_update' | 'checkout';

export interface SyncLogEntry {
  run_id: string;
  trigger: SyncTrigger;
  action: 'grant' | 'revoke' | 'noop' | 'verify' | 'error';
  user_id: string | null;
  folder_id: string | null;
  google_email: string | null;
  ok: boolean;
  detail: string | null;
}

const MS_PER_DAY = 86_400_000;
/** Tolerance for webhook lag on an otherwise-active subscription. */
const ACTIVE_SLACK_MS = MS_PER_DAY;

/**
 * Does this subscription currently entitle the user to access?
 *
 *   active    — until current_period_end (+1 day for webhook lag)
 *   past_due  — until the failure date + the grace period
 *   cancelled — until the end of the period already paid for
 *   expired   — never
 */
export function isEntitled(sub: Subscription, now: Date = new Date()): boolean {
  const periodEnd = sub.current_period_end ? new Date(sub.current_period_end) : null;

  switch (sub.status) {
    case 'active':
      if (!periodEnd) return true;
      return now.getTime() <= periodEnd.getTime() + ACTIVE_SLACK_MS;

    case 'past_due': {
      const failedAt = sub.past_due_since ? new Date(sub.past_due_since) : null;
      if (!failedAt) return periodEnd ? now <= periodEnd : true;
      return now.getTime() <= failedAt.getTime() + GRACE_PERIOD_DAYS * MS_PER_DAY;
    }

    case 'cancelled':
      return periodEnd ? now <= periodEnd : false;

    case 'expired':
    default:
      return false;
  }
}

interface DesiredFolder {
  productName: string;
  subscriptionId: string | null;
  /**
   * True when an admin comp/offline grant justifies this folder, regardless of
   * whether a subscription also covers it. Admin provenance must survive a
   * re-grant (e.g. after a Google email change) or the grant would silently
   * become subscription-scoped and vanish when the subscription lapses.
   */
  adminGranted: boolean;
}

interface DesiredState {
  /** folder id -> why the user is entitled to it */
  folders: Map<string, DesiredFolder>;
  googleEmail: string | null;
  loginEmail: string | null;
  fullName: string | null;
}

/**
 * Compute the folders a user should currently have access to: the union of all
 * entitled subscriptions' folders plus any live admin (comp/offline) grants.
 */
async function computeDesiredState(
  db: SupabaseClient,
  userId: string,
): Promise<DesiredState> {
  const [{ data: profile }, { data: subs }, { data: adminGrants }] = await Promise.all([
    db.from('profiles').select('google_email, full_name').eq('id', userId).maybeSingle(),
    db
      .from('subscriptions')
      .select('*, product:products(id, name, drive_folder_ids)')
      .eq('user_id', userId)
      .in('status', ['active', 'past_due', 'cancelled']),
    db
      .from('access_grants')
      .select('folder_id')
      .eq('user_id', userId)
      .eq('source', 'admin')
      .is('revoked_at', null),
  ]);

  const folders = new Map<string, DesiredFolder>();

  type Row = Subscription & { product: Pick<Product, 'id' | 'name' | 'drive_folder_ids'> | null };
  for (const sub of (subs ?? []) as Row[]) {
    if (!sub.product || !isEntitled(sub)) continue;
    for (const folderId of sub.product.drive_folder_ids ?? []) {
      // Duplicate coverage (solo + bundle): first writer wins, one grant only.
      if (!folders.has(folderId)) {
        folders.set(folderId, {
          productName: sub.product.name,
          subscriptionId: sub.id,
          adminGranted: false,
        });
      }
    }
  }

  // Admin grants layer on top: they add folders, and they mark folders a
  // subscription already covers as admin-backed so the flag survives a re-grant.
  for (const grant of adminGrants ?? []) {
    const existing = folders.get(grant.folder_id);
    if (existing) {
      existing.adminGranted = true;
    } else {
      folders.set(grant.folder_id, {
        productName: 'Admin grant',
        subscriptionId: null,
        adminGranted: true,
      });
    }
  }

  // The login email lives in auth.users, not profiles.
  let loginEmail: string | null = null;
  try {
    const { data } = await db.auth.admin.getUserById(userId);
    loginEmail = data.user?.email ?? null;
  } catch {
    loginEmail = null;
  }

  return {
    folders,
    googleEmail: profile?.google_email ?? null,
    loginEmail,
    fullName: profile?.full_name ?? null,
  };
}

/**
 * Bring one user's Drive access in line with their entitlements.
 *
 * Idempotent and safe to call from anywhere, as often as you like.
 */
export async function syncUserAccess(params: {
  userId: string;
  trigger: SyncTrigger;
  runId?: string;
  /** Send "access granted"/"access revoked" mail for the changes made. */
  notify?: boolean;
  /** Product name to use in the welcome email, when the caller knows it. */
  productNameHint?: string;
}): Promise<UserSyncResult> {
  const db = supabaseAdmin();
  const runId = params.runId ?? randomUUID();
  const logs: SyncLogEntry[] = [];
  const result: UserSyncResult = {
    userId: params.userId,
    granted: [],
    revoked: [],
    errors: [],
    skipped: null,
  };

  const desired = await computeDesiredState(db, params.userId);

  const { data: liveGrantsRaw } = await db
    .from('access_grants')
    .select('*')
    .eq('user_id', params.userId)
    .is('revoked_at', null);
  const liveGrants = (liveGrantsRaw ?? []) as AccessGrant[];

  const targetEmail = desired.googleEmail?.trim().toLowerCase() ?? null;

  // ---------------------------------------------------------------------------
  // No Google email on file: we cannot grant anything, and anything currently
  // granted is unattributable — revoke it rather than leaving it dangling.
  // ---------------------------------------------------------------------------
  if (!targetEmail) {
    if (desired.folders.size > 0) {
      result.skipped = 'no google_email on profile';
      logs.push({
        run_id: runId,
        trigger: params.trigger,
        action: 'error',
        user_id: params.userId,
        folder_id: null,
        google_email: null,
        ok: false,
        detail: `${desired.folders.size} folder(s) entitled but the profile has no Google email set.`,
      });
    }
    await revokeGrants(db, liveGrants, logs, runId, params.trigger, result, 'no google email');
    await writeLogs(db, logs);
    return result;
  }

  // ---------------------------------------------------------------------------
  // Revoke: grants that are no longer desired, or that point at a stale Google
  // account after the user changed their email.
  // ---------------------------------------------------------------------------
  const staleEmailGrants = liveGrants.filter(
    (g) => g.google_email.trim().toLowerCase() !== targetEmail,
  );
  const unwantedGrants = liveGrants.filter(
    (g) =>
      g.google_email.trim().toLowerCase() === targetEmail &&
      !desired.folders.has(g.folder_id) &&
      g.source !== 'admin',
  );

  await revokeGrants(db, staleEmailGrants, logs, runId, params.trigger, result, 'google email changed');
  await revokeGrants(db, unwantedGrants, logs, runId, params.trigger, result, 'no longer entitled');

  // ---------------------------------------------------------------------------
  // Grant: everything desired that is not already live under the current email.
  // ---------------------------------------------------------------------------
  const revokedIds = new Set([...staleEmailGrants, ...unwantedGrants].map((g) => g.id));
  const stillLive = new Set(
    liveGrants
      .filter((g) => !revokedIds.has(g.id) && g.google_email.trim().toLowerCase() === targetEmail)
      .map((g) => g.folder_id),
  );

  const newlyGrantedFolders: string[] = [];

  for (const [folderId, reason] of desired.folders) {
    if (stillLive.has(folderId)) continue;

    try {
      const { permissionId, reused } = await grantFolderAccess(folderId, targetEmail);

      // Capture the folder's real Drive name now, so the dashboard can label
      // the link without an API call per render and without depending on the
      // product's marketing copy lining up with its folder list.
      let folderName: string | null = null;
      try {
        folderName = (await getFolderInfo(folderId)).name;
      } catch {
        // Non-fatal: the UI falls back to the product name.
        folderName = null;
      }

      const { error } = await db.from('access_grants').insert({
        user_id: params.userId,
        folder_id: folderId,
        google_email: targetEmail,
        drive_permission_id: permissionId,
        folder_name: folderName,
        source: reason.adminGranted ? 'admin' : 'subscription',
        subscription_id: reason.subscriptionId,
      });

      if (error) {
        // The partial unique index rejected a concurrent duplicate — the other
        // writer already recorded this grant, so the end state is correct.
        if (error.code === '23505') {
          logs.push(logRow(runId, params.trigger, 'noop', params.userId, folderId, targetEmail, true,
            'already granted by the paired webhook — nothing to do'));
          continue;
        }
        throw new Error(error.message);
      }

      result.granted.push(folderId);
      newlyGrantedFolders.push(folderId);
      logs.push(logRow(runId, params.trigger, 'grant', params.userId, folderId, targetEmail, true,
        reused ? 'reused existing Drive permission' : `granted reader (${reason.productName})`));
    } catch (error) {
      const message = errorMessage(error);
      result.errors.push(`grant ${folderId}: ${message}`);
      logs.push(logRow(runId, params.trigger, 'error', params.userId, folderId, targetEmail, false,
        `grant failed: ${message}`));
    }
  }

  await writeLogs(db, logs);

  // ---------------------------------------------------------------------------
  // Notifications (best-effort, never blocks the sync)
  // ---------------------------------------------------------------------------
  if (params.notify && desired.loginEmail) {
    if (newlyGrantedFolders.length > 0) {
      await sendAccessGrantedEmail({
        to: desired.loginEmail,
        fullName: desired.fullName,
        productName:
          params.productNameHint ??
          desired.folders.get(newlyGrantedFolders[0])?.productName ??
          'your subscription',
        googleEmail: targetEmail,
        folders: await folderNames(db, params.userId, newlyGrantedFolders),
      });
    } else if (result.revoked.length > 0 && desired.folders.size === 0) {
      await sendAccessRevokedEmail({
        to: desired.loginEmail,
        fullName: desired.fullName,
        productName: params.productNameHint ?? 'your subscription',
      });
    }
  }

  return result;
}

async function revokeGrants(
  db: SupabaseClient,
  grants: AccessGrant[],
  logs: SyncLogEntry[],
  runId: string,
  trigger: SyncTrigger,
  result: UserSyncResult,
  reason: string,
): Promise<void> {
  for (const grant of grants) {
    try {
      if (grant.drive_permission_id) {
        await revokeFolderAccess(grant.folder_id, grant.drive_permission_id);
      } else {
        await revokeFolderAccessByEmail(grant.folder_id, grant.google_email);
      }

      await db
        .from('access_grants')
        .update({ revoked_at: new Date().toISOString() })
        .eq('id', grant.id);

      result.revoked.push(grant.folder_id);
      logs.push(logRow(runId, trigger, 'revoke', grant.user_id, grant.folder_id,
        grant.google_email, true, `revoked: ${reason}`));
    } catch (error) {
      const message = errorMessage(error);
      result.errors.push(`revoke ${grant.folder_id}: ${message}`);
      logs.push(logRow(runId, trigger, 'error', grant.user_id, grant.folder_id,
        grant.google_email, false, `revoke failed: ${message}`));
    }
  }
}

// =============================================================================
// Reconciliation — the safety net
// =============================================================================

/**
 * Full two-way reconciliation.
 *
 * Pass 1 (DB -> Drive): every user with a live subscription or a live grant is
 *   re-synced, which fixes anything a missed webhook left behind.
 *
 * Pass 2 (Drive -> DB): every content folder's real permission list is compared
 *   against the live grants, and reader permissions we have no record of are
 *   removed. This is what catches a grant that was written to Drive but whose
 *   database write failed, or a permission added by hand.
 *
 * Pass 3: verify each folder is still locked down (copy/print/download off).
 */
export async function reconcileAllAccess(
  trigger: SyncTrigger = 'cron',
): Promise<ReconcileReport> {
  const startedAt = Date.now();
  const db = supabaseAdmin();
  const runId = randomUUID();

  const report: ReconcileReport = {
    runId,
    usersChecked: 0,
    granted: 0,
    revoked: 0,
    orphanPermissionsRemoved: 0,
    foldersVerified: 0,
    filesLocked: 0,
    lockdownIssues: [],
    errors: [],
    durationMs: 0,
  };

  // Move lapsed subscriptions to `expired` first so the desired state below is
  // already correct for anyone whose paid period ran out.
  const { error: expireError } = await db.rpc('expire_lapsed_subscriptions');
  if (expireError) {
    report.errors.push(`expire_lapsed_subscriptions: ${expireError.message}`);
  }

  // ---- Pass 1: DB -> Drive --------------------------------------------------
  const userIds = new Set<string>();

  const { data: subUsers } = await db
    .from('subscriptions')
    .select('user_id')
    .in('status', ['active', 'past_due', 'cancelled']);
  for (const row of subUsers ?? []) userIds.add(row.user_id);

  const { data: grantUsers } = await db
    .from('access_grants')
    .select('user_id')
    .is('revoked_at', null);
  for (const row of grantUsers ?? []) userIds.add(row.user_id);

  for (const userId of userIds) {
    try {
      const result = await syncUserAccess({ userId, trigger, runId, notify: false });
      report.usersChecked += 1;
      report.granted += result.granted.length;
      report.revoked += result.revoked.length;
      report.errors.push(...result.errors.map((e) => `user ${userId}: ${e}`));
    } catch (error) {
      report.errors.push(`user ${userId}: ${errorMessage(error)}`);
    }
  }

  // ---- Pass 2 & 3: Drive -> DB, plus lockdown verification ------------------
  const { data: products } = await db
    .from('products')
    .select('drive_folder_ids')
    .eq('active', true);

  const allFolders = new Set<string>();
  for (const product of products ?? []) {
    for (const folderId of product.drive_folder_ids ?? []) allFolders.add(folderId);
  }
  const { data: grantFolders } = await db
    .from('access_grants')
    .select('folder_id')
    .is('revoked_at', null);
  for (const row of grantFolders ?? []) allFolders.add(row.folder_id);

  const logs: SyncLogEntry[] = [];
  const serviceAccountEmail = await serviceAccountEmailSafe();
  /** Files already inspected this run — see the note at the call site. */
  const lockdownSeen = new Set<string>();

  for (const folderId of allFolders) {
    try {
      const { data: liveForFolder } = await db
        .from('access_grants')
        .select('google_email')
        .eq('folder_id', folderId)
        .is('revoked_at', null);

      const authorised = new Set(
        (liveForFolder ?? []).map((g) => g.google_email.trim().toLowerCase()),
      );

      for (const permission of await listFolderPermissions(folderId)) {
        const email = permission.emailAddress?.toLowerCase();
        // Only ever touch reader permissions for individual users. Owners,
        // writers and content managers belong to the resource owner.
        if (!email || permission.type !== 'user' || permission.role !== 'reader') continue;
        if (email === serviceAccountEmail) continue;
        // Inherited permissions belong to an ancestor folder, which has its own
        // grants and its own pass through this loop. With nested products (an
        // MB2 folder containing per-specialty subfolders) a bundle subscriber
        // shows up on every child folder without holding a grant there —
        // deleting that here would revoke the access their bundle pays for.
        if (!isDirectPermission(permission)) continue;
        if (authorised.has(email)) continue;

        await revokeFolderAccess(folderId, permission.id!);
        report.orphanPermissionsRemoved += 1;
        logs.push(logRow(runId, trigger, 'revoke', null, folderId, email, true,
          'orphan Drive permission with no matching active grant'));
      }

      // `lockdownSeen` is shared across the whole run: nested products mean
      // MB4/ and MB4/Internal Medicine/ overlap, and without it every file in
      // a subfolder would be scanned once per ancestor product.
      const lockdown = await verifyFolderLockdown(folderId, { seen: lockdownSeen });
      report.foldersVerified += 1;
      report.filesLocked += lockdown.repaired;

      // Backfill display names for grants created before folder_name existed,
      // or whose name lookup failed at grant time. Free — the lockdown check
      // already fetched the folder metadata.
      if (lockdown.name) {
        await db
          .from('access_grants')
          .update({ folder_name: lockdown.name })
          .eq('folder_id', folderId)
          .is('folder_name', null);
      }

      if (!lockdown.ok) report.lockdownIssues.push(lockdown.detail);
      if (!lockdown.ok || lockdown.repaired > 0) {
        logs.push(logRow(runId, trigger, 'verify', null, folderId, null, lockdown.ok,
          lockdown.detail));
      }
    } catch (error) {
      const message = errorMessage(error);
      report.errors.push(`folder ${folderId}: ${message}`);
      logs.push(logRow(runId, trigger, 'error', null, folderId, null, false, message));
    }
  }

  report.durationMs = Date.now() - startedAt;

  logs.push(logRow(runId, trigger, report.errors.length ? 'error' : 'verify', null, null, null,
    report.errors.length === 0,
    `reconcile finished: ${report.usersChecked} users, +${report.granted} granted, ` +
      `${report.filesLocked} file(s) re-locked, ` +
      `-${report.revoked} revoked, ${report.orphanPermissionsRemoved} orphans removed, ` +
      `${report.foldersVerified} folders verified, ${report.errors.length} errors ` +
      `(${report.durationMs}ms)`));

  await writeLogs(db, logs);
  return report;
}

// =============================================================================
// helpers
// =============================================================================

function logRow(
  runId: string,
  trigger: SyncTrigger,
  action: SyncLogEntry['action'],
  userId: string | null,
  folderId: string | null,
  googleEmail: string | null,
  ok: boolean,
  detail: string | null,
): SyncLogEntry {
  return {
    run_id: runId,
    trigger,
    action,
    user_id: userId,
    folder_id: folderId,
    google_email: googleEmail,
    ok,
    detail,
  };
}

async function writeLogs(db: SupabaseClient, logs: SyncLogEntry[]): Promise<void> {
  if (logs.length === 0) return;
  const { error } = await db.from('sync_logs').insert(logs);
  if (error) console.error('[sync] failed to write sync_logs:', error.message);
}

/**
 * Resolve folder ids to display names for the welcome email.
 *
 * Reads the names captured on the grant rows we just wrote, falling back to a
 * live lookup only for anything missing. Avoids a second round of Drive calls
 * on the hot path immediately after checkout.
 */
async function folderNames(
  db: SupabaseClient,
  userId: string,
  folderIds: string[],
): Promise<{ id: string; name: string }[]> {
  const { data } = await db
    .from('access_grants')
    .select('folder_id, folder_name')
    .eq('user_id', userId)
    .in('folder_id', folderIds)
    .is('revoked_at', null);

  const stored = new Map(
    (data ?? [])
      .filter((row) => row.folder_name)
      .map((row) => [row.folder_id as string, row.folder_name as string]),
  );

  return Promise.all(
    folderIds.map(async (id) => {
      const known = stored.get(id);
      if (known) return { id, name: known };
      try {
        return { id, name: (await getFolderInfo(id)).name };
      } catch {
        return { id, name: 'Course folder' };
      }
    }),
  );
}

async function serviceAccountEmailSafe(): Promise<string> {
  try {
    const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON ?? '';
    const decoded = raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
    return (JSON.parse(decoded).client_email ?? '').toLowerCase();
  } catch {
    return '';
  }
}
