import { google, type drive_v3 } from 'googleapis';
import { JWT } from 'google-auth-library';
import { env } from '@/lib/env';

/**
 * Google Drive access layer.
 *
 * The service account is added as Content Manager on every content folder by
 * the resource owner. It can therefore share those folders with subscribers,
 * but owns nothing — revoking the service account revokes the whole system's
 * reach without touching the underlying files.
 */

const SCOPES = ['https://www.googleapis.com/auth/drive'];

let cachedDrive: drive_v3.Drive | null = null;

function serviceAccountCredentials(): { client_email: string; private_key: string } {
  const raw = env.googleServiceAccountJson;

  // Accept both base64 (documented) and raw JSON (convenient locally).
  const decoded = raw.trim().startsWith('{')
    ? raw
    : Buffer.from(raw, 'base64').toString('utf8');

  let parsed: { client_email?: string; private_key?: string };
  try {
    parsed = JSON.parse(decoded);
  } catch {
    throw new Error(
      'GOOGLE_SERVICE_ACCOUNT_JSON is not valid JSON (after base64 decoding). ' +
        'Re-encode the service account key file.',
    );
  }

  if (!parsed.client_email || !parsed.private_key) {
    throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON is missing client_email or private_key.');
  }

  return {
    client_email: parsed.client_email,
    // Vercel env vars often collapse real newlines into the literal two chars.
    private_key: parsed.private_key.replace(/\\n/g, '\n'),
  };
}

export function driveClient(): drive_v3.Drive {
  if (cachedDrive) return cachedDrive;

  const { client_email, private_key } = serviceAccountCredentials();
  const auth = new JWT({ email: client_email, key: private_key, scopes: SCOPES });

  cachedDrive = google.drive({ version: 'v3', auth });
  return cachedDrive;
}

/** Shared params — all content lives in Shared Drives in practice. */
const SHARED_DRIVE_PARAMS = { supportsAllDrives: true } as const;

export interface GrantResult {
  permissionId: string;
  /** True when a matching permission already existed and was reused. */
  reused: boolean;
}

/**
 * Grant view-only access to one folder for one Google account.
 *
 * Idempotent: if the account already holds a permission on the folder we reuse
 * its id rather than creating a duplicate, so a replayed webhook or a
 * reconcile pass cannot produce two permissions for the same person.
 */
export async function grantFolderAccess(
  folderId: string,
  googleEmail: string,
): Promise<GrantResult> {
  const drive = driveClient();

  const existing = await findPermissionForEmail(folderId, googleEmail);
  if (existing?.id) {
    return { permissionId: existing.id, reused: true };
  }

  const res = await drive.permissions.create({
    fileId: folderId,
    ...SHARED_DRIVE_PARAMS,
    // The app sends its own welcome email with folder links.
    sendNotificationEmail: false,
    fields: 'id',
    requestBody: {
      role: 'reader',
      type: 'user',
      emailAddress: googleEmail,
    },
  });

  if (!res.data.id) {
    throw new Error(`Drive returned no permission id for ${googleEmail} on ${folderId}`);
  }

  return { permissionId: res.data.id, reused: false };
}

/**
 * Revoke a permission. Treats "already gone" as success: if the owner removed
 * the permission by hand, the desired end state is still reached.
 */
export async function revokeFolderAccess(
  folderId: string,
  permissionId: string,
): Promise<{ alreadyAbsent: boolean }> {
  const drive = driveClient();

  try {
    await drive.permissions.delete({
      fileId: folderId,
      permissionId,
      ...SHARED_DRIVE_PARAMS,
    });
    return { alreadyAbsent: false };
  } catch (error) {
    if (isNotFound(error)) return { alreadyAbsent: true };
    throw error;
  }
}

/**
 * Revoke by email rather than by stored permission id. Used by reconciliation
 * to clean up permissions the database has no record of.
 */
export async function revokeFolderAccessByEmail(
  folderId: string,
  googleEmail: string,
): Promise<{ alreadyAbsent: boolean }> {
  const existing = await findPermissionForEmail(folderId, googleEmail);
  if (!existing?.id) return { alreadyAbsent: true };
  return revokeFolderAccess(folderId, existing.id);
}

/**
 * Is this permission set on the folder itself, rather than inherited from an
 * ancestor?
 *
 * Only direct permissions are ours to manage. An inherited one belongs to the
 * parent folder — deleting it from the child either fails outright or, worse,
 * strips access the parent's own grant was providing.
 *
 * `permissionDetails` is only returned for Shared Drive items. On My Drive,
 * `permissions.list` returns direct permissions only, so its absence correctly
 * means "direct".
 */
