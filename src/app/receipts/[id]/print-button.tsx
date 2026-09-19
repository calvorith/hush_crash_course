'use client';

export function PrintReceiptButton() {
  return (
    <button type="button" className="btn-secondary print:hidden" onClick={() => window.print()}>
      Print or save PDF
    </button>
  );
}
