import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDraftsman } from "./draftsman";
import { type DrawRequest, buffersOf, draw } from "./drawing";
import { createFace } from "./face";
import { buildFaceChunk } from "./faceMesh";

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
