import { type DrawRequest, buffersOf, draw } from "./drawing";

/** The worker's own global; the project's lib is the DOM one. */
const scope = self as unknown as {
  onmessage: ((e: MessageEvent<DrawRequest>) => void) | null;
  postMessage(message: unknown, transfer: Transferable[]): void;
};

scope.onmessage = (e) => {
  const reply = draw(e.data);
  scope.postMessage(reply, buffersOf(reply.answer));
};
