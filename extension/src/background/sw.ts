import type { WorkerRequest, WorkerResponse } from '../shared/messages';

chrome.runtime.onMessage.addListener(
  (message: WorkerRequest, _sender, sendResponse: (res: WorkerResponse) => void) => {
    if (message?.type === 'PING') {
      const manifest = chrome.runtime.getManifest();
      sendResponse({
        ok: true,
        type: 'PONG',
        receivedAt: Date.now(),
        version: manifest.version,
      });
      return false;
    }

    sendResponse({ ok: false, error: 'Unsupported message type' });
    return false;
  }
);

