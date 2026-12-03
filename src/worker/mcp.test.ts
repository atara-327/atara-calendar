import { Hono } from 'hono';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../../test/helpers/d1';
import { dumpTables, seedWorkspace } from '../../test/helpers/api';
import { TEST_APP_ORIGIN, unusedDb } from '../../test/helpers/env';
import type { Actor, AppEnv, Bindings } from './env';
import { app } from './index';
import { createMcpHandler } from './mcp';
import { guardMcp } from './security';

const user: Actor = { kind: 'user', email: 'me@example.com' };
const service: Actor = { kind: 'service' };

const executionCtx = {
  waitUntil: () => undefined,
  passThroughOnException: () => undefined,
} as unknown as ExecutionContext;

const mcpHeaders = {
  'Content-Type': 'application/json',
  Accept: 'application/json, text/event-stream',
};

function rpc(method: string, params: unknown = {}, id = 1) {
  return JSON.stringify({ jsonrpc: '2.0', id, method, params });
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('/mcp の確認（設計書 13.2）', () => {
  /** 認証（accessAuth）の代わりに、入ってきた相手を決めて渡す。通った印は 200 の { ok: true }。 */
  function buildApp(actor: Actor = user) {
    const guarded = new Hono<AppEnv>();
    guarded.use('/mcp', async (c, next) => {
      c.set('actor', actor);
      await next();
    });
    guarded.use('/mcp', guardMcp);
    guarded.all('/mcp', (c) => c.json({ ok: true }));
    return guarded;
  }
  const env: Bindings = {
    DB: unusedDb,
    ACCESS_TEAM_DOMAIN: '',
    ACCESS_AUD: '',
    APP_ORIGIN: TEST_APP_ORIGIN,
  };
  const post = (headers: Record<string, string>, actor?: Actor) =>
    buildApp(actor).request('/mcp', { method: 'POST', headers, body: '{}' }, env);

  it('Origin も Sec-Fetch-Site もない JSON の POST（Claude のサーバー）は通す', async () => {
    expect((await post(mcpHeaders)).status).toBe(200);
  });

  it('Origin が APP_ORIGIN と同じ、Sec-Fetch-Site が same-origin なら通す', async () => {
    const res = await post({
      ...mcpHeaders,
      Origin: TEST_APP_ORIGIN,
      'Sec-Fetch-Site': 'same-origin',
    });
    expect(res.status).toBe(200);
  });

  it('外のサイトの Origin は 403', async () => {
    const res = await post({ ...mcpHeaders, Origin: 'https://evil.example' });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'forbidden' });
  });

  it.each(['cross-site', 'same-site', 'none'])('Sec-Fetch-Site が %s なら 403', async (site) => {
    expect((await post({ ...mcpHeaders, 'Sec-Fetch-Site': site })).status).toBe(403);
  });

  it('断った理由は、確認の名前だけをログに残し、値は出さない', async () => {
    await post({ ...mcpHeaders, Origin: 'https://evil.example' });
    await post({ ...mcpHeaders, 'Sec-Fetch-Site': 'cross-site' });
    await post(mcpHeaders, service);

    expect(vi.mocked(console.warn).mock.calls).toEqual([
      ['[mcp] 403: origin'],
      ['[mcp] 403: sec-fetch-site'],
      ['[mcp] 403: actor'],
    ]);
  });

  it('APP_ORIGIN の末尾に / があっても、同じ Origin は通す', async () => {
    const res = await buildApp().request(
      '/mcp',
      { method: 'POST', headers: { ...mcpHeaders, Origin: TEST_APP_ORIGIN }, body: '{}' },
      { ...env, APP_ORIGIN: `${TEST_APP_ORIGIN}/` },
    );
    expect(res.status).toBe(200);
  });

  it('サービストークンの相手は 403', async () => {
    expect((await post(mcpHeaders, service)).status).toBe(403);
  });

  it.each([undefined, 'text/plain', 'application/x-www-form-urlencoded'])(
    'Content-Type が %s の POST は 415',
    async (contentType) => {
      const headers: Record<string, string> =
        contentType === undefined ? {} : { 'Content-Type': contentType };
      expect((await post(headers)).status).toBe(415);
    },
  );

  it('Content-Type の charset 付きの JSON は通す', async () => {
    const res = await post({ 'Content-Type': 'application/json; charset=utf-8' });
    expect(res.status).toBe(200);
  });
});

