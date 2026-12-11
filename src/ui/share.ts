export interface ShareNavigator {
  share?: (data: { text: string }) => Promise<void>;
  clipboard?: { writeText(text: string): Promise<void> };
}

/** The share sheet on a touch device, else the clipboard; the clipboard too if sharing fails. */
export async function shareOrCopy(text: string, nav: ShareNavigator, touch: boolean): Promise<'shared' | 'copied' | 'failed'> {
  if (touch && nav.share) {
    try {
      await nav.share({ text });
      return 'shared';
    } catch {
      // Cancelled or refused: fall back to copying.
    }
  }
  if (nav.clipboard) {
    try {
      await nav.clipboard.writeText(text);
      return 'copied';
    } catch {
      return 'failed';
    }
  }
  return 'failed';
}
