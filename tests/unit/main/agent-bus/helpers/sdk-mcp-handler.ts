/**
 * Throwaway MCP handler built from @modelcontextprotocol/server 2.4.0 for the protocol replay test: one
 * per-request McpServer factory exposing the four bus tools and the server instructions, served by
 * createMcpHandler (2026-07-28) with the SDK's default stateless legacy fallback (2025 era), plus a minimal
 * node IncomingMessage → fetch Request adapter so no @modelcontextprotocol/node (hono) is needed. A1 replaces
 * this with src/main/agent-bus/mcp-handler.ts and keeps the replay test as its regression contract.
 */
import type { IncomingHttpHeaders } from 'node:http';
import { createMcpHandler, McpServer, type McpHttpHandler } from '@modelcontextprotocol/server';
import { z } from 'zod';

/** Instructions text every client must receive (initialize and server/discover). */
export const BUS_INSTRUCTIONS =
  'metaIDE agent bus. Use send_chat to talk to the user or other agents, set_status for your badge, ' +
  'report_issue for metaIDE bugs or ideas, and read_chat to catch up on the conversation.';

/** The four tools the bus exposes, in registration order. */
export const BUS_TOOL_NAMES = ['send_chat', 'set_status', 'report_issue', 'read_chat'] as const;

/** One tool invocation as seen by the injected tool runner. */
export interface ToolCallRecord {
  tool: string;
  args: Record<string, unknown>;
}

/** The subset of node's IncomingMessage the adapter reads. */
export interface NodeRequestLike extends AsyncIterable<Buffer | string> {
  method?: string;
  url?: string;
  headers: IncomingHttpHeaders;
}

/** The subset of node's ServerResponse the adapter writes. */
export interface NodeResponseLike {
  writeHead(status: number, headers: Record<string, string>): unknown;
  end(chunk?: Uint8Array): unknown;
}

/** A built handler: the SDK's fetch-shaped face. */
export interface BusHandler {
  handler: McpHttpHandler;
}

const text = (max: number) => z.string().trim().min(1).max(max);

const TOOL_SCHEMAS = {
  send_chat: z.strictObject({ body: text(4000) }),
  set_status: z.strictObject({ text: text(60) }),
  report_issue: z.strictObject({
    type: z.enum(['bug', 'idea']),
    title: text(200),
    description: text(8000).optional(),
  }),
  read_chat: z.strictObject({ limit: z.number().int().min(1).max(200).optional() }),
} as const;

function registerBusTool(
  server: McpServer,
  name: string,
  schema: z.ZodObject,
  onCall: (record: ToolCallRecord) => string,
): void {
  server.registerTool(name, { description: `metaIDE ${name}`, inputSchema: schema }, (args) => ({
    content: [{ type: 'text' as const, text: onCall({ tool: name, args }) }],
  }));
}

/**
 * Builds the handler. `onCall` stands in for the tool service: it receives the validated arguments and
 * returns the text result. Every request gets a fresh McpServer from the same factory, so both eras serve
 * identical tools.
 */
export function buildBusMcpHandler(onCall: (record: ToolCallRecord) => string): BusHandler {
  const factory = (): McpServer => {
    const server = new McpServer(
      { name: 'metaide', version: '0.0.0' },
      { instructions: BUS_INSTRUCTIONS },
    );
    for (const name of BUS_TOOL_NAMES) registerBusTool(server, name, TOOL_SCHEMAS[name], onCall);
    return server;
  };
  return { handler: createMcpHandler(factory, { responseMode: 'json', legacy: 'stateless' }) };
}

function toHeaders(raw: IncomingHttpHeaders): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue;
    for (const v of Array.isArray(value) ? value : [value]) headers.append(key, v);
  }
  return headers;
}

/**
 * Serves one node request through the fetch-shaped handler: buffers the body, builds a web Request on the
 * request's own Host, and writes status, headers and the fully buffered body back. Responses here are
 * single-shot (JSON, or a legacy SSE stream that ends after its one message), so buffering is safe.
 */
export async function serveNodeRequest(
  handler: McpHttpHandler,
  req: NodeRequestLike,
  res: NodeResponseLike,
): Promise<void> {
  const chunks: Buffer[] = [];
  for await (const chunk of req)
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  const method = (req.method ?? 'GET').toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD';
  const request = new Request(`http://${req.headers.host ?? '127.0.0.1'}${req.url ?? '/'}`, {
    method,
    headers: toHeaders(req.headers),
    body: hasBody ? Buffer.concat(chunks) : undefined,
  });
  const response = await handler.fetch(request);
  res.writeHead(response.status, Object.fromEntries(response.headers.entries()));
  res.end(new Uint8Array(await response.arrayBuffer()));
}
