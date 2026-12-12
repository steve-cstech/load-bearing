export interface ShareNavigator {
  share?: (data: { text: string }) => Promise<void>;
  clipboard?: { writeText(text: string): Promise<void> };
}

/** The share sheet on a touch device, else the clipboard; the clipboard too if sharing fails, but not if the player cancels. */
export async function shareOrCopy(
  text: string,
  nav: ShareNavigator,
  touch: boolean,
): Promise<'shared' | 'copied' | 'cancelled' | 'failed'> {
  if (touch && nav.share) {
    try {
      await nav.share({ text });
      return 'shared';
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') return 'cancelled';
      // Refused: fall back to copying.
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
