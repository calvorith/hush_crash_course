# Hush Crash Course

Hush Crash Course is a subscription platform for medical-school crash-course
resources stored in Google Drive. Students subscribe to an MB-level bundle or an
individual specialty, and the application automatically grants and revokes Google
Drive viewer access as their subscription changes.
glory!

## Contents

- [Features](#features)
- [Technology](#technology)
- [How access control works](#how-access-control-works)
- [Local development](#local-development)
- [Service configuration](#service-configuration)
- [Product and folder configuration](#product-and-folder-configuration)
- [Verification and operations](#verification-and-operations)
- [Deployment workflow](#deployment-workflow)
- [Project structure](#project-structure)
- [Important design decisions](#important-design-decisions)
- [Current scope](#current-scope)

## Features

- Google OAuth authentication with no password-based sign-in.
- Monthly subscriptions through Paystack in Nigerian naira.
- Bundle and single-specialty products.
- Automatic Google Drive permission grants and revocations.
- Durable Paystack webhook processing with automatic exponential-backoff retries.
- Duplicate-checkout protection so repeated clicks reuse one payment session.
- Live payment-confirmation and Drive-access progress without manual refreshes.
- Printable in-app payment receipts, including historical receipts recoverable from webhooks.
- Paystack-hosted payment-method updates for past-due subscriptions.
- Public support page with a configurable contact address.
- Three-day grace period after a failed renewal.
- Access through the end of a paid period after cancellation.
- Nightly reconciliation of subscription records and real Drive permissions.
- Automatic enforcement of Drive download, print, and copy restrictions.
- Versioned, append-only records of terms acceptance.
- Admin tools for products, subscribers, manual access, Google email corrections,
  paginated subscriber search, first-party funnel analytics, reconciliation, and sync logs.
- Optional transactional email through Resend when configured.

## Technology

| Area | Technology |
| --- | --- |
| Application | Next.js 16 App Router, React 19, TypeScript |
| Styling | Tailwind CSS |
| Database and authentication | Supabase Postgres and Supabase Auth |
| Scheduled jobs | Supabase `pg_cron` and `pg_net` |
| Payments | Paystack |
| Content access | Google Drive API v3 |
| Email | Resend (optional) |
| Hosting | Vercel |

## How access control works

The central invariant is:

> Every live `access_grants` row—one where `revoked_at is null`—must mirror a real
> Google Drive permission.

The application does not incrementally guess which permission should change. Every
entry point recomputes the user's desired access from subscriptions and permanent admin
grants, compares it with `access_grants`, and makes Drive match.

```text
Paystack webhook ──┐
Admin action ──────┼──> compute desired state ──> compare with live grants
Google email edit ─┤                                  │
Nightly job ───────┘                                  ├──> grant Drive access
                                                      └──> revoke Drive access
```

This makes reconciliation safe and repeatable. If a webhook is missed or a Drive call
partially fails, the next reconciliation pass repairs the mismatch.

### Entitlement rules

The application applies these rules in
[`src/lib/access/sync.ts`](src/lib/access/sync.ts):

| Subscription status | Access remains active until |
| --- | --- |
| `active` | `current_period_end` plus one day of webhook-delay tolerance |
| `past_due` | `past_due_since` plus the three-day grace period |
| `cancelled` | `current_period_end` |
| `expired` | Access ends immediately |

The same rules exist in `expire_lapsed_subscriptions()` inside
[`supabase/schema.sql`](supabase/schema.sql). Update both implementations whenever an
entitlement rule changes. If they diverge, the database job can revoke access while the
application still considers it valid.

### Nightly reconciliation

The nightly job performs three checks:

1. **Database to Drive:** re-sync every user who has a live subscription or grant.
2. **Drive to database:** remove direct reader permissions that have no matching live
   grant. Inherited permissions are ignored because bundle access is inherited by child
   folders.
3. **Content lockdown:** walk each folder tree and enable
   `copyRequiresWriterPermission` on every file where it has drifted.

Reconciliation only removes direct permissions with `type: user` and `role: reader`.
It does not remove owners, writers, content managers, inherited permissions, or the
service account's own access.

## Local development

### Prerequisites

- Node.js 22 or later, with npm
- A Supabase project
- A Paystack account
- A Google Cloud project with the Drive API enabled
- A Google service account
- A support email address

### Install and run

```bash
git clone <repository-url>
cd hush_crash_course
npm install
cp .env.example .env.local
npm run dev
```

Fill in `.env.local` before exercising authentication, checkout, email, or Drive
integration. The application is available at `http://localhost:3000` by default.

### Environment variables

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Browser-safe Supabase anonymous key |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only administrative Supabase key |
| `PAYSTACK_SECRET_KEY` | Server-side Paystack API and webhook secret |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | Base64-encoded service-account JSON key |
| `RESEND_API_KEY` | Optional Resend API key |
| `EMAIL_FROM` | Optional verified sender used for transactional email |
| `SUPPORT_EMAIL` | Public support address displayed on `/support` |
| `NEXT_PUBLIC_SITE_URL` | Public application URL used in links |
| `CRON_SECRET` | Shared secret protecting both cron worker endpoints |

Never commit `.env.local` or the downloaded Google service-account key.

### Available scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the development server |
| `npm run build` | Create a production build |
| `npm run start` | Start the production server |
| `npm run lint` | Run ESLint with warnings treated as failures |
| `npm run typecheck` | Run TypeScript without emitting files |
| `npm test` | Run the Vitest unit suite once |
| `npm run test:watch` | Run tests in watch mode |
| `npm run preflight` | Check the connected Supabase project and product setup |
| `npm run preflight:production` | Also enforce production secrets, HTTPS, and live Paystack keys |
| `npm run verify:drive` | Verify Drive credentials, permissions, and lockdown |

## Service configuration

Configure the services in this order because later steps depend on the earlier ones.

### 1. Supabase database

Create a Supabase project and apply the versioned SQL files in
[`supabase/migrations`](supabase/migrations). The current migration is an idempotent
baseline, so it can also upgrade an existing project without deleting application data.

[`supabase/schema.sql`](supabase/schema.sql) is the readable current-state snapshot for
tables, indexes, functions, triggers, row-level security, and cron jobs. New database
changes must be added as migrations and reflected in the snapshot; do not make
unrecorded production-only edits in the SQL editor.

If `pg_cron` or `pg_net` cannot be enabled automatically, enable them under
**Database > Extensions** and reapply the migration.

#### Create the first admin

Sign in to the application with Google so the profile exists, then run:

```sql
update public.profiles
set is_admin = true
where id = (
  select id
  from auth.users
  where email = 'you@gmail.com'
);
```

The user must sign in at least once before this query can update their profile.

#### Configure the deployed cron job

Wait until the application has a public deployment URL, then run:

```sql
insert into private.app_config (key, value)
values
  ('site_url', 'https://your-app.vercel.app'),
  ('cron_secret', '<same value as CRON_SECRET>')
on conflict (key)
do update set
  value = excluded.value,
  updated_at = now();
```

`pg_cron` runs inside Supabase and cannot call `localhost`. Until these values are set,
the scheduled job records a warning and exits without reconciling.

The `cron_secret` value in `private.app_config` and the application's `CRON_SECRET`
environment variable must be identical. The private table is used because Supabase's
SQL editor role cannot set arbitrary database parameters.

### 2. Google Drive service account

The service account lets the application manage course-folder permissions. It is
separate from the OAuth client used for student sign-in.

1. Create or select a Google Cloud project.
2. Enable **Google Drive API** under **APIs & Services > Library**.
3. Open **IAM & Admin > Service Accounts** and create a service account such as
   `drive-access-bot`.
4. Skip the optional Google Cloud project-role assignment. Folder sharing, not a Cloud
   IAM role, gives this account its Drive access.
5. Open the service account, select **Keys > Add Key > Create new key > JSON**, and
   download the key.
6. Copy the service account's email address.

Share every course folder with the service-account email:

| Folder location | Required role |
| --- | --- |
| Shared Drive | Content Manager |
| My Drive | Editor |

Disable **Notify people** because a service account has no inbox. For My Drive folders,
also ensure **Editors can change permissions and share** is enabled; otherwise the
service account can read files but cannot grant access to students.

#### Lock down course files

For every course file—not merely its folder—open **Share > Settings** and disable
**Viewers and commenters can see the option to download, print, and copy**.

This is a per-file setting. Google Drive does not expose it on folders, and the folder's
API field remains `false` regardless of its children's configuration. The verification
script and nightly reconciliation inspect the files individually.

#### Encode the service-account key

Store the complete JSON key as a one-line Base64 value in
`GOOGLE_SERVICE_ACCOUNT_JSON`.

macOS:

```bash
base64 -i service-account.json | tr -d '\n'
```

Linux:

```bash
base64 -w0 service-account.json
```

PowerShell:

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("service-account.json"))
```

The loader accepts single-line raw JSON during local development, but Base64 is safer
for hosted environment variables because it preserves newlines in `private_key`.
Delete the downloaded JSON file after storing it securely.

### 3. Google OAuth

Students sign in with the Google account that will receive their Drive access. The
application requests only `openid`, `email`, and `profile`; it does not request a student
Drive scope.

1. Open **Google Cloud Console > APIs & Services > OAuth consent screen**.
2. Choose **External**, provide the application and support information, and add only
   `openid`, `email`, and `profile`.
3. Add test users while the OAuth application is in testing, or publish it before launch.
4. Create a **Web application** OAuth client.
5. Add this authorised redirect URI:

   ```text
   https://<your-project-ref>.supabase.co/auth/v1/callback
   ```

6. In Supabase, open **Authentication > Providers > Google**, enable the provider, and
   enter the client ID and secret.
7. Under **Authentication > URL Configuration**, set the production Site URL and allow:

   ```text
   http://localhost:3000/**
   https://your-app.vercel.app/**
   ```

8. Disable the Supabase email/password provider. Removing its UI alone does not prevent
   accounts from being created through the API.

The Google OAuth client authenticates students. The Google service account manages
course folders. They are different credentials even when they belong to the same Cloud
project.

### 4. Paystack

1. Create one monthly NGN plan for each product.
2. Copy each `PLN_...` plan code into its product through `/admin/products`.
3. Configure the webhook URL:

   ```text
   https://your-app.vercel.app/api/paystack/webhook
   ```

Changing `price_ngn` in the admin dashboard does not update Paystack. Update the
corresponding Paystack plan as well, or customers will continue to be charged its old
amount.

### 5. Resend (optional)

1. Verify the sending domain in Resend.
2. Create an API key and save it as `RESEND_API_KEY`.
3. Set `EMAIL_FROM` to a sender on the verified domain, for example:

   ```text
   Hush Crash Course <noreply@example.com>
   ```

Leave both variables blank until email is ready. Email delivery is best-effort: a mail
failure does not roll back a valid subscription or Drive permission change.

### 6. Vercel

1. Import the repository into Vercel.
2. Add every variable from `.env.example` to the Vercel project.
3. Set `NEXT_PUBLIC_SITE_URL` to the production URL.
4. Deploy the application.
5. Add the deployed URL and `CRON_SECRET` to `private.app_config` in Supabase.
6. Confirm the production URLs are allowed by Supabase Auth and Google OAuth.
7. Point the Paystack webhook to the deployed application.

## Product and folder configuration

Sign in as an administrator and open `/admin/products`. A sellable product requires:

- a name, slug, type, description, price, and display order;
- an active Paystack plan code; and
- at least one Google Drive folder ID.

A folder ID is the final segment of its Drive URL:

```text
https://drive.google.com/drive/folders/1AbCdEf...
                                       └── folder ID
```

### Recommended folder layout

Place specialties inside the bundle folder and assign each product the highest folder
that it covers:

```text
MB2/                         <- MB2 bundle product
  Pathology/                 <- Pathology solo product
  Pharmacology/              <- Pharmacology solo product
```

Because Drive permissions inherit downward, a bundle normally needs only the parent
folder ID. A solo product uses its specialty folder ID. Use multiple IDs only when a
product spans folders without a common parent.

The reconciliation process distinguishes direct permissions from inherited ones using
`isDirectPermission()` in
[`src/lib/google/drive.ts`](src/lib/google/drive.ts). This prevents it from treating a
bundle subscriber's inherited access on specialty folders as an orphan permission.

### Product contents

The **What's included** field is marketing copy shown on the landing page. It is not
positionally associated with `drive_folder_ids`. List the full curriculum even if a
bundle uses only one parent-folder ID.

Dashboard and email links use the real Drive folder name captured in
`access_grants.folder_name` when access is granted.

### Bundle overlap

For each bundle, select the solo products that it replaces. This information drives the
checkout warning shown to students with overlapping subscriptions.

Coverage is declared explicitly because a bundle's parent-folder ID and a solo product's
child-folder ID are different. Comparing folder IDs cannot reliably detect that overlap.
The current version warns the student but does not prorate or automatically cancel the
older plan.

## Verification and operations

### Run local checks

```bash
npm run lint
npm run typecheck
npm test
npm run build
npm run verify:drive
```

GitHub Actions runs lint, type checking, unit tests, and a production build for every
pull request and every push to `main`.

To verify specific Drive folders instead of reading IDs from the products table:

```bash
npm run verify:drive -- 1AbC... 1XyZ...
```

The Drive verifier checks that:

- the service-account credentials can be parsed;
- each folder is visible;
- the service account can manage sharing; and
- every file has download, print, and copy restrictions enabled.

### Trigger reconciliation manually

Use the button on `/admin`, or call the protected endpoint:

```bash
curl -X POST https://your-app.vercel.app/api/cron/reconcile \
  -H "Authorization: Bearer $CRON_SECRET"
```

Failed Paystack events do not need a manual retry. The webhook starts processing after
its response, while the `process-paystack-webhooks` cron job claims due failures every
minute. Retry delays are 30 seconds, 1 minute, 2 minutes, and so on, capped at one hour;
stale worker claims become eligible again after ten minutes.

### Inspect scheduled jobs and logs

Run these queries in the Supabase SQL editor:

```sql
select jobname, schedule, active
from cron.job;

select created_at, trigger, action, ok, detail
from public.sync_logs
order by created_at desc
limit 20;

select event_type, attempt_count, next_attempt_at, error
from public.webhook_events
where processed_at is null
order by received_at;
```

### End-to-end smoke test

1. Sign in using a Google account you control.
2. Accept the current terms.
3. Subscribe using a Paystack test card.
4. Confirm the correct folder appears in that Google account.
5. Confirm `/admin/logs` contains a successful `grant` event.
6. Cancel the subscription and verify access remains until `current_period_end`.

## Deployment workflow

Use separate Supabase, Paystack, and Vercel configuration for staging. Never
point a preview deployment at the production service-role key or production Paystack
secret.

1. Open a pull request; CI must pass lint, type checking, tests, and the production build.
2. Apply pending migrations to staging.
3. Run `npm run preflight` and the end-to-end smoke test against staging.
4. Apply the same reviewed migrations to production.
5. Deploy the application and run `npm run preflight:production` with the production
   environment loaded.
6. Confirm both cron jobs are active and inspect pending webhook events and sync logs.

The database migration and application deploy should be treated as one release. The
current migration is backward-compatible, but `private.app_config` should only receive
the live URL and cron secret once the new cron route is deployed.

### Roll back the production-foundation database changes

The pre-migration affected schema state is captured as an executable rollback in
[`supabase/backups/20260919_pre_production_foundation_rollback.sql`](supabase/backups/20260919_pre_production_foundation_rollback.sql).
Run the complete file in the Supabase SQL editor if this release must be reverted. It
preserves all tables and rows that existed before the release, but drops the new
`checkout_attempts` table and therefore any checkout attempts created after deployment.

To roll back only the live checkout-progress feature while keeping the production
foundation, run
[`supabase/backups/20260919_live_checkout_progress_rollback.sql`](supabase/backups/20260919_live_checkout_progress_rollback.sql)
and deploy the preceding application version at the same time.

To revert the receipts, funnel analytics, and scalable subscriber-search schema, run
[`supabase/backups/20260919_product_insights_and_receipts_rollback.sql`](supabase/backups/20260919_product_insights_and_receipts_rollback.sql)
and deploy the preceding application version at the same time. This removes collected
receipt and analytics rows; the mirrored login emails can be recreated from Supabase Auth.

## Project structure

```text
src/
  app/
    page.tsx                         Landing page, pricing, curriculum, and FAQ
    login/                           Google OAuth sign-in
    auth/callback/                   OAuth code exchange and session creation
    terms/                           Terms display and acceptance gate
    support/                         Public support contact page
    dashboard/                       Subscriptions, Drive links, and cancellation
    receipts/                        Paginated and printable payment receipts
    admin/                           Overview, products, subscribers, analytics, and logs
    api/
      analytics/events/              Privacy-minimal browser funnel events
      checkout/                      Initialize Paystack checkout
      paystack/webhook/              Verify and durably enqueue Paystack events
      cron/process-webhooks/         Automatic retry worker for queued events
      cron/reconcile/                Protected reconciliation endpoint
      subscriptions/[id]/cancel/     Cancel at the end of the paid period
      subscriptions/[id]/payment-method/  Generate Paystack card-update links
      admin/                          Product, access, email, and sync operations
  components/                        Shared UI and terms content
  lib/
    access/sync.ts                   Entitlement and reconciliation engine
    auth/                             Session and API guards
    email/send.ts                    Resend transactional messages
    google/drive.ts                  Drive permission and lockdown operations
    paystack/client.ts               Paystack API, signatures, and event keys
    paystack/process-webhook.ts      Claimed-event processing and retry scheduling
    supabase/                        Browser, server, and admin clients
    analytics.ts                     First-party funnel event writer
    validation/                      Input schemas
  proxy.ts                          Session refresh and route protection
scripts/
  preflight.mjs                     Environment and deployment checks
  verify-drive.mjs                  Drive setup verifier
supabase/
  migrations/                       Versioned database changes
  schema.sql                        Current idempotent database snapshot
```

## Important design decisions

### Webhook receipt and processing are separate

A valid Paystack payload is acknowledged only after it has been inserted into
`webhook_events`. If that durable insert fails, the endpoint returns `503` so Paystack
can redeliver it. Business processing runs after the response and through an authenticated
minute-by-minute worker. Transient failures receive exponential backoff automatically;
stale claims are recovered, and concurrent workers use `FOR UPDATE SKIP LOCKED` so one
event is not processed twice at the same time.

### Webhook idempotency uses a derived key

Paystack does not provide a dedicated event-ID header. `paystackEventKey()` combines the
event type, the most specific payload identifier, and a body fingerprint. Exact
redeliveries collide, while a later state of a mutable event such as `invoice.update`
still runs. The unique `webhook_events.event_key` index deduplicates deliveries, and
atomic database claims provide the processing lock.

### Checkout creation is idempotent

`checkout_attempts` reserves one pending checkout per user and product before Paystack
is called. Repeated requests reuse the existing authorization URL, and successful
webhooks validate the paid amount and plan against that server-side reservation before
activating access.

### Product deletion means deactivation

`DELETE /api/admin/products/[id]` marks a product inactive instead of deleting it.
Historical subscriptions reference products with `ON DELETE RESTRICT`, so physical
deletion would damage billing history.

### The login identity is the delivery identity

`profiles.google_email` comes from Google OAuth claims and is the address that receives
Drive permissions. Students cannot type an arbitrary delivery address. The sign-in flow
forces Google's account chooser so this choice is explicit.

Signing in with another Google account creates another user without the original
subscription. Administrators can correct a delivery account through the subscribers
page, backed by `POST /api/admin/google-email`.

### Admin grants are permanent

Live grants with `source = 'admin'` remain part of the desired state regardless of
subscription status and survive Google email changes. Only an explicit admin revoke
removes them.

### Next.js owns webhook and reconciliation logic

The Paystack webhook and reconciliation endpoints are Next.js route handlers rather than
Supabase Edge Functions. `pg_cron` invokes the retry worker every minute and the access
reconciler nightly through `pg_net`. This keeps all Drive logic in one Node.js
implementation.

### Sync logs are separate from grants

`access_grants` records successful permission state. `sync_logs` also records failures,
no-ops, reconciliation summaries, and lockdown drift, which makes it suitable for the
admin operations view.

### Analytics is first-party and intentionally small

The app records only five product stages: pricing viewed, sign-in started, checkout
started, payment completed, and Drive access granted. Anonymous visitors receive a
random first-party identifier; no IP address, user agent, advertising identifier, or
third-party analytics script is stored. `/admin/analytics` shows unique stage reach for
7, 30, or 90 days.

### Receipts come from signed payment events

Successful Paystack `charge.success` and `invoice.update` events create one immutable
receipt per transaction reference. Students can open, print, or save receipts from the
dashboard. The receipt is proof of payment, not a tax invoice.

## Current scope

The current version intentionally does not include:

- in-app course hosting or previews;
- a mobile application;
- referral codes;
- multiple currencies;
- subscription proration or automatic upgrade cancellation; or
- cohort attribution across the anonymous-to-signed-in identity boundary.

Upgrading from a solo product to a bundle warns the student to cancel the overlapping
plan. It does not automatically cancel or prorate that subscription.
