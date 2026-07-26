'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Alert } from '@/components/ui';
import type { ReconcileReport } from '@/lib/access/types';

export function ReconcileButton() {
  const router = useRouter();
  const [running, setRunning] = useState(false);
  const [report, setReport] = useState<ReconcileReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setRunning(true);
    setError(null);
    setReport(null);

    const res = await fetch('/api/admin/reconcile', { method: 'POST' });
    const body = await res.json().catch(() => ({}));

    setRunning(false);

    if (!res.ok) {
      setError(body.error ?? 'Reconciliation failed.');
      return;
    }

    setReport(body.report);
    router.refresh();
  }

  return (
    <div className="w-full sm:w-auto">
      <button type="button" className="btn-secondary" onClick={run} disabled={running}>
        {running ? 'Reconciling…' : 'Run reconciliation now'}
      </button>

      {error && (
        <div className="mt-3">
          <Alert tone="error">{error}</Alert>
        </div>
      )}

      {report && (
        <div className="mt-3">
          <Alert tone={report.errors.length > 0 ? 'warning' : 'success'}>
            <p>
              Checked {report.usersChecked} user(s) and {report.foldersVerified} folder(s) in{' '}
              {(report.durationMs / 1000).toFixed(1)}s — {report.granted} granted,{' '}
              {report.revoked} revoked, {report.orphanPermissionsRemoved} orphan permission(s)
              removed, {report.filesLocked} file(s) re-locked.
            </p>
            {report.lockdownIssues.length > 0 && (
              <ul className="mt-2 list-disc space-y-0.5 pl-5">
                {report.lockdownIssues.map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            )}
            {report.errors.length > 0 && (
              <ul className="mt-2 list-disc space-y-0.5 pl-5">
                {report.errors.slice(0, 8).map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            )}
          </Alert>
        </div>
      )}
    </div>
  );
}
