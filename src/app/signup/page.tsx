import { redirect } from 'next/navigation';

/**
 * There is no separate signup step under Google OAuth — the first sign-in
 * creates the account. This route exists so old links and bookmarks still land
 * somewhere sensible, carrying any chosen product through.
 */
export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<{ product?: string }>;
}) {
  const params = await searchParams;
  const query = params.product
    ? `?product=${encodeURIComponent(params.product)}`
    : '';
  redirect(`/login${query}`);
}
