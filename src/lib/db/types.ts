export type ProductType = 'bundle' | 'solo';
export type SubscriptionStatus = 'active' | 'past_due' | 'cancelled' | 'expired';
export type GrantSource = 'subscription' | 'admin';

export interface Profile {
  id: string;
  full_name: string | null;
  /** Searchable server-maintained mirror of auth.users.email. */
  login_email: string | null;
  google_email: string | null;
  is_admin: boolean;
  /** When the user accepted the terms; null until they have. */
  terms_accepted_at: string | null;
  /** Which version they accepted — compared against CURRENT_TERMS_VERSION. */
  terms_version: string | null;
  terms_accepted_ip: string | null;
  terms_user_agent: string | null;
  created_at: string;
  updated_at: string;
}

export interface Product {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  type: ProductType;
  price_ngn: number;
  paystack_plan_code: string | null;
  drive_folder_ids: string[];
  /**
   * Curriculum preview shown on the landing page. Free-form marketing copy —
   * deliberately NOT positionally tied to `drive_folder_ids`.
   */
  contents: string[];
  /** Solo products this bundle supersedes; drives the checkout upgrade warning. */
  covers_product_ids: string[];
  active: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface Subscription {
  id: string;
  user_id: string;
  product_id: string;
  paystack_subscription_code: string | null;
  paystack_customer_code: string | null;
  paystack_email_token: string | null;
  status: SubscriptionStatus;
  current_period_end: string | null;
  past_due_since: string | null;
  cancelled_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AccessGrant {
  id: string;
  user_id: string;
  folder_id: string;
  google_email: string;
  drive_permission_id: string | null;
  /** Drive folder name captured at grant time; labels links without an API call. */
  folder_name: string | null;
  source: GrantSource;
  subscription_id: string | null;
  note: string | null;
  granted_at: string;
  revoked_at: string | null;
}

/**
 * One row per acceptance, never updated or deleted — the evidence that a
 * specific person agreed to specific wording at a specific time.
 */
export interface TermsAcceptance {
  id: string;
  user_id: string;
  email: string | null;
  google_email: string | null;
  version: string;
  ip_address: string | null;
  user_agent: string | null;
  accepted_at: string;
}

export interface WebhookEvent {
  id: string;
  event_key: string;
  event_type: string;
  payload: unknown;
  processed_at: string | null;
  error: string | null;
  attempt_count: number;
  last_attempt_at: string | null;
  next_attempt_at: string | null;
  processing_started_at: string | null;
  received_at: string;
}

export type CheckoutAttemptStatus = 'pending' | 'completed' | 'failed' | 'expired';

export interface CheckoutAttempt {
  id: string;
  user_id: string;
  product_id: string;
  reference: string;
  amount_kobo: number;
  plan_code: string;
  authorization_url: string | null;
  status: CheckoutAttemptStatus;
  expires_at: string;
  completed_at: string | null;
  payment_confirmed_at: string | null;
  access_ready_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PaymentReceipt {
  id: string;
  user_id: string;
  product_id: string;
  product_name: string;
  subscription_id: string | null;
  paystack_reference: string;
  paystack_transaction_id: string | null;
  paystack_receipt_number: string | null;
  amount_kobo: number;
  currency: string;
  channel: string | null;
  paid_at: string;
  service_period_start: string | null;
  service_period_end: string | null;
  created_at: string;
}

export interface SyncLog {
  id: string;
  run_id: string | null;
  trigger: string;
  action: string;
  user_id: string | null;
  folder_id: string | null;
  google_email: string | null;
  ok: boolean;
  detail: string | null;
  created_at: string;
}

/** A subscription joined with its product — the shape the dashboard renders. */
export interface SubscriptionWithProduct extends Subscription {
  product: Pick<Product, 'id' | 'name' | 'slug' | 'type' | 'price_ngn' | 'drive_folder_ids' | 'contents'>;
}
