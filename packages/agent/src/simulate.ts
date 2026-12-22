import { WebSocket } from "ws";
import { startServer } from "./server.js";

class MessageInbox {
  private readonly queue: Record<string, unknown>[] = [];
  private waiter:
    | {
        resolve: (message: Record<string, unknown>) => void;
        reject: (error: Error) => void;
        timer: NodeJS.Timeout;
      }
    | undefined;

  constructor(socket: WebSocket) {
    socket.on("message", (data) => {
      const message = JSON.parse(String(data)) as Record<string, unknown>;
      if (this.waiter) {
        const waiter = this.waiter;
        this.waiter = undefined;
        clearTimeout(waiter.timer);
        waiter.resolve(message);
        return;
      }
      this.queue.push(message);
    });
  }

  next(timeoutMs = 5000): Promise<Record<string, unknown>> {
    const queued = this.queue.shift();
    if (queued) return Promise.resolve(queued);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiter = undefined;
        reject(new Error("Timed out waiting for agent message"));
      }, timeoutMs);
      this.waiter = { resolve, reject, timer };
    });
  }

  async collectUntil(
    predicate: (message: Record<string, unknown>) => boolean,
  ): Promise<Record<string, unknown>[]> {
    const messages: Record<string, unknown>[] = [];
    while (true) {
      const message = await this.next();
      messages.push(message);
      if (predicate(message)) return messages;
    }
  }
}

const callSid = `CA-SIMULATE-${Date.now()}`;
const running = await startServer({
  port: 0,
  mockLlm: true,
  llmProvider: "mock",
  mode: "adaptive",
});

const twiml = await fetch(`http://127.0.0.1:${running.port}/twiml?mode=adaptive`).then((res) =>
  res.text(),
);
console.log(twiml);

const socket = new WebSocket(`ws://127.0.0.1:${running.port}/ws`);
await new Promise<void>((resolve, reject) => {
  socket.once("open", () => resolve());
  socket.once("error", reject);
});
const inbox = new MessageInbox(socket);

socket.send(
  JSON.stringify({
    type: "setup",
    sessionId: "VX-SIM",
    callSid,
    from: "+15555550100",
    to: "+15555550101",
    direction: "inbound",
    customParameters: { mode: "adaptive" },
  }),
);

console.log("greeting", await inbox.collectUntil((message) => message.type === "text"));
socket.send(JSON.stringify({ type: "info", name: "agentSpeaking", value: "off" }));

const turns = ["I I I need to reschedule", "REF-1042", "yes", "Friday at 2 PM", "yes"];

for (const turn of turns) {
  socket.send(JSON.stringify({ type: "prompt", voicePrompt: turn, last: true, lang: "en-US" }));
  const replies = await inbox.collectUntil(
    (message) => message.type === "text" || message.type === "end",
  );
  if (
    replies.some((message) => message.type === "text" && String(message.token).includes("Take your time"))
  ) {
    replies.push(
      ...(await inbox.collectUntil((message) => message.type === "text" || message.type === "end")),
    );
  }
  socket.send(JSON.stringify({ type: "info", name: "agentSpeaking", value: "off" }));
  console.log("caller:", turn);
  console.log("agent:", replies);
}

socket.close();
await running.close();
