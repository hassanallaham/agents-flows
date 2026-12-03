export async function apiRequest<T = any>(url: string, options: RequestInit = {}): Promise<T> {
  const isFormData = options.body instanceof FormData;
  const headers: Record<string, string> = isFormData
    ? { ...(options.headers as Record<string, string>) }
    : { 'Content-Type': 'application/json', ...(options.headers as Record<string, string>) };

  const res = await fetch(url, { ...options, headers });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    const details = Array.isArray(payload.details)
      ? payload.details.map((d: any) => `${d.path}: ${d.message}`).join('; ')
      : payload.details;
    throw new Error(details ? `${payload.error}: ${details}` : payload.error || `Request failed (${res.status})`);
  }
  return payload.data as T;
}

export interface SseCallbacks {
  onEvent: (event: string, data: any) => void;
  onError?: (err: Error) => void;
  onClose?: () => void;
}

export async function streamSessionRun(
  sessionId: number,
  prompt: string,
  callbacks: SseCallbacks,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch(`/api/sessions/${sessionId}/runs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt }),
    signal,
  });

  if (!res.ok || !res.body) {
    const errPayload = await res.json().catch(() => ({}));
    throw new Error(errPayload.error || `Failed to start run (${res.status})`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let currentEvent = 'message';

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const rawLine of lines) {
        const line = rawLine.trimEnd();
        if (!line) {
          currentEvent = 'message';
          continue;
        }
        if (line.startsWith('event:')) {
          currentEvent = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          const jsonStr = line.slice(5).trim();
          try {
            callbacks.onEvent(currentEvent, JSON.parse(jsonStr));
          } catch {
            callbacks.onEvent(currentEvent, { raw: jsonStr });
          }
        }
      }
    }
  } catch (err: any) {
    if (err?.name !== 'AbortError') {
      callbacks.onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  } finally {
    callbacks.onClose?.();
  }
}

export async function streamWorkflowRun(
  workflowId: number,
  prompt: string,
  callbacks: SseCallbacks,
  signal?: AbortSignal,
  sessionId?: number,
): Promise<void> {
  const res = await fetch(`/api/workflows/${workflowId}/run`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, sessionId }),
    signal,
  });

  if (!res.ok || !res.body) {
    const errPayload = await res.json().catch(() => ({}));
    throw new Error(errPayload.error || `Failed to start workflow run (${res.status})`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let currentEvent = 'message';

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const rawLine of lines) {
        const line = rawLine.trimEnd();
        if (!line) {
          currentEvent = 'message';
          continue;
        }
        if (line.startsWith('event:')) {
          currentEvent = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          const jsonStr = line.slice(5).trim();
          try {
            callbacks.onEvent(currentEvent, JSON.parse(jsonStr));
          } catch {
            callbacks.onEvent(currentEvent, { raw: jsonStr });
          }
        }
      }
    }
  } catch (err: any) {
    if (err?.name !== 'AbortError') {
      callbacks.onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  } finally {
    callbacks.onClose?.();
  }
}
