# Hush Crash Course

Subscription web app selling access to medical school crash course resources held in
Google Drive. Students subscribe monthly to an MB-level bundle or a single specialty;
the system grants and revokes Drive viewer access automatically based on subscription
status.

**Stack:** Next.js 14 (App Router, TypeScript) · Supabase (Postgres, Auth, pg_cron) ·
Paystack · Google Drive API v3 · Resend · Vercel

---

## How access actually works

One idea runs through the whole system: **`access_grants` rows with `revoked_at is null`
are a mirror of real Drive permissions, and the desired state is always recomputed from
scratch.** Nothing incrementally patches Drive.

```text
                     ┌──────────────────────────────┐
  Paystack webhook ──▶                              │
  Admin action     ──▶   computeDesiredState(user)  │──▶ diff vs access_grants
  Google email edit──▶                              │       │
  Nightly pg_cron  ──▶                              │       ├──▶ Drive: create permission
                     └──────────────────────────────┘       └──▶ Drive: delete permission
```

Because every entry point recomputes rather than patches, a **missed webhook is a
non-event** — the next reconcile pass repairs it. This is what makes the "zero manual
intervention" goal achievable.

**Entitlement rules** ([`src/lib/access/sync.ts`](src/lib/access/sync.ts) → `isEntitled`):

| Status | Access lasts until |
| --- | --- |
| `active` | `current_period_end` + 1 day (slack for a late renewal webhook) |
| `past_due` | `past_due_since` + 3 days (the grace period) |
| `cancelled` | `current_period_end` — they paid for that period |
| `expired` | no access |

> These rules are duplicated in `expire_lapsed_subscriptions()` in
> [`supabase/schema.sql`](supabase/schema.sql). **If you change one, change the other** —
> if the SQL is more aggressive it will revoke access the app still considers valid.

The nightly job reconciles **both directions**:

1. **DB → Drive** — re-sync every user with a live subscription or grant.
2. **Drive → DB** — list each folder's real permissions and remove reader permissions
   with no matching live grant (catches a Drive write whose DB write failed, or a
   permission added by hand). **Inherited** permissions are skipped: with nested folders
   a bundle subscriber appears on every child folder without holding a grant there, and
   removing that would revoke access they paid for.
3. **Lockdown check** — walk each folder tree and confirm every *file* has
   `copyRequiresWriterPermission` set, re-applying it where it is missing. This is a
   per-file setting; Drive does not expose it on folders at all, and the field reads
   `false` on every folder regardless of how its contents are configured.

---

## Setup

### 1. Supabase

Create a project, open the **SQL editor**, and paste in the whole of
[`supabase/schema.sql`](supabase/schema.sql). That one file is the entire database —
tables, indexes, functions, triggers, row-level security and the nightly cron jobs.

It is **idempotent**: safe to re-run after editing, and existing data is preserved. There
are no migration files to apply in order and no state to track.

> If `pg_cron` or `pg_net` are not enabled for your project the file still installs
> everything else and warns. Enable them under **Database → Extensions** and re-run.

**Make yourself an admin.** Sign in to the app with Google first so your profile row
exists, then:

```sql
update public.profiles set is_admin = true
 where id = (select id from auth.users where email = 'you@gmail.com');
```

Use the same statement to promote anyone else later. They must have signed in at least
once — otherwise the subquery matches nothing and the update silently affects zero rows.

**The cron job needs two values**, but **leave them until you deploy**:

```sql
insert into private.app_config (key, value) values
  ('site_url',    'https://your-app.vercel.app'),
  ('cron_secret', '<same value as the CRON_SECRET env var>')
on conflict (key) do update set value = excluded.value, updated_at = now();
```

pg_cron runs inside Supabase and calls your app over HTTP, so it cannot reach `localhost`
— there is nothing useful to point these at during local development. Until they are set
the nightly job fires, logs a warning and does nothing.

