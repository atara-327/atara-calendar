import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { Context, Handler } from 'hono';
import { createServer } from '../../mcp/server';
import { createTools } from '../../mcp/tools';
import { createEditedAtClock } from '../shared/editedAtClock';
import { normalizeOrigin, type AppEnv, type Bindings } from './env';

// Claude（スマホ・PC・Web）から、リモートの MCP サーバーとして呼ばれる入口（設計書 13.1）。

/** 同じ Worker の、リクエストの入口（app.fetch）。 */
export type CallApp = (
  request: Request,
  env: Bindings,
  executionCtx: Context<AppEnv>['executionCtx'],
) => Response | Promise<Response>;

// isolate の間は使い回す。リクエストごとに作ると、同じミリ秒の 2 回の書き込みが、同じ editedAt になる。
const clock = createEditedAtClock({ now: () => Date.now() });

function log(message: string): void {
  console.warn(`[mcp] ${message}`);
}

/**
 * callApp は、index.ts の app.fetch を、呼ぶ時点で参照する関数にして渡す（index.ts と互いに import しないため）。
 * Why 状態を持たない形（セッションなし・JSON で応答）: ツールは 1 回で終わり、サーバーから送る知らせもないので、
 * 状態を置く場所（Durable Objects）が要らない（設計書 13.1）。
 */
export function createMcpHandler(callApp: CallApp): Handler<AppEnv> {
  return async (c: Context<AppEnv>) => {
    const { env, executionCtx } = c;
    const jwt = c.req.header('Cf-Access-Jwt-Assertion');

    const tools = createTools({
      api: {
        // Why ネットワークを通さず app.fetch を呼ぶのか: 自分の URL に fetch すると、もう一度 Access を通り、
        // 待ち時間も増える。ハンドラを直接呼ぶと、認証と入力の確認を飛ばす道ができる（設計書 13.1）。
        fetch: (input, init) =>
          Promise.resolve(callApp(new Request(input, init), env, executionCtx)),
        baseUrl: normalizeOrigin(env.APP_ORIGIN),
        authHeaders: {
          ...(jwt === undefined ? {} : { 'Cf-Access-Jwt-Assertion': jwt }),
          'Sec-Fetch-Site': 'same-origin',
        },
        // Why not この値で時間切れにできる: app.fetch は signal を見ないので、待ち時間の上限としては効かない（Worker 自身の制限に任せる）。
        timeoutMs: 20_000,
        log,
      },
      newId: () => crypto.randomUUID(),
      nextEditedAt: () => clock.next(),
    });

    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await createServer(tools).connect(transport);
    return transport.handleRequest(c.req.raw);
  };
}

/** GET・DELETE は、サーバーから送る知らせも、セッションもないので、受け付けない。 */
export const methodNotAllowed: Handler<AppEnv> = (c) => {
  c.header('Allow', 'POST');
  return c.json({ error: 'method_not_allowed' }, 405);
};
