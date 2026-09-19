import Link from 'next/link';
import { requireAdmin } from '@/lib/auth/guards';
import { SiteHeader } from '@/components/ui';

export const dynamic = 'force-dynamic';

const tabs = [
  { href: '/admin', label: 'Overview' },
  { href: '/admin/products', label: 'Products' },
  { href: '/admin/subscribers', label: 'Subscribers' },
  { href: '/admin/analytics', label: 'Analytics' },
  { href: '/admin/logs', label: 'Logs' },
];

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  await requireAdmin();

  return (
    <div className="min-h-screen">
      <SiteHeader signedIn isAdmin />

      <div className="border-b border-line">
        <nav className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-4 sm:px-5">
          {tabs.map((tab) => (
            <Link
              key={tab.href}
              href={tab.href}
              className="whitespace-nowrap px-3 py-3 text-sm text-muted hover:text-ink"
            >
              {tab.label}
            </Link>
          ))}
        </nav>
      </div>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-5 sm:py-8">{children}</main>
    </div>
  );
}
