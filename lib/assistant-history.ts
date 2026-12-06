/**
 * The AI assistant keeps its conversation in the browser tab (sessionStorage), so moving between
 * pages does not lose it. It is saved under the signed-in user's id and removed when anyone signs
 * out or signs in, so the next person to use the tab never sees someone else's questions.
 */
const PREFIX = "gc-assistant";

export function assistantHistoryKey(userId: number): string {
  return `${PREFIX}:user-${userId}`;
}

/** Removes every saved assistant conversation in this tab, except the one under `keep`. */
export function clearAssistantHistory(keep?: string): void {
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const key = sessionStorage.key(i);
      // Also matches the older shared key "gc-assistant-v1".
      if (key && key.startsWith(PREFIX) && key !== keep) sessionStorage.removeItem(key);
    }
  } catch {
    // Storage unavailable (private mode): nothing was saved.
  }
}
