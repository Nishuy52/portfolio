import { type DrawReply, type DrawRequest, buffersOf, draw } from "./drawing";
import { unpack } from "./pack";

/** The worker's own global; the project's lib is the DOM one. */
const scope = self as unknown as {
  onmessage: ((e: MessageEvent<DrawRequest>) => void) | null;
  postMessage(message: unknown, transfer: Transferable[]): void;
};

async function download(file: string): Promise<DrawReply["answer"]> {
  const response = await fetch(file);
  if (!response.ok || !response.body) throw new Error(`${response.status}`);
  const bytes = await new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  return unpack(new Uint8Array(bytes)) as DrawReply["answer"];
}

scope.onmessage = async ({ data: request }) => {
  const reply: DrawReply = await (request.file
    ? // Drawn here after all, if it cannot be had.
      download(request.file).then((answer) => ({ id: request.id, answer }), () => draw(request))
    : draw(request));
  scope.postMessage(reply, buffersOf(reply.answer));
};
