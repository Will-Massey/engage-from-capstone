import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const downloadJobFile = vi.fn();

vi.mock('../api', () => ({
  apiClient: {
    downloadJobFile: (...args: unknown[]) => downloadJobFile(...args),
  },
}));

import { downloadFailureMessage, downloadStaffJobFile } from '../fileDownload';

describe('downloadStaffJobFile', () => {
  const OriginalURL = globalThis.URL;

  beforeEach(() => {
    downloadJobFile.mockReset();
    vi.stubGlobal(
      'URL',
      class extends OriginalURL {
        static createObjectURL = vi.fn(() => 'blob:staff-file');
        static revokeObjectURL = vi.fn();
      }
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('saves the blob returned by the authenticated job-file client', async () => {
    const blob = new Blob(['contents'], { type: 'application/pdf' });
    downloadJobFile.mockResolvedValue(blob);
    const clicks: HTMLAnchorElement[] = [];
    const realCreate = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = realCreate(tag);
      if (tag === 'a') {
        vi.spyOn(el, 'click').mockImplementation(() => {
          clicks.push(el as HTMLAnchorElement);
        });
      }
      return el;
    });

    await downloadStaffJobFile('file-1', 'statement.pdf');

    expect(downloadJobFile).toHaveBeenCalledWith('file-1');
    expect(clicks).toHaveLength(1);
    expect(clicks[0]?.download).toBe('statement.pdf');
    expect(clicks[0]?.href).toContain('blob:staff-file');
  });

  it('refuses an empty body instead of saving a blank file', async () => {
    downloadJobFile.mockResolvedValue(new Blob([]));
    await expect(downloadStaffJobFile('file-1', 'statement.pdf')).rejects.toThrow(
      /Could not download the file/
    );
  });
});

describe('downloadFailureMessage', () => {
  it('reads the message from the API client rejection', () => {
    expect(
      downloadFailureMessage({ message: 'Access token is required', code: 'UNAUTHORIZED' })
    ).toBe('Access token is required');
  });
});
