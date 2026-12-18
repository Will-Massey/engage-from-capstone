import { apiClient } from './api';

export function downloadFailureMessage(error: unknown): string {
  const fallback = 'Could not download the file';
  if (!error || typeof error !== 'object') return fallback;
  const message = (error as { message?: unknown }).message;
  return typeof message === 'string' && message.trim() ? message : fallback;
}

/** Trigger a browser download of an in-memory file. */
export function saveBlobAsFile(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName || 'download';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * Staff download of a job/portal file.
 * Uses the authenticated API client (Bearer token + session cookie, with the
 * configured API base) — the same contract as the job-page file download and
 * the AML View/Download buttons. A plain root-relative link cannot send the
 * Authorization header and misses the `/engage` prefix.
 */
export async function downloadStaffJobFile(fileId: string, fileName: string): Promise<void> {
  const blob = await apiClient.downloadJobFile(fileId);
  if (!(blob instanceof Blob) || blob.size === 0) {
    throw new Error('Could not download the file');
  }
  saveBlobAsFile(blob, fileName);
}