describe('createMcpHandler', () => {
  it('中で呼ぶ API に、受け取った JWT と Sec-Fetch-Site: same-origin を付けて、APP_ORIGIN の URL で呼ぶ', async () => {
    const seen: { url: string; jwt: string | null; site: string | null }[] = [];
    const handler = createMcpHandler((request) => {
      seen.push({
        url: request.url,
        jwt: request.headers.get('Cf-Access-Jwt-Assertion'),
        site: request.headers.get('Sec-Fetch-Site'),
      });
      return Response.json({ workspaces: [] });
    });
    const host = new Hono<AppEnv>();
    host.post('/mcp', handler);
    const res = await host.request(
      '/mcp',
      {
        method: 'POST',
        headers: { ...mcpHeaders, 'Cf-Access-Jwt-Assertion': 'jwt-value' },
        body: rpc('tools/call', { name: 'list_workspaces', arguments: {} }),
      },
      { DB: unusedDb, ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', APP_ORIGIN: TEST_APP_ORIGIN },
      executionCtx,
    );

    expect(res.status).toBe(200);
    expect(seen).toEqual([
      { url: `${TEST_APP_ORIGIN}/api/changes?since=0`, jwt: 'jwt-value', site: 'same-origin' },
    ]);
  });

  it('中で呼ぶ API に、外のリクエストの Cookie・Origin は渡さない', async () => {
    const seen: { cookie: string | null; origin: string | null }[] = [];
    const handler = createMcpHandler((request) => {
      seen.push({ cookie: request.headers.get('Cookie'), origin: request.headers.get('Origin') });
      return Response.json({ workspaces: [] });
    });
    const host = new Hono<AppEnv>();
    host.post('/mcp', handler);
    await host.request(
      '/mcp',
      {
        method: 'POST',
        headers: { ...mcpHeaders, Cookie: 'session=secret', Origin: TEST_APP_ORIGIN },
        body: rpc('tools/call', { name: 'list_workspaces', arguments: {} }),
      },
      { DB: unusedDb, ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', APP_ORIGIN: TEST_APP_ORIGIN },
      executionCtx,
    );

    expect(seen).toEqual([{ cookie: null, origin: null }]);
  });
});

describe('/mcp（Worker 全体を通す）', () => {
  let testDatabase: TestDatabase;

  beforeAll(async () => {
    testDatabase = await createTestDatabase();
  });
  afterAll(async () => {
    await testDatabase.dispose();
  });
  beforeEach(async () => {
    await testDatabase.reset();
    await seedWorkspace(testDatabase.db, 'w1');
  });

  // 認証は AUTH_MODE: 'dev'。中で呼ぶ API の宛先は APP_ORIGIN なので、localhost にしないと dev が効かない。確認（guardMcp）と API の入口は、本物のまま通す。
  function call(body: string, init: RequestInit = {}) {
    const env: Bindings = {
      DB: testDatabase.db,
      ACCESS_TEAM_DOMAIN: '',
      ACCESS_AUD: '',
      APP_ORIGIN: 'http://localhost',
      AUTH_MODE: 'dev',
    };
    return app.request(
      '/mcp',
      { method: 'POST', headers: mcpHeaders, body, ...init },
      env,
      executionCtx,
    );
  }

  async function result(body: string): Promise<{ result: Record<string, unknown> }> {
    const res = await call(body);
    expect(res.status).toBe(200);
    return res.json<{ result: Record<string, unknown> }>();
  }

  it('initialize に答える', async () => {
    const { result: initialized } = await result(
      rpc('initialize', {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'test', version: '1' },
      }),
    );
    expect(initialized).toMatchObject({ serverInfo: { name: 'atara-calendar' } });
  });

  it('tools/list で、6 つのツールを返す', async () => {
    const { result: listed } = await result(rpc('tools/list'));
    const names = (listed.tools as { name: string }[]).map(({ name }) => name).sort();
    expect(names).toEqual([
      'create_event',
      'create_workspace',
      'delete_event',
      'list_events',
      'list_workspaces',
      'update_event',
    ]);
  });

  it('list_workspaces が、DB のワークスペースを返す', async () => {
    const { result: called } = await result(
      rpc('tools/call', { name: 'list_workspaces', arguments: {} }),
    );
    const content = called.content as { text: string }[];
    expect(called.isError).toBe(false);
    const { workspaces } = JSON.parse(content[0]?.text ?? '') as { workspaces: { id: string }[] };
    expect(workspaces.map(({ id }) => id)).toContain('w1');
  });

  it('create_event で、予定が DB に入り、list_events で読める', async () => {
    const { result: created } = await result(
      rpc('tools/call', {
        name: 'create_event',
        arguments: {
          kind: 'event',
          title: '歯医者',
          workspaceId: 'w1',
          startDate: '2026-10-19',
          startTime: '15:00',
          endDate: '2026-10-19',
          endTime: '16:00',
        },
      }),
    );
    expect(created.isError).toBe(false);

    const { entries } = await dumpTables(testDatabase.db);
    expect(entries).toHaveLength(1);
    expect(entries?.[0]).toMatchObject({ title: '歯医者', workspace_id: 'w1' });

    const { result: listed } = await result(
      rpc('tools/call', {
        name: 'list_events',
        arguments: { from: '2026-10-01', to: '2026-10-31' },
      }),
    );
    const text = (listed.content as { text: string }[])[0]?.text ?? '';
    expect(text).toContain('歯医者');
  });

  it('応答に、API と同じ安全のヘッダーが付く', async () => {
    for (const res of [
      await call(rpc('tools/list')),
      await call('', { method: 'GET', body: undefined }),
    ]) {
      expect(res.headers.get('Cache-Control')).toBe('no-store');
      expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(res.headers.get('Referrer-Policy')).toBe('no-referrer');
    }
  });

  it('GET と DELETE は 405', async () => {
    for (const method of ['GET', 'DELETE']) {
      const res = await call('', { method, body: undefined });
      expect(res.status).toBe(405);
    }
  });

  it('外の Origin の POST は 403、JSON でなければ 415', async () => {
    expect(
      (
        await call(rpc('tools/list'), {
          headers: { ...mcpHeaders, Origin: 'https://evil.example' },
        })
      ).status,
    ).toBe(403);
    expect((await call(rpc('tools/list'), { headers: { Accept: mcpHeaders.Accept } })).status).toBe(
      415,
    );
  });

  it('JWT のないリクエストは、確認の前に 403（本番の設定）', async () => {
    const res = await app.request(
      '/mcp',
      { method: 'POST', headers: mcpHeaders, body: rpc('tools/list') },
      {
        DB: unusedDb,
        ACCESS_TEAM_DOMAIN: 'example-team.cloudflareaccess.com',
        ACCESS_AUD: 'test-audience',
        APP_ORIGIN: TEST_APP_ORIGIN,
        ALLOWED_EMAIL: 'me@example.com',
      },
      executionCtx,
    );
    expect(res.status).toBe(403);
  });
});
