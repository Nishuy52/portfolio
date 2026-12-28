import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDraftsman } from "./draftsman";
import { type DrawRequest, buffersOf, draw } from "./drawing";
import { createFace } from "./face";
import { buildFaceChunk } from "./faceMesh";
import { laterJobs } from "./jobs";
import { DETAIL } from "./sceneMode";

const ask = { chunk: 2, detail: { step: 0.3, hatch: 0.3, grain: 0 } };

/** A worker that answers like drawing.worker.ts, or fails to load. */
function fakeWorker(works: boolean) {
  const w = {
    onmessage: null as ((e: MessageEvent) => void) | null,
    onerror: null as (() => void) | null,
    terminate: vi.fn(),
    postMessage: vi.fn((r: DrawRequest) => {
      setTimeout(() => (works ? w.onmessage?.({ data: draw(r) } as MessageEvent) : w.onerror?.()));
    }),
  };
  return w;
}

describe("draftsman", () => {
  beforeEach(() => vi.stubGlobal("window", { setTimeout }));
  afterEach(() => vi.unstubAllGlobals());

  const expected = buildFaceChunk(createFace(), ask.chunk, ask.detail);

  it("gets drawings from the worker, each to its own request", async () => {
    const w = fakeWorker(true);
    const d = createDraftsman(() => w as unknown as Worker);
    const [a, b] = await Promise.all([d.request("chunk", ask), d.request("chunk", { ...ask, chunk: 3 })]);
    expect(a).toEqual(expected);
    expect(b).not.toEqual(expected);
    expect(w.postMessage).toHaveBeenCalledTimes(2);
  });

  it("draws the same thing on the main thread when there is no worker, or its script fails", async () => {
    expect(await createDraftsman(() => null).request("chunk", ask)).toEqual(expected);
    const broken = fakeWorker(false);
    expect(await createDraftsman(() => broken as unknown as Worker).request("chunk", ask)).toEqual(expected);
    expect(broken.terminate).toHaveBeenCalled();
  });

  it("draws several parts at a time, and holds up no download for them", () => {
    vi.stubEnv("JOURNEY_DRAWINGS", "test");
    vi.stubGlobal("window", { setTimeout, location: { href: "http://localhost/" } });
    const hired: DrawRequest[][] = [];
    const d = createDraftsman(() => {
      const got: DrawRequest[] = [];
      hired.push(got);
      return { postMessage: (r: DrawRequest) => got.push(r), terminate() {} } as unknown as Worker;
    }, 3);
    for (const chunk of [7, 8, 9]) d.prepare({ kind: "chunk", ask: { ...ask, chunk } });
    expect(hired.map((got) => got.length)).toEqual([1, 1, 1]);
    d.prepare({ kind: "chunk", ask: { ...ask, chunk: 9 } });
    expect(hired.flat()).toHaveLength(3);

    hired.length = 0;
    const e = createDraftsman(() => (hired.push([]), { postMessage: hired[hired.length - 1].push.bind(hired[hired.length - 1]), terminate() {} } as unknown as Worker), 2);
    e.prepare({ kind: "chunk", ask });
    e.prepare(laterJobs(DETAIL.full)[0]);
    expect(hired.map(([r]) => !!r.file)).toEqual([false, true]);

    // Nor when as many draw as may.
    e.prepare({ kind: "chunk", ask: { ...ask, chunk: 7 } });
    e.prepare({ kind: "chunk", ask: { ...ask, chunk: 8 } });
    e.prepare(laterJobs(DETAIL.full)[1]);
    expect(hired.filter((got) => got.some((r) => r.file) && got.some((r) => !r.file))).toEqual([]);
    vi.unstubAllEnvs();
  });

  it("goes quiet after dispose", async () => {
    const w = fakeWorker(true);
    const d = createDraftsman(() => w as unknown as Worker);
    const done = vi.fn();
    void d.request("chunk", ask).then(done);
    d.dispose();
    await new Promise((r) => setTimeout(r, 20));
    expect(w.terminate).toHaveBeenCalled();
    expect(done).not.toHaveBeenCalled();
  });

  it("transfers every typed array and nothing else", () => {
    const { surface, strokes } = expected;
    expect(buffersOf(expected)).toHaveLength(Object.keys(surface).length + Object.keys(strokes).length);
  });
});
