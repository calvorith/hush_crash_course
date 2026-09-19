import Link from 'next/link';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { getSession } from '@/lib/auth/guards';
import { formatNaira } from '@/lib/format';
import { SiteHeader } from '@/components/ui';
import { FunnelViewTracker } from '@/components/funnel-tracker';
import type { Product } from '@/lib/db/types';

export const dynamic = 'force-dynamic';

export default async function LandingPage() {
  const supabase = await createSupabaseServerClient();
  const session = await getSession();

  const { data } = await supabase
    .from('products')
    .select('*')
    .eq('active', true)
    .order('sort_order');

  const products = (data ?? []) as Product[];
  const bundles = products.filter((p) => p.type === 'bundle');
  const solos = products.filter((p) => p.type === 'solo');

  return (
    <div className="min-h-screen">
      <SiteHeader signedIn={!!session} isAdmin={session?.profile.is_admin} />

      {/* ---------------------------------------------------------------- hero */}
      <section className="mx-auto max-w-6xl px-4 py-12 sm:px-5 sm:py-20 lg:py-24">
        <div className="max-w-2xl">
          <p className="mb-4 inline-flex rounded-full bg-brand-soft px-3 py-1 text-xs font-medium text-brand-dark">
            MB2 · MB3 · MB4
          </p>
          <h1 className="text-[28px] font-semibold leading-[1.15] sm:text-4xl lg:text-5xl sm:leading-[1.1]">
            Crash course material for the exams that are actually next.
          </h1>
          <p className="mt-4 text-base leading-relaxed text-muted sm:mt-5 sm:text-lg">
            Condensed notes, past questions and high-yield summaries for every core specialty —
            organised by MB level, kept current, and delivered straight to your Google Drive.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/login" className="btn-primary px-5 py-3">
              Browse and subscribe
            </Link>
            <Link href="#pricing" className="btn-secondary px-5 py-3">
              See pricing
            </Link>
          </div>
          <p className="mt-4 text-sm text-muted">
            Monthly. Cancel any time. Access lands in your Drive within a minute of payment.
          </p>
        </div>
      </section>

      {/* ------------------------------------------------------------ how it works */}
      <section className="border-y border-line bg-gray-50/60">
        <div className="mx-auto grid max-w-6xl gap-7 px-4 py-10 sm:gap-8 sm:px-5 sm:py-14 sm:grid-cols-3">
          {[
            {
              step: '1',
              title: 'Sign in with Google',
              body: 'One click, no password to remember. The account you pick is the one your folders land in.',
            },
            {
              step: '2',
              title: 'Pick a bundle or specialty, and pay',
              body: 'Card or transfer, in naira, through Paystack. Renews monthly until you cancel.',
            },
            {
              step: '3',
              title: 'Open Drive and read',
              body: 'The folders appear in your Drive within a minute. No waiting on a human.',
            },
          ].map((item) => (
            <div key={item.step}>
              <div className="mb-3 flex h-8 w-8 items-center justify-center rounded-full bg-brand text-sm font-semibold text-white">
                {item.step}
              </div>
              <h3 className="text-base font-semibold">{item.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">{item.body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ------------------------------------------------------------- pricing */}
      <section id="pricing" className="mx-auto max-w-6xl px-4 py-12 sm:px-5 sm:py-16">
        <FunnelViewTracker eventName="pricing_viewed" />
        {/*
          Each group renders only if it has something in it. A heading with no
          cards under it reads as a loading failure rather than an empty
          catalogue, and promises a tier that may not exist.
        */}
        {products.length === 0 ? (
          <div className="rounded-xl border border-dashed border-line px-5 py-12 text-center sm:px-6 sm:py-16">
            <p className="font-medium">Courses are being set up</p>
            <p className="mt-1.5 text-sm text-muted">
              Nothing is on sale just yet — check back shortly.
            </p>
          </div>
        ) : (
          <>
            {bundles.length > 0 && (
              <>
                <h2 className="text-xl font-semibold sm:text-2xl">Bundles</h2>
                <p className="mt-1.5 text-muted">
                  Everything for your MB level, priced below the sum of its specialties.
                </p>

                {/* mt-10 rather than mt-8: the savings badge overhangs the
                    top edge of each featured card. */}
                <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                  {bundles.map((product) => (
                    <PricingCard
                      key={product.id}
                      product={product}
                      allProducts={products}
                      signedIn={!!session}
                      featured
                    />
                  ))}
                </div>
              </>
            )}

            {solos.length > 0 && (
              <>
                <h2
                  className={`text-xl font-semibold sm:text-2xl ${bundles.length > 0 ? 'mt-16' : ''}`}
                >
                  Single specialties
                </h2>
                <p className="mt-1.5 text-muted">
                  {bundles.length > 0
                    ? 'Only need one? Subscribe to it on its own.'
                    : 'Subscribe to the specialty you need.'}
                </p>

                <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                  {solos.map((product) => (
                    <PricingCard
                      key={product.id}
                      product={product}
                      allProducts={products}
                      signedIn={!!session}
                    />
                  ))}
                </div>
              </>
            )}
          </>
        )}
      </section>

      {/* ---------------------------------------------------------------- faq */}
      <section className="border-t border-line bg-gray-50/60">
        <div className="mx-auto max-w-3xl px-4 py-12 sm:px-5 sm:py-16">
          <h2 className="text-xl font-semibold sm:text-2xl">Questions</h2>
          {/* Plain div, not <dl>: <details> is not valid dl content. The
              per-item bottom border supplies the separation. */}
          <div className="mt-8 border-t border-line">
            {[
              {
                q: 'Which email gets the Drive access?',
                a: 'The Google account you sign in with — that is the whole point of signing in with Google. There is no second email to get wrong, and nothing to type.',
              },
              {
                q: 'Do you get access to my Google account?',
                a: 'No. We ask Google only for your name and email address. We never request access to your Drive, Gmail or contacts, and Google will show you exactly that on the consent screen.',
              },
              {
                q: 'Can I download the material?',
                a: 'No. Folders are shared view-only with download, print and copy disabled, so the material stays with the people paying for it.',
              },
              {
                q: 'What happens if my card fails?',
                a: 'You keep access for three more days while you replace the card securely from your dashboard.',
              },
              {
                q: 'What if I cancel?',
                a: 'You keep access until the end of the month you already paid for. Nothing is cut off early.',
              },
              {
                q: 'I bought a specialty and now want the whole bundle.',
                a: 'Subscribe to the bundle, then cancel the single specialty from your dashboard. We do not prorate yet, so cancel the old plan to avoid paying for both.',
              },
            ].map((item) => (
              /*
                Native <details> rather than React state: this is a Server
                Component, the disclosure works before hydration, and browsers
                give keyboard support and screen-reader semantics for free.
              */
              <details key={item.q} className="group border-b border-line py-4">
                <summary
                  className="flex cursor-pointer list-none items-center justify-between gap-4
                             font-medium marker:content-none [&::-webkit-details-marker]:hidden"
                >
                  {item.q}
                  <span
                    aria-hidden
                    className="shrink-0 text-xl leading-none text-muted transition-transform
                               duration-200 group-open:rotate-45"
                  >
                    +
                  </span>
                </summary>
                <p className="mt-3 pr-8 text-sm leading-relaxed text-muted">{item.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-6 sm:px-5 sm:py-8 text-sm text-muted">
          <p>© Hush Crash Course</p>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Link href="/terms" className="hover:text-ink">
              Terms of use
            </Link>
            <span aria-hidden>·</span>
            <Link href="/support" className="hover:text-ink">
              Support
            </Link>
            <span aria-hidden>·</span>
            <span>Payments secured by Paystack</span>
            <span aria-hidden>·</span>
            <span>Content delivered via Google Drive</span>
          </p>
        </div>
      </footer>
    </div>
  );
}

/**
 * What a student saves per month by taking the bundle instead of subscribing
 * to each specialty it replaces.
 *
 * Derived from `covers_product_ids` rather than hardcoded, so it stays honest
 * when prices change — and returns 0 when a bundle isn't actually cheaper,
 * which suppresses the badge rather than advertising a saving of nothing.
 */
function bundleSaving(bundle: Product, all: Product[]): number {
  const soloTotal = (bundle.covers_product_ids ?? []).reduce((sum, id) => {
    const solo = all.find((p) => p.id === id);
    return sum + (solo?.price_ngn ?? 0);
  }, 0);

  return Math.max(0, soloTotal - bundle.price_ngn);
}

function PricingCard({
  product,
  allProducts,
  signedIn,
  featured,
}: {
  product: Product;
  allProducts: Product[];
  signedIn: boolean;
  featured?: boolean;
}) {
  // Middleware redirects signed-in users away from /login, which would drop the
  // product they picked — send them straight to the dashboard instead.
  const href = signedIn
    ? `/dashboard?product=${product.slug}`
    : `/login?product=${product.slug}`;

  const saving = featured ? bundleSaving(product, allProducts) : 0;

  return (
    <div
      className={
        featured
          ? 'card relative flex flex-col border-brand/40 bg-brand-soft/40 p-5 sm:p-6 shadow-sm ring-1 ring-brand/15'
          : 'card flex flex-col p-5 sm:p-6'
      }
    >
      {/* Concrete number beats a "Most popular" sticker — and it is computed,
          so it cannot drift away from the actual prices. */}
      {saving > 0 && (
        <span className="absolute -top-3 left-6 rounded-full bg-brand px-3 py-1 text-xs font-semibold text-white shadow-sm">
          Save {formatNaira(saving)}/month
        </span>
      )}

      <div className="flex items-start justify-between gap-2">
        <h3 className={featured ? 'text-base font-semibold sm:text-lg' : 'text-base font-semibold'}>
          {product.name}
        </h3>
        {featured && (
          <span className="badge shrink-0 bg-brand/10 text-brand-dark">Bundle</span>
        )}
      </div>

      {product.description && (
        <p className="mt-1.5 text-sm leading-relaxed text-muted">{product.description}</p>
      )}

      <p className="mt-5 flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className={featured ? 'text-3xl font-semibold sm:text-4xl' : 'text-2xl font-semibold sm:text-3xl'}>
          {formatNaira(product.price_ngn)}
        </span>
        <span className="text-sm text-muted">/month</span>
        {saving > 0 && (
          <span className="text-sm text-muted line-through decoration-muted/50">
            {formatNaira(product.price_ngn + saving)}
          </span>
        )}
      </p>

      {product.contents.length > 0 && (
        <ul
          className={`mt-5 space-y-2 border-t pt-5 text-sm ${
            featured ? 'border-brand/20 text-ink/80' : 'border-line text-muted'
          }`}
        >
          {product.contents.map((item) => (
            <li key={item} className="flex gap-2">
              <span aria-hidden className="text-brand">
                {featured ? '✓' : '·'}
              </span>
              {item}
            </li>
          ))}
        </ul>
      )}

      {/*
        Both buttons are brand-coloured — an outlined button among eight
        specialties reads as disabled. Bundles are raised instead: taller,
        bolder, with a coloured shadow.
      */}
      <Link href={href} className={featured ? 'btn-feature mt-6' : 'btn-primary mt-6'}>
        {featured ? 'Get the bundle' : 'Subscribe'}
      </Link>
    </div>
  );
}
