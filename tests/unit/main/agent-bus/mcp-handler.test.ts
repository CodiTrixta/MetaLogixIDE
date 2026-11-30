/**
 * MCP handler behaviour beyond the protocol replay: the SDK handler is built once, the per-request context
 * reaches the tool, refusals and tool failures become `isError` results without leaking internals, a
 * malformed context is refused, and the observed legacy SSE framing (documented, not changed).
 */
import log from 'electron-log/main';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

const sdk = vi.hoisted(() => ({ created: 0 }));
vi.mock('@modelcontextprotocol/server', async (importOriginal) => {
  const real = await importOriginal<typeof import('@modelcontextprotocol/server')>();
  return {
    ...real,
    createMcpHandler: (...args: Parameters<typeof real.createMcpHandler>) => {
      sdk.created += 1;
      return real.createMcpHandler(...args);
    },
  };
});

const { createBusMcpHandler } = await import('@main/agent-bus/mcp-handler');
type Tool = import('@main/agent-bus/tools').BusTool;
type Ctx = import('@main/agent-bus/tools').BusRequestContext;

const CTX: Ctx = { projectId: 9, shellIndex: 4, family: 'opencode' };
const META = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientInfo': { name: 't', version: '1' },
  'io.modelcontextprotocol/clientCapabilities': {},
};

function tool(run: Tool['run']): Tool {
  return {
    name: 'set_status',
    description: 'd',
    inputSchema: z.strictObject({ text: z.string() }),
    run,
  };
}

async function call(
  handler: ReturnType<typeof createBusMcpHandler>,
  ctx: Ctx,
  extraHeaders: Record<string, string> = {},
) {
  const body = Buffer.from(
    JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'set_status', arguments: { text: 'hi' }, _meta: META },
    }),
  );
  let status = 0;
  let out = '';
  await handler.serve(
    {
      method: 'POST',
      url: '/mcp/opencode',
      headers: {
        host: '127.0.0.1:1',
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': '2026-07-28',
        ...extraHeaders,
      },
    },
    body,
    {
      writeHead: (s) => {
        status = s;
      },
      end: (c) => {
        out = Buffer.from(c ?? new Uint8Array()).toString('utf8');
      },
    },
    ctx,
  );
  return {
    status,
    result: (JSON.parse(out) as { result: { content: Array<{ text: string }>; isError?: boolean } })
      .result,
  };
}

afterEach(() => vi.restoreAllMocks());

describe('createBusMcpHandler', () => {
  it('builds the SDK handler once and serves many requests from it', async () => {
    const before = sdk.created;
    const handler = createBusMcpHandler({
      tools: [tool(async () => ({ text: 'ok' }))],
      instructions: 'i',
      version: '1',
      maxBodyBytes: 65536,
    });
    await call(handler, CTX);
    await call(handler, CTX);
    expect(sdk.created - before).toBe(1);
  });

  it('hands the request context to the tool', async () => {
    const run = vi.fn(async () => ({ text: 'status set' }));
    const handler = createBusMcpHandler({
      tools: [tool(run)],
      instructions: 'i',
      version: '1',
      maxBodyBytes: 65536,
    });
    const { result } = await call(handler, CTX);
    expect(run).toHaveBeenCalledWith(CTX, { text: 'hi' });
    expect(result.content[0]!.text).toBe('status set');
    expect(result.isError).toBeUndefined();
  });

  it('marks a refusal as an error result with its text', async () => {
    const handler = createBusMcpHandler({
      tools: [tool(async () => ({ text: 'refused: text is empty', refused: true }))],
      instructions: 'i',
      version: '1',
      maxBodyBytes: 65536,
    });
    const { result } = await call(handler, CTX);
    expect(result).toMatchObject({ isError: true, content: [{ text: 'refused: text is empty' }] });
  });

  it('turns a throwing tool into a generic error result and logs it', async () => {
    const err = vi.spyOn(log, 'error').mockImplementation(() => undefined);
    const handler = createBusMcpHandler({
      tools: [
        tool(async () => {
          throw new Error('/secret/path ENOENT');
        }),
      ],
      instructions: 'i',
      version: '1',
      maxBodyBytes: 65536,
    });
    const { status, result } = await call(handler, CTX);
    expect(status).toBe(200);
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toBe('failed: metaIDE could not complete this call');
    expect(err).toHaveBeenCalledWith(
      '[agent-bus] tool failed',
      expect.objectContaining({ tool: 'set_status', projectId: 9 }),
    );
  });

  it.each([
    ['an unknown family', { ...CTX, family: 'evil' }],
    ['a non-integer shell', { ...CTX, shellIndex: 1.5 }],
  ])('refuses a call whose context has %s, without running the tool', async (_label, ctx) => {
    const run = vi.fn(async () => ({ text: 'ok' }));
    const handler = createBusMcpHandler({
      tools: [tool(run)],
      instructions: 'i',
      version: '1',
      maxBodyBytes: 65536,
    });
    const { result } = await call(handler, ctx as Ctx);
    expect(result).toMatchObject({
      isError: true,
      content: [{ text: 'refused: no metaIDE identity' }],
    });
    expect(run).not.toHaveBeenCalled();
  });

  it('answers a body over maxBodyBytes with 413', async () => {
    const handler = createBusMcpHandler({
      tools: [tool(async () => ({ text: 'ok' }))],
      instructions: 'i',
      version: '1',
      maxBodyBytes: 64,
    });
    let status = 0;
    await handler.serve(
      {
        method: 'POST',
        url: '/mcp/opencode',
        headers: {
          host: '127.0.0.1:1',
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
      },
      Buffer.from(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/list',
          params: { pad: 'x'.repeat(200) },
        }),
      ),
      {
        writeHead: (s) => {
          status = s;
        },
        end: () => undefined,
      },
      CTX,
    );
    expect(status).toBe(413);
  });

  it('observed: the legacy leg answers SSE when Accept allows it (left as the SDK does it)', async () => {
    const handler = createBusMcpHandler({
      tools: [tool(async () => ({ text: 'ok' }))],
      instructions: 'i',
      version: '1',
      maxBodyBytes: 65536,
    });
    let headers: Record<string, string> = {};
    let out = '';
    await handler.serve(
      {
        method: 'POST',
        url: '/mcp/codex',
        headers: {
          host: '127.0.0.1:1',
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'mcp-protocol-version': '2025-06-18',
        },
      },
      Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })),
      {
        writeHead: (_s, h) => {
          headers = h;
        },
        end: (c) => {
          out = Buffer.from(c ?? new Uint8Array()).toString('utf8');
        },
      },
      { ...CTX, family: 'codex' },
    );
    expect(headers['content-type']).toMatch(/^text\/event-stream/);
    expect(out).toContain('event: message');
  });
});
