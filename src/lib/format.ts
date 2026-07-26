/**
 * Pure formatting helpers, safe to import from Client Components.
 *
 * Deliberately separate from `lib/paystack/client`, which reads the secret key
 * and pulls in node:crypto — importing that module from the browser bundle
 * would be a mistake waiting to happen.
 */

export function formatNaira(naira: number): string {
  return `₦${naira.toLocaleString('en-NG')}`;
}

export function nairaToKobo(naira: number): number {
  return Math.round(naira * 100);
}

export function folderUrl(folderId: string): string {
  return `https://drive.google.com/drive/folders/${folderId}`;
}
