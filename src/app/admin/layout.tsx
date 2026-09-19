import { requireAdmin } from '@/lib/auth/guards';
import { SiteHeader } from '@/components/ui';
import { AdminNav } from './admin-nav';

export const dynamic = 'force-dynamic';

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  await requireAdmin();

  return (
    <div className="min-h-screen">
      <SiteHeader signedIn isAdmin />

      <div className="border-b border-line/80 bg-surface/70">
        <AdminNav />
      </div>

      <main className="page-shell">{children}</main>
    </div>
  );
}