> **Don't confuse the two cron secrets.** `CRON_SECRET` in `.env.local` is the app side and
> is all you need locally. The `cron_secret` row above is the database side, so pg_cron can
> authenticate to your deployed app. Same value, but only once both ends exist.
>
> **Why a config table rather than a database setting?** `alter database postgres set app.…`
> **fails on Supabase** with `42501: permission denied to set parameter` — the SQL editor
> connects as a role that is not the database owner, and the privilege cannot be granted.
> A table works with ordinary permissions and takes effect immediately, instead of waiting
> for pooled connections to cycle.

### 2. Google service account

**a. Create the Google Cloud project** and enable the **Google Drive API**
(APIs & Services → Library → search "Google Drive API" → Enable).

**b. Create the service account** — IAM & Admin → Service Accounts → *Create service
account*. Name it something like `drive-access-bot`.

> When it offers to **"Grant this service account access to project"**, skip it. IAM roles
> govern Google Cloud resources; your Drive folders are not one. All of this service
> account's reach comes from folders you share with it in Drive. Granting it a project
> role adds blast radius and buys nothing.

**c. Create a JSON key** — open the service account → **Keys** → *Add Key → Create new
key → JSON*. Copy the service account **email** from the same page; it looks like
`drive-access-bot@your-project-id.iam.gserviceaccount.com`.

**d. Share every content folder with that email.** The app can only reach folders that
have been shared with it.

| Where the folders live | Role to give |
| --- | --- |
| A **Shared Drive** | Content Manager |
| Your **My Drive** | Editor (Content Manager doesn't exist outside Shared Drives) |

Untick **"Notify people"** — the service account has no inbox. For My Drive folders, also
open the share dialog's **gear** and confirm **"Editors can change permissions and share"**
is on; without it the service account can read your folders but cannot share them with
students, and every grant fails.

**e. Lock the content down** — select the **files** (not the folder), right-click →
**Share** → **gear** → untick **"Viewers and commenters can see the option to download,
print, and copy"**. Without this a subscriber can copy everything into their own Drive and
keep it after cancelling, which makes revocation cosmetic.

> This is a **per-file** setting. Drive's share dialog does not offer the toggle on
> folders, and the API field reads `false` on every folder no matter how its contents are
> configured — so check the files, not the folder. `npm run verify:drive` walks the tree
> and reports any file that is still copyable, and the nightly job re-applies the setting
> to files that drift.

**f. Base64-encode the key** for `GOOGLE_SERVICE_ACCOUNT_JSON`. Environment variables hold
a single line; the key file is multi-line and its `private_key` contains newlines that
get mangled in transit. Base64 makes it one safe line, which the app decodes on startup.

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("service-account.json")) | Set-Clipboard
```

Use the real filename — Google names it something like `mb-crash-course-a1b2c3d4.json`.
Locally you may paste the raw JSON on one line instead (the loader accepts either), but
**use base64 for Vercel**, which is where mangling actually bites. Delete the downloaded
file afterwards: it is a live credential, and anyone holding it can read and reshare every
folder you've shared with the service account.

**g. Verify it worked** before moving on:

```bash
npm run verify:drive                    # reads folder IDs from your products table
npm run verify:drive -- 1AbC... 1XyZ...  # or check specific folders
```

It confirms the credentials parse, that each folder is visible, that the service account
is allowed to share it, and that download/print/copy is off — and names the exact fix for
whichever one fails.

### 3. Google sign-in (OAuth)

Sign-in is **Google OAuth only** — there is no password anywhere in the system. The
account a student signs in with *is* the account their folders are shared with, so the
Drive delivery address is verified by Google rather than typed into a form.

> This needs **two different Google credentials**, and mixing them up is the usual
> stumbling block. The **service account** (step 2) is how the *app* reaches your folders.
> The **OAuth client** below is how *students* prove who they are. Same Cloud project,
> unrelated jobs.

**a. Configure the OAuth consent screen** — Google Cloud Console → APIs & Services →
OAuth consent screen. Choose **External**, fill in the app name and support email.

Add **only** the `email`, `profile` and `openid` scopes. You do **not** need any Drive
scope here — the service account handles Drive, and requesting Drive scopes from students
would drag you into Google's sensitive-scope verification review for no benefit.

While the app is in **Testing**, only accounts you list as test users can sign in (max
100). Click **Publish app** before launch. With just the three basic scopes, publishing
does not require a verification review.

**b. Create the OAuth client** — APIs & Services → Credentials → *Create credentials →
OAuth client ID* → **Web application**. Under **Authorised redirect URIs** add exactly:

```text
https://<your-project-ref>.supabase.co/auth/v1/callback
```

Find `<your-project-ref>` in your Supabase project URL. This is Supabase's callback, not
your app's — Google redirects to Supabase, and Supabase redirects to `/auth/callback`.

**c. Paste the credentials into Supabase** — Authentication → Providers → **Google** →
enable, then paste the client ID and client secret.

**d. Set the redirect allow-list** — Authentication → URL Configuration:

- **Site URL:** `https://your-app.vercel.app`
- **Redirect URLs:** add `http://localhost:3000/**` and `https://your-app.vercel.app/**`

