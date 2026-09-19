import { TERMS } from '@/lib/terms';

/**
 * The terms text, rendered.
 *
 * Its own module rather than living beside a page, because Next.js route files
 * may only export a default component and a fixed set of config keys — and
 * because both the public page and the acceptance gate render it, so they can
 * never show different wording.
 */
export function TermsBody() {
  return (
    <div className="space-y-8">
      {TERMS.map((section, index) => (
        <section key={section.heading} className="grid gap-3 sm:grid-cols-[2rem_1fr] sm:gap-4">
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-brand-soft text-xs font-semibold text-brand" aria-hidden>
            {index + 1}
          </span>
          <div>
            <h2 className="text-base font-semibold">{section.heading}</h2>
            {section.body.map((paragraph) => (
              <p key={paragraph} className="mt-2 text-sm leading-6 text-muted">
                {paragraph}
              </p>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