export function isDirectPermission(permission: drive_v3.Schema$Permission): boolean {
  const details = permission.permissionDetails;
  if (!details || details.length === 0) return true;
  return details.some((detail) => detail.inherited === false);
}

/**
 * Find a permission granted directly on this folder for an email.
 *
 * Deliberately ignores inherited permissions. If a student already reaches
 * `MB2/Pathology` through a bundle grant on `MB2/` and then buys the Pathology
 * solo product, we must create a *new* direct permission — reusing the
 * inherited one would record the parent's permission id against the child
 * folder, and cancelling the solo plan would then revoke their bundle access.
 */
export async function findPermissionForEmail(
  folderId: string,
  googleEmail: string,
): Promise<drive_v3.Schema$Permission | null> {
  const target = googleEmail.trim().toLowerCase();
  for (const permission of await listFolderPermissions(folderId)) {
    if (permission.emailAddress?.toLowerCase() !== target) continue;
    if (!isDirectPermission(permission)) continue;
    return permission;
  }
  return null;
}

export async function listFolderPermissions(
  folderId: string,
): Promise<drive_v3.Schema$Permission[]> {
  const drive = driveClient();
  const permissions: drive_v3.Schema$Permission[] = [];
  let pageToken: string | undefined;

  do {
    const res: { data: drive_v3.Schema$PermissionList } = await drive.permissions.list({
      fileId: folderId,
      ...SHARED_DRIVE_PARAMS,
      // permissionDetails tells us whether a permission is set directly on this
      // folder or inherited from an ancestor. Essential when products are
      // nested (a bundle folder containing per-specialty subfolders).
      fields:
        'nextPageToken, permissions(id, emailAddress, role, type, deleted, ' +
        'permissionDetails(inherited, inheritedFrom, role))',
      pageSize: 100,
      pageToken,
    });
    permissions.push(...(res.data.permissions ?? []));
    pageToken = res.data.nextPageToken ?? undefined;
  } while (pageToken);

  return permissions;
}

export interface FolderInfo {
  id: string;
  name: string;
  copyRequiresWriterPermission: boolean;
}

/** Folder metadata, used for the admin folder picker and the lockdown check. */
export async function getFolderInfo(folderId: string): Promise<FolderInfo> {
  const drive = driveClient();
  const res = await drive.files.get({
    fileId: folderId,
    ...SHARED_DRIVE_PARAMS,
    fields: 'id, name, copyRequiresWriterPermission',
  });

  return {
    id: res.data.id ?? folderId,
    name: res.data.name ?? '(unnamed)',
    copyRequiresWriterPermission: res.data.copyRequiresWriterPermission ?? false,
  };
}

/**
 * Verify a folder is locked down (download/print/copy disabled for readers).
 *
 * The owner sets this once by hand; the daily job re-checks it and reports
 * drift rather than silently trusting it. We attempt a repair, which succeeds
 * only where the service account has enough authority.
 */
export async function verifyFolderLockdown(
  folderId: string,
): Promise<{ ok: boolean; repaired: boolean; detail: string; name: string | null }> {
  const drive = driveClient();

  let info: FolderInfo;
  try {
    info = await getFolderInfo(folderId);
  } catch (error) {
    return {
      ok: false,
      repaired: false,
      detail: `unreadable: ${errorMessage(error)}`,
      name: null,
    };
  }

  if (info.copyRequiresWriterPermission) {
    return {
      ok: true,
      repaired: false,
      detail: `"${info.name}" is locked down`,
      name: info.name,
    };
  }

  try {
    await drive.files.update({
      fileId: folderId,
      ...SHARED_DRIVE_PARAMS,
      requestBody: { copyRequiresWriterPermission: true },
    });
    return {
      ok: true,
      repaired: true,
      detail: `"${info.name}" copy/print/download re-disabled`,
      name: info.name,
    };
  } catch (error) {
    return {
      ok: false,
      repaired: false,
      detail:
        `"${info.name}" allows copy/print/download and could not be repaired ` +
        `(${errorMessage(error)}). Fix it manually in Drive.`,
      name: info.name,
    };
  }
}

export { folderUrl } from '@/lib/format';

function isNotFound(error: unknown): boolean {
  const status = (error as { code?: number; status?: number } | null)?.code
    ?? (error as { status?: number } | null)?.status;
  return status === 404;
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