Sign-in fails with a redirect error if the callback URL isn't on this list.

**e. Disable email/password** — Authentication → Providers → **Email** → turn off.
Removing the UI does not close the endpoint: while the email provider is enabled, someone
can still create a password account by calling the Supabase API directly, and that account
would bypass the guarantee that every login email is a Google-verified address.

### 4. Paystack

1. Create a **Plan** per product (monthly, NGN) and copy its `PLN_...` code.
2. Paste each plan code into the product in the admin dashboard.
3. Point the webhook at `https://your-app.vercel.app/api/paystack/webhook`.

> Changing a price in the admin dashboard **does not** change the Paystack plan. Update
> the amount in Paystack too, or subscribers will be billed the old amount.

### 5. Environment

Copy `.env.example` to `.env.local` and fill it in. `CRON_SECRET` must match
`app.cron_secret` in Postgres.

```bash
npm install
npm run dev
```

### 6. Configure products

Sign in as the admin and open `/admin/products`. Each product needs a Paystack plan code
and at least one Drive folder ID before it can be sold — the overview flags any that
aren't sellable, and checkout rejects them.

Drive folder IDs are the last path segment of the folder URL:
`https://drive.google.com/drive/folders/`**`1AbCdEf...`**

### Folder layout

Nest the specialty folders inside their bundle folder and point each product at the
highest folder it covers. Drive permissions inherit downward, so one ID per product is
usually enough:

```text
MB2/                      ← MB2 Bundle       (1 folder ID)
  Pathology/              ← Pathology solo   (1 folder ID)
  Pharmacology/           ← Pharmacology solo (1 folder ID)
```

A bundle grant on `MB2/` reaches both subfolders; a solo grant lands directly on the
subfolder. No content is duplicated, and cancelling one subscription leaves the other's
permission untouched because they are separate records.

Only list several IDs for one product when it spans folders with no common parent.

> The reconcile job distinguishes **direct** permissions from **inherited** ones and only
> ever removes direct ones (`isDirectPermission` in
> [`src/lib/google/drive.ts`](src/lib/google/drive.ts)). Without that, a bundle subscriber
> — who appears on every child folder via the parent grant — would look like an orphan
> permission on each subfolder and get swept away.

### What's included

Free-form marketing copy for the landing-page pricing card. **Not** tied to the folder IDs
— list every specialty a bundle covers even though it has a single folder ID.

Folder links on the dashboard and in the welcome email are labelled with each folder's
**real Drive name**, captured into `access_grants.folder_name` when access is granted. So
labels are always accurate and there is no ordering to keep in step.

### This bundle replaces

On a bundle, tick the solo products it supersedes. This drives the checkout warning that
tells a student to cancel an overlapping plan before paying for the bundle — there is no
proration in v1, so without it they quietly pay for both.

This is declared rather than inferred: under nested folders the bundle holds the *parent*
folder ID and the solo holds a *child* ID, so comparing folder lists never detects the
overlap.

---

## Verifying it works

Check the Drive setup (see step 2g), and run reconciliation on demand — there's also a
button for it on `/admin`:

```bash
npm run verify:drive

curl -X POST https://your-app.vercel.app/api/cron/reconcile \
     -H "Authorization: Bearer $CRON_SECRET"
```

