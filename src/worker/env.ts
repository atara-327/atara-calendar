/**
 * Worker が受け取る設定。wrangler.jsonc の vars から作った型（worker-configuration.d.ts）に、
 * Secrets と .dev.vars の値を足している。Secrets は wrangler.jsonc に書かないので、型が自動では作られない。
 * 設定されていないことがあるので、すべて省略できる形にしている。
 */
export type Bindings = Env & {
  /** ログインを許可するメールアドレス（Secrets）。 */
  ALLOWED_EMAIL?: string;
  /** 許可するサービストークンの Client ID（Secrets）。空なら、サービストークンを一切通さない。 */
  ALLOWED_SERVICE_TOKEN_ID?: string;
  /**
   * 通知の送り先の Discord Webhook の URL（Secrets）。知っていれば、誰でもそのチャンネルに投稿できるので、
   * ログに出さない。未設定なら、通知は送らない（定期実行は、値だけ進める。設計書 9.3）。
   */
  DISCORD_WEBHOOK_URL?: string;
  /**
   * 'dev' で、リクエストの宛先が localhost・127.0.0.1 のときだけ JWT の確認を省略する（.dev.vars）。
   * 本番には設定しない。
   */
  AUTH_MODE?: string;
};

/** APP_ORIGIN の末尾の / を除く。URL を組み立てるときも、Origin と比べるときも、これを通す。 */
export function normalizeOrigin(origin: string): string {
  return origin.replace(/\/+$/, '');
}

/** リクエストをしてきた相手。サービストークンは MCP 用（設計書 13.2）。 */
export type Actor = { kind: 'user'; email: string } | { kind: 'service' };

export type Variables = { actor: Actor };

export type AppEnv = { Bindings: Bindings; Variables: Variables };
