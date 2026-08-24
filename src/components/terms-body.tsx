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
    <div className="space-y-7">
      {TERMS.map((section) => (
        <section key={section.heading}>
          <h2 className="text-base font-semibold">{section.heading}</h2>
          {section.body.map((paragraph) => (
            <p key={paragraph} className="mt-2 text-sm leading-relaxed text-muted">
              {paragraph}
            </p>
          ))}
        </section>
      ))}
    </div>
  );
}
