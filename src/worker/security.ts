import { createMiddleware } from 'hono/factory';
import { normalizeOrigin, type AppEnv } from './env';

/**
 * API の応答に付けるヘッダー。next() のあとに付けるのは、認証が返す 403 などにも付けるため。
 * Cache-Control: no-store は、予定のデータが共有のキャッシュや端末の履歴に残らないようにする。
 */
export const apiSecurityHeaders = createMiddleware(async (c, next) => {
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Cache-Control', 'no-store');
  c.header('Referrer-Policy', 'no-referrer');
});

const READ_METHODS = new Set(['GET', 'HEAD']);

function isJson(contentType: string | undefined): boolean {
  return contentType?.split(';')[0]?.trim().toLowerCase() === 'application/json';
}

/**
 * 他のサイトから、ログイン状態を悪用してリクエストされるのを防ぐ（設計書 10.3）。
 *
 * Sec-Fetch-Site は、GET・HEAD を含むすべてのメソッドで、same-origin だけを通す。ヘッダーがないものも拒否する。
 * MCP（/mcp）は、Worker の中から
 * Sec-Fetch-Site を付けて呼ぶ（設計書 13.1）。
 *
 * GET・HEAD 以外は、本文の有無に関係なく Content-Type: application/json を必須にする。
 * 本文があるときだけ確かめる形にしないのは、環境で結果が変わるため。ブラウザは本文のない PUT にも
 * Content-Length: 0 を付け、workerd ではそのとき body が null にならない。書き込みの API はすべて
 * JSON の本文を持つ（設計書 5.1）ので、正しいリクエストは必ず満たす。
 */
export const guardRequests = createMiddleware<AppEnv>(async (c, next) => {
  if (c.req.header('Sec-Fetch-Site') !== 'same-origin') {
    return c.json({ error: 'forbidden' }, 403);
  }

  if (!READ_METHODS.has(c.req.method) && !isJson(c.req.header('Content-Type'))) {
    return c.json({ error: 'unsupported_media_type' }, 415);
  }

  await next();
});

/**
 * /mcp の確認（設計書 13.2）。ブラウザのログイン状態を悪用して、他のサイトから書き込まれるのを防ぐ。
 * Claude のサーバーはブラウザではないので、Origin・Sec-Fetch-Site を付けない。付いていて食い違うものだけを断る。
 * Why not /api と同じく Sec-Fetch-Site がないものも断る: Claude のサーバーが付けないため。
 * Content-Type は POST だけ確かめる。GET・DELETE は、ハンドラが 405 を返す。
 */
export const guardMcp = createMiddleware<AppEnv>(async (c, next) => {
  // 値（Origin の中身など）は出さず、断った確認の名前だけを、ログ（wrangler tail）に残す（設計書 10.2）。
  const forbidden = (reason: string) => {
    console.warn(`[mcp] 403: ${reason}`);
    return c.json({ error: 'forbidden' }, 403);
  };

  const origin = c.req.header('Origin');
  if (origin !== undefined && origin !== normalizeOrigin(c.env.APP_ORIGIN)) {
    return forbidden('origin');
  }
  const site = c.req.header('Sec-Fetch-Site');
  if (site !== undefined && site !== 'same-origin') {
    return forbidden('sec-fetch-site');
  }

  if (c.req.method === 'POST' && !isJson(c.req.header('Content-Type'))) {
    return c.json({ error: 'unsupported_media_type' }, 415);
  }

  await next();
});
