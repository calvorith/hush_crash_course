import { z } from 'zod';

/**
 * Product validation, shared by the create and update routes.
 *
 * Lives here rather than in a route module because Next.js route files may only
 * export HTTP handlers and a fixed set of config keys.
 */
export const productSchema = z.object({
  name: z.string().trim().min(1, 'Name is required.').max(120),
  slug: z
    .string()
    .trim()
    .min(1, 'Slug is required.')
    .max(80)
    .regex(/^[a-z0-9-]+$/, 'Slug may contain only lowercase letters, numbers and hyphens.'),
  description: z.string().trim().max(500).nullable().optional(),
  type: z.enum(['bundle', 'solo']),
  price_ngn: z.number().int().min(0, 'Price cannot be negative.'),
  paystack_plan_code: z.string().trim().max(120).nullable().optional(),
  /**
   * Usually one id: the highest folder the product covers, since Drive
   * permissions inherit downward. Deduplicated — a repeated id would make the
   * sync engine attempt the same grant twice.
   */
  drive_folder_ids: z
    .array(z.string().trim().min(1))
    .default([])
    .transform((ids) => [...new Set(ids)]),
  /**
   * Landing-page curriculum preview. Independent of `drive_folder_ids`, and
   * order-sensitive (it is the order shown on the pricing card), so it is
   * neither sorted nor deduplicated.
   */
  contents: z.array(z.string().trim().min(1)).default([]),
  /** Solo products a bundle supersedes, for the checkout upgrade warning. */
  covers_product_ids: z
    .array(z.string().uuid())
    .default([])
    .transform((ids) => [...new Set(ids)]),
  active: z.boolean().default(true),
  sort_order: z.number().int().default(0),
});

export type ProductInput = z.infer<typeof productSchema>;
