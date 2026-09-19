/**
 * Pre-launch check: is the schema installed, are products configured, and is
 * anyone signed in as admin?
 *
 *   node --env-file=.env.local scripts/preflight.mjs
 */

import { createClient } from '@supabase/supabase-js';

const G = '\x1b[32m', R = '\x1b[31m', Y = '\x1b[33m', D = '\x1b[2m', B = '\x1b[1m', X = '\x1b[0m';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const production = process.argv.includes('--production');

if (production) {
  const required = [
    'NEXT_PUBLIC_SUPABASE_URL',
    'NEXT_PUBLIC_SUPABASE_ANON_KEY',
    'SUPABASE_SERVICE_ROLE_KEY',
    'PAYSTACK_SECRET_KEY',
    'GOOGLE_SERVICE_ACCOUNT_JSON',
    'SUPPORT_EMAIL',
    'NEXT_PUBLIC_SITE_URL',
    'CRON_SECRET',
  ];
  const errors = required
    .filter((name) => !process.env[name]?.trim())
    .map((name) => `${name} is required`);

  if (process.env.NEXT_PUBLIC_SITE_URL && !/^https:\/\//i.test(process.env.NEXT_PUBLIC_SITE_URL)) {
    errors.push('NEXT_PUBLIC_SITE_URL must use HTTPS');
  }
  if (process.env.PAYSTACK_SECRET_KEY && !process.env.PAYSTACK_SECRET_KEY.startsWith('sk_live_')) {
    errors.push('PAYSTACK_SECRET_KEY must be a live key');
  }
  if ((process.env.CRON_SECRET?.length ?? 0) < 32) {
    errors.push('CRON_SECRET must be at least 32 characters');
  }
  if (process.env.SUPPORT_EMAIL && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(process.env.SUPPORT_EMAIL)) {
    errors.push('SUPPORT_EMAIL must be a valid email address');
  }

  if (errors.length > 0) {
    console.log(`${R}Production environment is invalid:${X}`);
    for (const error of errors) console.log(`  ${R}-${X} ${error}`);
    process.exit(1);
  }
}

if (!url || !key) {
  console.log(`${R}Missing Supabase env vars. Pass --env-file=.env.local${X}`);
  process.exit(1);
}

const db = createClient(url, key, { auth: { persistSession: false } });

console.log(`\n${B}Tables${X}`);
let missing = 0;
for (const t of [
  'profiles',
  'terms_acceptances',
  'products',
  'subscriptions',
  'access_grants',
  'webhook_events',
  'checkout_attempts',
  'sync_logs',
]) {
  const { error, count } = await db.from(t).select('*', { count: 'exact', head: true });
  if (error) {
    missing += 1;
    console.log(`  ${R}MISSING${X}  ${t.padEnd(16)} ${D}${error.message}${X}`);
  } else {
    console.log(`  ${G}ok${X}       ${t.padEnd(16)} ${count} row(s)`);
  }
}

if (missing > 0) {
  console.log(`\n${R}Run supabase/schema.sql in the Supabase SQL editor, then re-run this.${X}\n`);
  process.exit(1);
}

const { data: products } = await db
  .from('products')
  .select('name, price_ngn, paystack_plan_code, drive_folder_ids, active')
  .order('sort_order');

console.log(`\n${B}Products${X} (${products?.length ?? 0})`);
let sellable = 0;
for (const p of products ?? []) {
  const ready = p.paystack_plan_code && p.drive_folder_ids?.length > 0;
  if (ready && p.active) sellable += 1;
  const tag = !p.active ? `${D}inactive${X}` : ready ? `${G}sellable${X}` : `${Y}needs setup${X}`;
  console.log(
    `  ${tag.padEnd(22)} ${p.name.padEnd(26)} ` +
    `${D}₦${p.price_ngn.toLocaleString('en-NG')} · plan=${p.paystack_plan_code ?? '—'} · ` +
    `${p.drive_folder_ids?.length ?? 0} folder(s)${X}`,
  );
}

const { data: authUsers } = await db.auth.admin.listUsers({ page: 1, perPage: 50 });
console.log(`\n${B}Accounts${X} (${authUsers?.users?.length ?? 0})`);

const { data: profiles } = await db.from('profiles').select('id, google_email, is_admin');
const byId = new Map((profiles ?? []).map((p) => [p.id, p]));

let admins = 0;
for (const u of authUsers?.users ?? []) {
  const profile = byId.get(u.id);
  if (profile?.is_admin) admins += 1;
  const providers = u.app_metadata?.providers?.join(', ') ?? 'unknown';
  console.log(
    `  ${u.email?.padEnd(34)} ${D}via ${providers}${X}` +
    `${profile?.is_admin ? `  ${G}ADMIN${X}` : ''}` +
    `${!profile ? `  ${R}no profile row!${X}` : ''}`,
  );
}

console.log(`\n${B}Summary${X}`);
console.log(`  ${sellable > 0 ? G + 'ok' + X : Y + '--' + X}  ${sellable} product(s) ready to sell`);
console.log(`  ${admins > 0 ? G + 'ok' + X : Y + '--' + X}  ${admins} admin(s)`);
if (admins === 0 && (authUsers?.users?.length ?? 0) > 0) {
  console.log(`\n  ${D}Promote yourself:${X}`);
  console.log(`  ${D}update public.profiles set is_admin = true${X}`);
  console.log(`  ${D} where id = (select id from auth.users where email = '${authUsers.users[0].email}');${X}`);
}
console.log('');
