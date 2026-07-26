/**
 * Verify the Google service account is set up correctly.
 *
 * Checks that the credentials parse, that the service account can see each
 * folder, that it is allowed to share them, and that copy/print/download is
 * disabled.
 *
 *   node --env-file=.env.local scripts/verify-drive.mjs
 *   node --env-file=.env.local scripts/verify-drive.mjs 1AbC... 1XyZ...
 *
 * With no arguments it reads the folder IDs from your products table.
 */

import { google } from 'googleapis';
import { JWT } from 'google-auth-library';
import { createClient } from '@supabase/supabase-js';

const GREEN = '\x1b[32m';
const RED = '\x1b[31m';
const YELLOW = '\x1b[33m';
const DIM = '\x1b[2m';
const RESET = '\x1b[0m';

const ok = (msg) => console.log(`${GREEN}  OK  ${RESET} ${msg}`);
const bad = (msg) => console.log(`${RED} FAIL ${RESET} ${msg}`);
const warn = (msg) => console.log(`${YELLOW} WARN ${RESET} ${msg}`);
const dim = (msg) => console.log(`${DIM}       ${msg}${RESET}`);

let failures = 0;
let warnings = 0;

// ---------------------------------------------------------------------------
// 1. Credentials
// ---------------------------------------------------------------------------
console.log('\nGoogle service account\n');

const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
if (!raw) {
  bad('GOOGLE_SERVICE_ACCOUNT_JSON is not set.');
  dim('Did you pass --env-file=.env.local ?');
  process.exit(1);
}

let credentials;
try {
  const decoded = raw.trim().startsWith('{')
    ? raw
    : Buffer.from(raw, 'base64').toString('utf8');
  credentials = JSON.parse(decoded);
} catch {
  bad('GOOGLE_SERVICE_ACCOUNT_JSON could not be decoded as JSON.');
  dim('Re-encode the key file. See the README, step 4.');
  process.exit(1);
}

if (!credentials.client_email || !credentials.private_key) {
  bad('The key is missing client_email or private_key.');
  process.exit(1);
}

ok(`Credentials parsed for ${credentials.client_email}`);

const drive = google.drive({
  version: 'v3',
  auth: new JWT({
    email: credentials.client_email,
    key: credentials.private_key.replace(/\\n/g, '\n'),
    scopes: ['https://www.googleapis.com/auth/drive'],
  }),
});

// ---------------------------------------------------------------------------
// 2. Which folders to check
// ---------------------------------------------------------------------------
let folderIds = process.argv.slice(2);
let source = 'command line';

if (folderIds.length === 0) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    warn('No folder IDs given and Supabase env vars are not set.');
    dim('Pass folder IDs directly: node --env-file=.env.local scripts/verify-drive.mjs <id> <id>');
    process.exit(failures > 0 ? 1 : 0);
  }

  const supabase = createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data, error } = await supabase.from('products').select('name, drive_folder_ids');

  if (error) {
    bad(`Could not read products from Supabase: ${error.message}`);
    process.exit(1);
  }

  folderIds = [...new Set((data ?? []).flatMap((p) => p.drive_folder_ids ?? []))];
  source = 'products table';
}

if (folderIds.length === 0) {
  console.log('');
  warn('No folder IDs configured yet — nothing to check.');
  dim('Add them per product in /admin/products, then run this again.');
  process.exit(0);
}

// ---------------------------------------------------------------------------
// 3. Per-folder checks
// ---------------------------------------------------------------------------
console.log(`\nFolders (${folderIds.length}, from ${source})\n`);

for (const folderId of folderIds) {
  let file;
  try {
    const res = await drive.files.get({
      fileId: folderId,
      supportsAllDrives: true,
      fields: 'id, name, mimeType, capabilities(canShare)',
    });
    file = res.data;
  } catch (error) {
    failures += 1;
    const status = error?.code ?? error?.status;
    bad(folderId);
    if (status === 404) {
      dim('Not visible to the service account. Share the folder with');
      dim(`${credentials.client_email} as Content Manager (Shared Drive) or Editor (My Drive).`);
    } else {
      dim(error?.message ?? String(error));
    }
    continue;
  }

  const label = `${file.name}  ${DIM}${folderId}${RESET}`;

  if (file.mimeType !== 'application/vnd.google-apps.folder') {
    failures += 1;
    bad(label);
    dim(`This is a file, not a folder (${file.mimeType}).`);
    continue;
  }

  if (!file.capabilities?.canShare) {
    failures += 1;
    bad(label);
    dim('Visible, but the service account cannot share it — every grant would fail.');
    dim('In the share dialog: gear icon -> tick "Editors can change permissions and share".');
    continue;
  }

  // copyRequiresWriterPermission is a PER-FILE setting. Drive's share dialog
  // does not offer the download/print/copy toggle on folders at all, and the
  // field reads false on every folder regardless of how its contents are set.
  // So check the files inside, not the folder.
  const { checked, unlocked, error } = await scanFolderFiles(folderId);

  if (error) {
    failures += 1;
    bad(label);
    dim(`Could not list contents: ${error}`);
    continue;
  }

  if (checked === 0) {
    warnings += 1;
    warn(label);
    dim('Shareable, but empty — no files to serve subscribers yet.');
    continue;
  }

  if (unlocked.length > 0) {
    warnings += 1;
    warn(`${label}  ${DIM}(${checked} files)${RESET}`);
    dim(`${unlocked.length} file(s) still allow download/print/copy:`);
    for (const n of unlocked.slice(0, 5)) dim(`  - ${n}`);
    if (unlocked.length > 5) dim(`  …and ${unlocked.length - 5} more`);
    dim('Select the files in Drive -> right-click -> Share -> gear -> untick');
    dim('"Viewers and commenters can see the option to download, print, and copy".');
    continue;
  }

  ok(`${label}  ${DIM}(${checked} files, all locked)${RESET}`);
}

/**
 * Walk a folder tree and report which files still allow download/print/copy.
 * Read-only — this script never modifies Drive.
 */
async function scanFolderFiles(rootId) {
  const unlocked = [];
  const seen = new Set();
  let checked = 0;
  const queue = [rootId];

  try {
    while (queue.length > 0 && checked < 2000) {
      const parent = queue.shift();
      let pageToken;

      do {
        const res = await drive.files.list({
          q: `'${parent}' in parents and trashed = false`,
          supportsAllDrives: true,
          includeItemsFromAllDrives: true,
          pageSize: 200,
          pageToken,
          fields: 'nextPageToken, files(id, name, mimeType, copyRequiresWriterPermission)',
        });

        for (const f of res.data.files ?? []) {
          if (!f.id || seen.has(f.id)) continue;
          seen.add(f.id);

          if (f.mimeType === 'application/vnd.google-apps.folder') {
            queue.push(f.id);
            continue;
          }

          checked += 1;
          if (!f.copyRequiresWriterPermission) unlocked.push(f.name ?? f.id);
        }

        pageToken = res.data.nextPageToken ?? undefined;
      } while (pageToken);
    }
  } catch (error) {
    return { checked, unlocked, error: error?.message ?? String(error) };
  }

  return { checked, unlocked, error: null };
}

// ---------------------------------------------------------------------------
console.log('');
if (failures > 0) {
  bad(`${failures} folder(s) need attention before access can be granted.\n`);
  process.exit(1);
}
if (warnings > 0) {
  warn(
    `Sharing works, but ${warnings} folder(s) need attention above — ` +
      'files that allow download/print/copy can be kept after cancelling.\n',
  );
  process.exit(0);
}
ok('Drive setup looks good.\n');
