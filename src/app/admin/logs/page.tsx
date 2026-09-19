import { supabaseAdmin } from '@/lib/supabase/admin';
import { formatDateTime } from '@/components/ui';
import type { SyncLog, WebhookEvent } from '@/lib/db/types';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Logs — Admin' };

export default async function AdminLogsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; failed?: string }>;
}) {
  const db = supabaseAdmin();
  const query = await searchParams;
  const tab = query.tab === 'webhooks' ? 'webhooks' : 'sync';
  const failedOnly = query.failed === '1';

  let syncQuery = db
    .from('sync_logs')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(200);
  if (failedOnly) syncQuery = syncQuery.eq('ok', false);

  const [{ data: syncLogs }, { data: webhooks }] = await Promise.all([
    syncQuery,
    db.from('webhook_events').select('*').order('received_at', { ascending: false }).limit(100),
  ]);

  return (
    <div className="space-y-6">
      <div>
        <p className="page-kicker">Operations</p>
        <h1 className="page-title">Logs</h1>
        <p className="page-description">
          Sync activity is the record of every Drive permission change. Webhook events are the raw
          Paystack payloads, kept for debugging and deduplication.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        <TabLink href="/admin/logs" active={tab === 'sync' && !failedOnly} label="Sync activity" />
        <TabLink href="/admin/logs?failed=1" active={tab === 'sync' && failedOnly} label="Failures only" />
        <TabLink href="/admin/logs?tab=webhooks" active={tab === 'webhooks'} label="Webhook events" />
      </div>

      {tab === 'sync' ? (
        <div className="card overflow-x-auto">
          <table className="data-table w-full min-w-[720px] text-sm">
            <thead className="border-b border-line">
              <tr>
                <th className="px-4 py-3 font-medium">When</th>
                <th className="px-4 py-3 font-medium">Trigger</th>
                <th className="px-4 py-3 font-medium">Action</th>
                <th className="px-4 py-3 font-medium">Account</th>
                <th className="px-4 py-3 font-medium">Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {((syncLogs ?? []) as SyncLog[]).map((log) => (
                <tr key={log.id} className={log.ok ? '' : 'bg-red-50/50'}>
                  <td className="whitespace-nowrap px-4 py-3 text-muted">
                    {formatDateTime(log.created_at)}
                  </td>
                  <td className="px-4 py-3 text-muted">{log.trigger}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`badge ${
                        log.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'
                      }`}
                    >
                      {log.action}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-muted">{log.google_email ?? '—'}</td>
                  <td className="px-4 py-3">{log.detail}</td>
                </tr>
              ))}

              {(syncLogs ?? []).length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-muted">
                    {failedOnly ? 'No failures. ' : 'No sync activity yet.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="card divide-y divide-line">
          {((webhooks ?? []) as WebhookEvent[]).map((event) => (
            <details key={event.id} className="px-5 py-3.5">
              <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm">
                <span
                  className={`badge ${
                    event.error
                      ? 'bg-red-50 text-red-700'
                      : event.processed_at
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-gray-100 text-gray-600'
                  }`}
                >
                  {event.error ? 'failed' : event.processed_at ? 'processed' : 'received'}
                </span>
                <span className="font-medium">{event.event_type}</span>
                <span className="font-mono text-xs text-muted">{event.event_key}</span>
                <span className="ml-auto text-xs text-muted">
                  {formatDateTime(event.received_at)}
                </span>
              </summary>

              {event.error && (
                <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
                  {event.error}
                </p>
              )}

              <pre className="mt-2 overflow-x-auto rounded-lg bg-gray-50 p-3 text-xs">
                {JSON.stringify(event.payload, null, 2)}
              </pre>
            </details>
          ))}

          {(webhooks ?? []).length === 0 && (
            <p className="px-5 py-10 text-center text-sm text-muted">No webhook events yet.</p>
          )}
        </div>
      )}
    </div>
  );
}

function TabLink({ href, active, label }: { href: string; active: boolean; label: string }) {
  return (
    <a
      href={href}
      className={`rounded-xl px-3.5 py-2 text-sm font-medium transition ${
        active ? 'bg-ink text-white shadow-sm' : 'border border-line bg-white/70 text-muted hover:bg-white hover:text-ink'
      }`}
    >
      {label}
    </a>
  );
}
