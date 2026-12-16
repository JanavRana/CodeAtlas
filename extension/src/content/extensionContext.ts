type InvalidationListener = () => void;

const listeners = new Set<InvalidationListener>();
let contextInvalidated = false;

/**
 * Returns true if running outside a mocked/broken Chrome runtime or while
 * `chrome.runtime.id` is still populated. When an extension reloads or updates
 * with GitHub tabs open, Chrome clears `chrome.runtime.id`.
 */
export function isExtensionContextValid(): boolean {
  if (contextInvalidated) return false;
  if (typeof chrome !== 'object' || chrome === null || !chrome.runtime) {
    return true;
  }
  try {
    return typeof chrome.runtime.id === 'string' && chrome.runtime.id.length > 0;
  } catch {
    return false;
  }
}

export function isContextInvalidatedError(errOrMessage: unknown): boolean {
  if (!isExtensionContextValid()) return true;
  const text =
    errOrMessage instanceof Error
      ? errOrMessage.message
      : typeof errOrMessage === 'string'
        ? errOrMessage
        : '';
  return /Extension context invalidated/i.test(text);
}

export function markExtensionContextInvalidated(): void {
  if (contextInvalidated) return;
  contextInvalidated = true;
  const snapshot = Array.from(listeners);
  listeners.clear();
  for (const listener of snapshot) {
    try {
      listener();
    } catch {
      // Best-effort teardown
    }
  }
}

export function onExtensionContextInvalidated(listener: InvalidationListener): () => void {
  if (contextInvalidated) {
    listener();
    return () => {};
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Checks whether the Chrome runtime was invalidated and fires teardown handlers if so.
 */
export function verifyExtensionContext(): boolean {
  if (isExtensionContextValid()) return true;
  markExtensionContextInvalidated();
  return false;
}

export function resetExtensionContextStateForTest(): void {
  contextInvalidated = false;
  listeners.clear();
}

