export type WorkerRequest = {
  type: 'PING';
  timestamp: number;
};

export type WorkerResponse =
  | {
      ok: true;
      type: 'PONG';
      receivedAt: number;
      version: string;
    }
  | {
      ok: false;
      error: string;
    };

export async function sendWorkerMessage(request: WorkerRequest): Promise<WorkerResponse> {
  try {
    const response = (await chrome.runtime.sendMessage(request)) as WorkerResponse | undefined;
    if (!response) {
      return { ok: false, error: 'Empty response from background worker' };
    }
    return response;
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

