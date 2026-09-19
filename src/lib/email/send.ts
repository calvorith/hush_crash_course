import { Resend } from 'resend';
import { env } from '@/lib/env';
import { folderUrl } from '@/lib/google/drive';

/**
 * Transactional email.
 *
 * Email is best-effort: a failure here must never roll back a Drive grant or
 * a webhook acknowledgement, so every function swallows errors and reports
 * success as a boolean.
 */

let cached: Resend | null = null;

function resend(): Resend | null {
  if (!env.resendApiKey) return null;
  if (!cached) cached = new Resend(env.resendApiKey);
  return cached;
}

async function send(to: string, subject: string, html: string): Promise<boolean> {
  const client = resend();
  if (!client) {
    console.warn(`[email] RESEND_API_KEY not set; skipped "${subject}" to ${to}`);
    return false;
  }

  try {
    const { error } = await client.emails.send({ from: env.emailFrom, to, subject, html });
    if (error) {
      console.error(`[email] failed to send "${subject}" to ${to}:`, error);
      return false;
    }
    return true;
  } catch (error) {
    console.error(`[email] threw while sending "${subject}" to ${to}:`, error);
    return false;
  }
}

// -----------------------------------------------------------------------------
// Templates
// -----------------------------------------------------------------------------
function layout(heading: string, body: string): string {
  return `
  <div style="font-family:ui-sans-serif,system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;max-width:560px;margin:0 auto;padding:32px 24px;color:#0f1720;line-height:1.6">
    <h1 style="font-size:20px;margin:0 0 20px">${heading}</h1>
    ${body}
    <hr style="border:none;border-top:1px solid #e3e8ee;margin:32px 0 16px" />
    <p style="font-size:12px;color:#5b6b7c;margin:0">
      Hush Crash Course · <a href="${env.siteUrl}/dashboard" style="color:#0b6b5b">Your dashboard</a>
    </p>
  </div>`;
}

function folderList(folders: { id: string; name: string }[]): string {
  if (folders.length === 0) return '';
  const items = folders
    .map(
      (f) =>
        `<li style="margin-bottom:6px"><a href="${folderUrl(f.id)}" style="color:#0b6b5b">${escapeHtml(f.name)}</a></li>`,
    )
    .join('');
  return `<ul style="padding-left:20px;margin:16px 0">${items}</ul>`;
}

export async function sendAccessGrantedEmail(params: {
  to: string;
  fullName: string | null;
  productName: string;
  googleEmail: string;
  folders: { id: string; name: string }[];
}): Promise<boolean> {
  const greeting = params.fullName ? `Hi ${escapeHtml(params.fullName.split(' ')[0])},` : 'Hi,';

  return send(
    params.to,
    `Your ${params.productName} access is live`,
    layout(
      `You're in — ${escapeHtml(params.productName)}`,
      `<p>${greeting}</p>
       <p>Your subscription is active and <strong>${escapeHtml(params.googleEmail)}</strong> now has
       view access to your course folders:</p>
       ${folderList(params.folders)}
       <p style="font-size:14px;color:#5b6b7c">Sign in to Google with
       <strong>${escapeHtml(params.googleEmail)}</strong> — the links won't open from a different
       account. Contact support if access needs to move to another Google account.</p>`,
    ),
  );
}

export async function sendPaymentFailedEmail(params: {
  to: string;
  fullName: string | null;
  productName: string;
  graceDays: number;
}): Promise<boolean> {
  const greeting = params.fullName ? `Hi ${escapeHtml(params.fullName.split(' ')[0])},` : 'Hi,';

  return send(
    params.to,
    `Payment failed for ${params.productName}`,
    layout(
      'We couldn’t process your renewal',
      `<p>${greeting}</p>
       <p>The renewal payment for <strong>${escapeHtml(params.productName)}</strong> didn't go through.</p>
       <p>Your access stays on for <strong>${params.graceDays} more days</strong>. Update your card or
       retry the payment before then to avoid losing it.</p>
       <p><a href="${env.siteUrl}/dashboard"
             style="display:inline-block;background:#0b6b5b;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">
          Go to dashboard</a></p>`,
    ),
  );
}

export async function sendAccessRevokedEmail(params: {
  to: string;
  fullName: string | null;
  productName: string;
}): Promise<boolean> {
  const greeting = params.fullName ? `Hi ${escapeHtml(params.fullName.split(' ')[0])},` : 'Hi,';

  return send(
    params.to,
    `Your ${params.productName} access has ended`,
    layout(
      'Access ended',
      `<p>${greeting}</p>
       <p>Your subscription to <strong>${escapeHtml(params.productName)}</strong> has ended and Drive
       access has been removed.</p>
       <p>Everything is still here whenever you want to come back — resubscribing restores access
       within a minute.</p>
       <p><a href="${env.siteUrl}/dashboard"
             style="display:inline-block;background:#0b6b5b;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">
          Resubscribe</a></p>`,
    ),
  );
}

export async function sendGoogleEmailChangedEmail(params: {
  to: string;
  oldEmail: string | null;
  newEmail: string;
}): Promise<boolean> {
  return send(
    params.to,
    'Your Drive access email was updated',
    layout(
      'Drive access moved to a new Google account',
      `<p>Access was moved${params.oldEmail ? ` from <strong>${escapeHtml(params.oldEmail)}</strong>` : ''}
       to <strong>${escapeHtml(params.newEmail)}</strong>.</p>
       <p>Sign in to Google with the new address to open your folders. If this wasn't you, change your
       password and contact support immediately.</p>`,
    ),
  );
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
