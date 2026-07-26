/**
 * Shapes shared between the sync engine and the UI.
 *
 * Kept separate from `lib/access/sync` so Client Components can type an API
 * response without importing googleapis and the Supabase service-role client.
 */

export interface ReconcileReport {
  runId: string;
  usersChecked: number;
  granted: number;
  revoked: number;
  orphanPermissionsRemoved: number;
  foldersVerified: number;
  /** Files whose download/print/copy restriction was re-applied this run. */
  filesLocked: number;
  lockdownIssues: string[];
  errors: string[];
  durationMs: number;
}

export interface UserSyncResult {
  userId: string;
  granted: string[];
  revoked: string[];
  errors: string[];
  skipped: string | null;
}