In the Supabase SQL editor:

```sql
-- Confirm the cron jobs are registered
select jobname, schedule, active from cron.job;

-- Recent Drive permission changes
select created_at, trigger, action, ok, detail
  from public.sync_logs order by created_at desc limit 20;
```

End-to-end smoke test: sign up → set a Google email you control → subscribe with a
Paystack **test** card → the folder should appear in that Google account within a minute,
and `/admin/logs` should show a `grant` row.

---

## Layout

```text
src/
  app/
    page.tsx                        landing: pricing, curriculum preview, FAQ
    login/                          Google OAuth sign-in (the only auth surface)
    auth/callback/                  OAuth code → session cookie
    signup/ logout/                 signup redirects to /login; logout ends the session
    dashboard/                      subscriptions, folder links, cancel
    admin/                          overview · products · subscribers · logs
    api/
      checkout/                     initialize a Paystack subscription
      paystack/webhook/             signature verify → idempotent event handling
      cron/reconcile/               nightly reconciliation (bearer auth)
      subscriptions/[id]/cancel/    cancel, access persists to period end
      admin/{products,access,reconcile,google-email}/
  lib/
    access/sync.ts                  ★ the sync engine — desired state, diff, reconcile
    google/drive.ts                 service-account Drive client, grant/revoke/verify
    paystack/client.ts              API calls, HMAC verification, event dedupe key
    email/send.ts                   Resend transactional email (best-effort)
    format.ts                       pure helpers safe for Client Components
supabase/schema.sql                 the entire database, in one idempotent file
```

---

## Design decisions worth knowing

**The webhook returns 200 even when processing fails.** A non-2xx makes Paystack retry
for days; a transient Drive outage would turn into a retry storm. Failures are recorded
on the `webhook_events` row and repaired by the nightly reconcile. Only a *signature*
failure returns an error.

**Idempotency key is derived, not given.** Paystack sends no event ID header, so
`paystackEventKey()` builds one from the event type plus the most specific identifier in
the payload. The unique index on `webhook_events.event_key` is the actual lock.

**`DELETE /api/admin/products/[id]` deactivates rather than deletes.** Subscriptions
reference products with `ON DELETE RESTRICT`; deleting one would orphan the billing
history of everyone who ever bought it.

**Reconciliation only ever removes `role: reader`, `type: user` permissions**, and never
the service account's own. Owners, writers and content managers belong to you.

**Sign-in is Google OAuth only, and the login identity is the Drive delivery address.**
`profiles.google_email` is populated from the OAuth claims by the `handle_new_user`
trigger, never from user input, so it cannot be a typo or someone else's address. The
sign-in button forces Google's account chooser (`prompt: 'select_account'`) rather than
reusing whatever session the browser has open — which account they pick decides where
paid resources land, so that choice should be deliberate.

The cost of this model is that a student cannot move their own access to a different
Google account; signing in with another account creates a separate user with no
subscription. `POST /api/admin/google-email` is the recovery path, surfaced on the
subscribers page.

**Admin grants (`source = 'admin'`) never expire on their own.** They're treated as
permanent desired state and survive subscription lapses and Google email changes. Only an
admin revoke removes them.

---

## Deviations from the original spec

Both deliberate, both flagged for your review:

1. **The webhook and reconcile job are Next.js route handlers, not a Supabase Edge
   Function.** `pg_cron` still drives the schedule, calling the route through `pg_net`.
   This keeps one implementation of the Drive logic instead of duplicating Google JWT
   signing in Deno. Moving it later means porting `lib/google/drive.ts` and
   `lib/access/sync.ts`.

2. **Added a `sync_logs` table.** The spec's admin dashboard requires "view sync logs" but
   the schema had nowhere to put them — `access_grants` only records permission state that
   succeeded, not failures, reconcile summaries or lockdown drift.

---

## Not built (v1 scope)

In-app content hosting or preview, mobile app, referral codes, multiple admins,
proration, non-NGN currencies, analytics beyond subscriber counts and MRR.

Upgrade solo → bundle warns the user to cancel the overlapping plan; it does not prorate
or auto-cancel.
