/**
 * Asks the drawing worker for geometry. If a worker cannot be started (or
 * its script fails to load) the same work runs on the main thread instead,
 * one request per idle moment: slower, but the scene still appears.
 */

import type { DrawJobs, DrawKind, DrawReply, DrawRequest } from "./drawing";

export interface Draftsman {
  /** Never settles after dispose(). */
  request<K extends DrawKind>(kind: K, ask: DrawJobs[K]["ask"]): Promise<DrawJobs[K]["answer"]>;
  dispose(): void;
}

/** Safari has no requestIdleCallback. */
function whenIdle(f: () => void): void {
  if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(f, { timeout: 250 });
  else window.setTimeout(f, 30);
}

function startWorker(): Worker | null {
  try {
    return new Worker(new URL("./drawing.worker.ts", import.meta.url), { type: "module" });
  } catch {
    return null;
  }
}

export function createDraftsman(start: () => Worker | null = startWorker): Draftsman {
  const waiting = new Map<number, { request: DrawRequest; resolve: (answer: never) => void }>();
  let nextId = 0;
  let disposed = false;

  const finish = ({ id, answer }: DrawReply) => {
    const job = waiting.get(id);
    waiting.delete(id);
    if (!disposed) job?.resolve(answer as never);
  };
  const drawHere = (request: DrawRequest) =>
    whenIdle(async () => {
      if (disposed) return;
      // Loaded only if it is needed: normally this code lives in the worker.
      const { draw } = await import("./drawing");
      if (!disposed) finish(draw(request));
    });

  let worker = start();
  if (worker) {
    worker.onmessage = (e: MessageEvent<DrawReply>) => finish(e.data);
    worker.onerror = () => {
      worker?.terminate();
      worker = null;
      for (const { request } of waiting.values()) drawHere(request);
    };
  }

  return {
    request: (kind, ask) =>
      new Promise((resolve) => {
        const request = { id: nextId++, kind, ask } as DrawRequest;
        waiting.set(request.id, { request, resolve });
        if (worker) worker.postMessage(request);
        else drawHere(request);
      }),
    dispose: () => {
      disposed = true;
      worker?.terminate();
      waiting.clear();
    },
  };
}
