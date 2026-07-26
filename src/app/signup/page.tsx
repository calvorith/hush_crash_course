import { redirect } from 'next/navigation';

/**
 * There is no separate signup step under Google OAuth — the first sign-in
 * creates the account. This route exists so old links and bookmarks still land
 * somewhere sensible, carrying any chosen product through.
 */
export default function SignupPage({
  searchParams,
}: {
  searchParams: { product?: string };
}) {
  const query = searchParams.product
    ? `?product=${encodeURIComponent(searchParams.product)}`
    : '';
  redirect(`/login${query}`);
}
