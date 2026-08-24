/**
 * Terms of use, and the record of who accepted which version.
 *
 * The version string is the point of this file. Acceptance is stored against a
 * version, so bumping it re-prompts every existing user rather than silently
 * treating an old agreement as consent to new wording. Never edit the text of a
 * published version in place — add a new one, or the record stops meaning
 * anything.
 *
 * THE WORDING BELOW IS A STARTING POINT, NOT LEGAL ADVICE. Have a lawyer review
 * it before you rely on it. Enforceability depends on your jurisdiction, and
 * clauses about remedies in particular are easy to get wrong.
 */

export const CURRENT_TERMS_VERSION = '2026-08-24';

export interface TermsSection {
  heading: string;
  body: string[];
}

export const TERMS: TermsSection[] = [
  {
    heading: 'What you are paying for',
    body: [
      'Your subscription buys you personal, non-transferable view access to the course folders included in the product you subscribed to, for as long as that subscription is active.',
      'You are licensed to read the material. You are not buying the material itself, and no ownership transfers to you.',
    ],
  },
  {
    heading: 'Ownership',
    body: [
      'The original answers, explanations, organisation, annotations and other materials in this Crash Course are the creator’s original work and remain the creator’s property.',
      'Questions and responses reproduced from third-party or institutional question banks remain subject to their respective rights and ownership.',
    ],
  },
  {
    heading: 'What you may not do',
    body: [
      'Do not share, forward, resell, sublicense or republish the material, in whole or in part.',
      'Do not copy, download, screenshot, screen-record, print, mirror or re-upload the material to any other service, group or storage.',
      'Do not share your account, your Google account access, or any folder link with anyone else.',
      'Do not remove or obscure any attribution, watermark or copyright notice.',
    ],
  },
  {
    heading: 'One account, one person',
    body: [
      'Your access is tied to the Google account you sign in with. It is for you alone.',
      'Access patterns consistent with account sharing — for example use from many locations or devices at once — may result in suspension while we look into it.',
    ],
  },
  {
    heading: 'If you break these terms',
    body: [
      'We may suspend or terminate your access immediately and without refund.',
      'We may decline to sell to you again.',
      'Unauthorised copying or distribution also infringes copyright independently of this agreement, and we reserve every right and remedy available to us under applicable law, including recovering losses caused by the breach.',
    ],
  },
  {
    heading: 'Billing and cancellation',
    body: [
      'Subscriptions renew monthly through Paystack until you cancel.',
      'You may cancel at any time from your dashboard. Access continues to the end of the period you have already paid for; we do not cut it short.',
      'If a renewal payment fails, access continues for a short grace period before it is withdrawn.',
    ],
  },
  {
    heading: 'Availability',
    body: [
      'Material is delivered through Google Drive. We do not control Google’s availability and cannot guarantee uninterrupted access.',
      'We may add to, update or reorganise the material at any time.',
    ],
  },
  {
    heading: 'Changes to these terms',
    body: [
      'We may update these terms. If we do, you will be asked to accept the new version before continuing to use your subscription.',
    ],
  },
];

/** Does this profile need to accept the current version? */
export function needsTermsAcceptance(profile: {
  terms_accepted_at: string | null;
  terms_version: string | null;
}): boolean {
  if (!profile.terms_accepted_at) return true;
  return profile.terms_version !== CURRENT_TERMS_VERSION;
}
