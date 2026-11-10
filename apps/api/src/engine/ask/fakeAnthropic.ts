// Test support: an Anthropic Messages server that plays a script (streaming), so the real Ask agent runs against
// the `anthropic` provider without a network call. Use `baseUrl: url` (it ends in /v1, like the real endpoint).
import http from "node:http";
import type { AddressInfo } from "node:net";

/** One response: text or a tool call, with token usage (`cached` = cache_read_input_tokens). */
export type AnthropicTurn = ({ text: string } | { tool: string; args: unknown }) & { usage?: { in: number; cached?: number; out: number } };

export async function fakeAnthropic(turns: AnthropicTurn[]) {
  const requests: { system?: { type: string; text: string; cache_control?: unknown }[]; messages: { role: string; content: unknown }[]; tools?: unknown[] }[] = [];
  let next = 0;
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    requests.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    const turn = turns[Math.min(next++, turns.length - 1)]!;
    const u = turn.usage ?? { in: 3, out: 4 };
    res.writeHead(200, { "content-type": "text/event-stream" });
    const send = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    send("message_start", { message: { id: "m", type: "message", role: "assistant", model: "m", content: [], stop_reason: null, usage: { input_tokens: u.in, output_tokens: 1, cache_read_input_tokens: u.cached ?? 0, cache_creation_input_tokens: 0 } } });
    if ("text" in turn) {
      send("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
      send("content_block_delta", { index: 0, delta: { type: "text_delta", text: turn.text } });
    } else {
      send("content_block_start", { index: 0, content_block: { type: "tool_use", id: `toolu_${next}`, name: turn.tool, input: {} } });
      send("content_block_delta", { index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(turn.args) } });
    }
    send("content_block_stop", { index: 0 });
    send("message_delta", { delta: { stop_reason: "text" in turn ? "end_turn" : "tool_use" }, usage: { output_tokens: u.out } });
    send("message_stop", {});
    res.end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, requests, close: () => server.close() };
}
