/**
 * Asks the drawing workers for geometry: downloaded where it was drawn when
 * the site was built (jobs.ts), or drawn there and then. If a worker cannot be started (or
 * its script fails to load) the same work runs on the main thread instead,
 * one request per idle moment: slower, but the scene still appears.
 */

import { type Job, fileOf, nameOf } from "./jobs";
import type { DrawJobs, DrawKind, DrawReply, DrawRequest } from "./drawing";

export interface Draftsman {
  /** Never settles after dispose(). */
  request<K extends DrawKind>(kind: K, ask: DrawJobs[K]["ask"]): Promise<DrawJobs[K]["answer"]>;
  /** Starts on something that will be asked for soon. */
  prepare(job: Job): void;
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

/** That draw at one time, at most. One more is there for what is downloaded. */
const MOST_WORKERS = 3;
const workersFor = (cores: number) => Math.max(1, Math.min(MOST_WORKERS, cores - 1));

export function createDraftsman(start: () => Worker | null = startWorker, most = workersFor(globalThis.navigator?.hardwareConcurrency || 4)): Draftsman {
  interface Hand {
    worker: Worker;
    /** What it has yet to answer. */
    asked: Map<number, DrawRequest>;
  }
  const waiting = new Map<number, (answer: never) => void>();
  const hands: Hand[] = [];
  let nextId = 0;
  let disposed = false;
  let working = true;

  const finish = ({ id, answer }: DrawReply) => {
    const resolve = waiting.get(id);
    waiting.delete(id);
    if (!disposed) resolve?.(answer as never);
  };
  const drawHere = (request: DrawRequest) =>
    whenIdle(async () => {
      if (disposed) return;
      // Loaded only if it is needed: normally this code lives in the worker.
      const { draw } = await import("./drawing");
      if (!disposed) finish(draw(request));
    });

  const hire = (): Hand | null => {
    const worker = working ? start() : null;
    if (!worker) return null;
    const hand: Hand = { worker, asked: new Map() };
    worker.onmessage = (e: MessageEvent<DrawReply>) => {
      hand.asked.delete(e.data.id);
      finish(e.data);
      deal();
    };
    worker.onerror = () => {
      worker.terminate();
      hands.splice(hands.indexOf(hand), 1);
      // The next would fail as well.
      working = false;
      for (const request of hand.asked.values()) give(request);
    };
    hands.push(hand);
    return hand;
  };
  /** Drawings nobody has begun. */
  const queue: DrawRequest[] = [];
  const isDrawing = ({ asked }: Hand) => [...asked.values()].some((q) => !q.file);
  const put = (hand: Hand, request: DrawRequest) => {
    hand.asked.set(request.id, request);
    hand.worker.postMessage(request);
  };
  /** Each draws one thing at a time, and nothing while a download is on its
   *  way to it: that would have to wait. */
  const deal = () => {
    while (queue.length) {
      if (hands.filter(isDrawing).length >= most) return;
      const hand = hands.find(({ asked }) => !asked.size) ?? (hands.length < most ? hire() : null);
      if (hand) put(hand, queue.shift()!);
      else if (hands.length) return;
      else queue.splice(0).forEach(drawHere);
    }
  };
  const give = (request: DrawRequest) => {
    const free = request.file && (hands.find((h) => !isDrawing(h)) ?? (hands.length <= most ? hire() : null) ?? hands[0]);
    if (free) return put(free, request);
    queue.push(request);
    deal();
  };
  // Its code is loaded while the page still is.
  hire();

  const ask = (job: Job) =>
    new Promise<never>((resolve) => {
      const file = fileOf(job);
      const request: DrawRequest = { id: nextId++, ...job, ...(file && { file: new URL(file, window.location.href).href }) };
      waiting.set(request.id, resolve);
      give(request);
    });
  const prepared = new Map<string, Promise<never>>();

  return {
    request: (kind, about) => {
      const job = { kind, ask: about } as Job;
      const name = nameOf(job);
      const early = prepared.get(name);
      // Its arrays belong to whoever asked: nobody else gets them.
      prepared.delete(name);
      return early ?? ask(job);
    },
    prepare: (job) => {
      if (!prepared.has(nameOf(job))) prepared.set(nameOf(job), ask(job));
    },
    dispose: () => {
      disposed = true;
      hands.forEach(({ worker }) => worker.terminate());
      waiting.clear();
    },
  };
}
