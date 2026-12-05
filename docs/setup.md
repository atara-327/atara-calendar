# 本番の下準備（ユーザーの作業）

本番（`https://calendar.ataraman.com`）に出す前に、Cloudflare・Google・GitHub で一度だけ行う設定と、通知を使い始める前に、Discord で行う設定（9）です。Claude はこれらのアカウントを操作できないので、ユーザーが行います。どの実装の前に必要かは [ロードマップ 2章](ROADMAP.md#2-下準備ユーザーの作業) を参照してください。

作業の途中で出てくる値のうち、**Claude に伝える値**は「5. Claude に伝える」にまとめてあります。**秘密の値（Client Secret・API トークン・Discord の Webhook の URL）は、Claude にもチャットにも貼らないでください。**

## 順番

1. D1 のデータベースを作る（1）
2. Google ログインを Access に登録する（2）
3. Access のアプリを作る（3）
4. API トークンを作り、GitHub の環境 `production` に Secret を登録する（4）
5. 3つの値を Claude に伝える → Claude が PR を出してマージする（5）
6. GitHub に `DEPLOY_ENABLED` を入れて、最初のデプロイを動かす（6）
7. 許可するメールアドレスを Worker に登録する（7）
8. 動作を確認する（8）
9. Discord の Webhook を作り、Secret に登録する（9。通知を送る実装 11b の PR を、マージする前に）
10. スマホの Claude から使う（11。Access の設定は、`/mcp` の PR を、マージする前に）

---

## 1. D1 のデータベースを作る

1. Cloudflare のダッシュボードで、**Storage & Databases → D1 SQL database → Create** を開く。
2. 名前を `atara-calendar` にして作成する（場所の指定は、選べるなら「Asia-Pacific」）。
   - **Why 名前を揃えるのか**: `wrangler.jsonc` とデプロイの手順が、この名前でデータベースを探すからです。
3. 作成後の画面に出る **Database ID**（`xxxxxxxx-xxxx-...` の形）を控える。→ Claude に伝える値

## 2. Google ログインを Access に登録する

### 2.1 チーム名を確かめる

1. Cloudflare のダッシュボードで **Zero Trust** を開く（初めてなら、Free プランで始める）。
2. **Settings → Team name and domain** で、チームのドメイン（`<チーム名>.cloudflareaccess.com`）を控える。→ Claude に伝える値

### 2.2 Google の OAuth クライアントを作る

1. [Google Cloud Console](https://console.cloud.google.com/) でプロジェクトを1つ作る（既存のものでもよい）。
2. **API とサービス → OAuth 同意画面** を設定する（ユーザーの種類は「外部」、アプリ名は `atara-calendar` など）。画面の名前は「Google Auth Platform」に変わっている場合がある。
   - テストユーザーに、自分の Gmail アドレスを追加する。
   - 公開ステータスは「テスト」のままでよい（本番公開の申請は要らない）。
   - **Why**: Access が Google に求める権限は `openid`・`email`・`profile` だけで、この場合は、テスト中でもログインの期限切れの制限がありません。そのうえで、テストユーザーを自分だけにしておけば、Access より手前の Google の段階でも、他人を弾けます。
3. **API とサービス → 認証情報 → 認証情報を作成 → OAuth クライアント ID** で、種類を「ウェブ アプリケーション」にして、次を入れる。
   - 承認済みの JavaScript 生成元: `https://<チーム名>.cloudflareaccess.com`
   - 承認済みのリダイレクト URI: `https://<チーム名>.cloudflareaccess.com/cdn-cgi/access/callback`
   - **Why**: Google でログインした後、Access のこの URL に戻ってくるからです。1文字でも違うと「redirect_uri_mismatch」のエラーになります。
4. 表示される **クライアント ID** と **クライアント シークレット** を控える（シークレットは秘密。Claude に伝えない）。

### 2.3 Access に Google を登録する

1. Zero Trust の **Integrations → Identity providers**（画面によっては **Settings → Authentication**）で、**Add new → Google** を選ぶ。
2. App ID にクライアント ID、Client secret にクライアント シークレットを入れて保存する。
3. 一覧の Google の横にある **Test** で、自分の Google アカウントでログインできることを確かめる。

## 3. Access のアプリを作る

設定する値は [設計書 10.1](design/design.md#101-cloudflare-access-の設定) に従います。ここには、画面での操作だけを書きます。

1. Zero Trust の **Access → Applications → Add an application → Self-hosted** を選ぶ。
2. アプリの設定で、次のようにする。
   - アプリ名は `atara-calendar`、ドメインは `calendar.ataraman.com`（パスは空のまま）にする。
   - セッションの長さ（Session Duration）を、設計書 10.1 のとおり **1 month** にする。
   - **Accept all available identity providers を OFF** にして、**Google だけ**を選ぶ。可能なら「Instant Auth」を ON にする（選択画面を飛ばして Google に進む）。
     - **Why**: ON のままだと、Google 以外のログイン方法（ワンタイム PIN など）も使えてしまい、設計書 10.1 の「ログイン方法は Google」から外れるからです。
3. ポリシーを1つ作り、**アプリに付ける**。
   - Action: **Allow**
   - Include: **Emails** に、自分の Gmail アドレスを1つだけ入れる（要件 AU-1）
   - ポリシーのセッションの長さは、**アプリと同じ（Same as application session timeout）のまま**にする。
     - **Why**: ポリシー側で設定すると、アプリの1か月（要件 AU-2）より優先されてしまうからです。
   - 画面によっては、ポリシーを別に作って、アプリの **Policies** で割り当てる形になっている。そのときは、割り当てたあと、アプリの Policies に、作ったポリシーが並んでいることを確かめる。
     - **Why**: ポリシーは、作っただけではアプリのルールになりません。付いていないと、Google でログインした後、Access の「That account does not have access.」の画面で止まります。
4. 保存した後、**ドメインが `calendar.ataraman.com` のアプリ**の概要（Overview）にある **Application Audience (AUD) Tag** を控える。→ Claude に伝える値
   - **Why**: Worker は、Access が付けたログイン情報（JWT）がこのアプリ宛てかどうかを、この値で確かめます（[設計書 10.2](design/design.md#102-worker-側の確認二重の守り)）。
   - **Why アプリのドメインまで確かめるのか**: Access のアプリが複数あると、別のアプリを開いて、その値を控えやすいからです。取り違えると、Worker はすべての API を 403 で拒否します（8 の表）。
   - **Access のアプリを作り直すと、AUD は変わります。** 作り直したら、新しい値を Claude に伝え直す（5）。
     - **Why**: AUD は、アプリごとに Access が決める値で、`wrangler.jsonc` に入れた古い値のままだと、上の取り違えと同じく 403 になるためです。

## 4. GitHub から自動でデプロイできるようにする

### 4.1 Cloudflare の API トークンを作る

1. Cloudflare のダッシュボードの右上 **プロフィール → API Tokens → Create Token** を開く。
2. テンプレート **「Edit Cloudflare Workers」** を選び、権限に **Account → D1 → Edit** を足す。
   - Account Resources: 自分のアカウント
   - Zone Resources: `ataraman.com`
   - **Why D1 を足すのか**: デプロイのたびに、テーブルの変更（マイグレーション）を本番の D1 に当てるからです。
3. 作成されたトークンを控える（秘密。Claude に伝えない。画面を閉じると二度と表示されない）。
4. ダッシュボードの右側などに出る **Account ID** を控える。

### 4.2 GitHub の環境（Environment）に登録する

リポジトリ `atara-327/atara-calendar` の Settings で、次の順に行う。

1. **Settings → Environments → New environment** で、`production` という名前の環境を作る。
2. 作った環境の画面で、**Deployment branches and tags** を「Selected branches and tags」にして、`main` だけを足す。
3. 同じ画面の **Environment secrets** に、次の3つを登録する。

   | 名前 | 値 |
   | --- | --- |
   | `CLOUDFLARE_API_TOKEN` | 4.1 のトークン |
   | `CLOUDFLARE_ACCOUNT_ID` | 4.1 の Account ID |
   | `CLOUDFLARE_ACCOUNT_EMAIL` | Cloudflare にログインするメールアドレス（4.1 のトークンを作ったアカウント。Cloudflare の表記と同じ大文字小文字で） |

   - **登録するのは、この3つだけ。** `ALLOWED_EMAIL`（Access で許可する Gmail）は、GitHub には入れない。Worker の Secret として、7 で Cloudflare に入れる。**登録してしまったときは、環境 `production` の Environment secrets から削除する。**
     - **Why**: デプロイの workflow は `ALLOWED_EMAIL` を読まないので、GitHub に入れても使われず、メールアドレスの置き場所が増えるだけだからです。
   - 以前の手順で、トークンをリポジトリの Secret に登録済みで、値を控えていないときは、Cloudflare の **プロフィール → API Tokens** の一覧で、そのトークンを **Roll**（作り直す）して、新しい値を登録する。古い値は使えなくなる。
     - **Why**: トークンの値は、作ったときにしか表示されません。GitHub の Secret も、いったん登録すると読み出せないためです。

4. **リポジトリの Secret（Settings → Secrets and variables → Actions → Repository secrets）に登録済みの `CLOUDFLARE_API_TOKEN` と `CLOUDFLARE_ACCOUNT_ID` は、削除する。**（以前の手順で、すでにリポジトリの Secret に登録した人向け。上の手順 3 で環境に登録し直してから消す。）

理由は [設計書 付録A.4](design/design.md#認証情報とログの扱い) を参照してください。ここには、作業で気をつけることだけを書きます。

- **手順 4 の削除を忘れない。** リポジトリの Secret を残すと、環境に置いた意味がなくなります。
- **`CLOUDFLARE_ACCOUNT_EMAIL` は、ログで伏せ字にするためだけに使う。** Worker の Secret `ALLOWED_EMAIL`（Access で許可する Gmail。7 で登録する）とは別のものです。伏せ字は文字列の一致で行うので、大文字小文字まで Cloudflare の表記と同じにします。未登録のままだと、デプロイは最初のステップで止まります。
- **`DEPLOY_ENABLED` は、環境ではなく、リポジトリの変数にする**（6 で入れます。ここではまだ入れません）。
  - **Why**: ジョブを動かすかどうかの判定（`if`）の時点では、環境の変数はまだ読めないからです。

## 5. Claude に伝える

次の3つは秘密ではないので、チャットで Claude に伝えてください。Claude が `wrangler.jsonc` に入れて PR を出します。

| 値 | 例 | どこで控えたか |
| --- | --- | --- |
| D1 の Database ID | `12345678-90ab-...` | 1 |
| チームのドメイン | `xxxx.cloudflareaccess.com` | 2.1 |
| Access の AUD タグ | 長い英数字 | 3 |

## 6. 最初のデプロイを動かす

5 の PR がマージされた後、**4.2（環境 `production` を作り、Secret を登録し、リポジトリの Secret を削除）が済んでいることを確かめてから**行います。

- **Why**: 4.2 の前に `DEPLOY_ENABLED` を `true` にすると、GitHub が、ジョブの参照した環境 `production` を、保護なしで自動で作ります。そうなると、4.2 の手順 1（New environment）が画面と合わなくなり、リポジトリの Secret も残るためです。

1. Cloudflare の **DNS → Records** で、`calendar.ataraman.com` のレコードがないか確かめる。残したいものがあれば、先に別の名前に移す。
   - **Why**: すでに `calendar.ataraman.com` のレコード（CNAME など）があると、デプロイが確認なしに置き換えます（CI では確認を出せないため）。Worker の Custom Domain は、DNS のレコードと証明書を Cloudflare が自動で作るので、同じ名前の既存のレコードとぶつかるからです。
2. リポジトリの **Settings → Secrets and variables → Actions** の **Variables** タブを開き、**下の Repository variables の欄**の **New repository variable** で、`DEPLOY_ENABLED` に `true` を登録する。
   - **上の Environment variables の欄（環境 `production` の変数）には入れない。** この画面は、上に Environment variables、下に Repository variables の欄が並んでいる。Environment variables に入れると、deploy が skipped（動かない）になる（理由は、[4.2](#42-github-の環境environmentに登録する) の `DEPLOY_ENABLED` の項目のとおり）。**入れてしまったときは、そこから削除して**、下の欄に入れ直す。
   - **Why PR のマージの後なのか**: これを `true` にした時点から、main に取り込むたびに本番へ自動でデプロイされるからです。本番用の値（5）が `wrangler.jsonc` に入る前に動くと、デプロイが失敗します。
3. リポジトリの **Actions → CI → Run workflow** で、main を選んで実行する（Claude に頼んでもよい。Claude の環境から動かせない場合は、自分で動かす）。
4. 「deploy」が成功したら、Cloudflare に Worker `atara-calendar` ができ、`https://calendar.ataraman.com` で画面が開けるようになる（Google でのログインを求められる）。

## 7. 許可するメールアドレスを Worker に登録する

1. ダッシュボードの **Workers & Pages → atara-calendar → Settings → Variables and Secrets** を開く。
2. **Add → Secret** で、名前 `ALLOWED_EMAIL`、値に自分の Gmail アドレス（3 のポリシーと同じもの）を入れて保存する。
   - **種類は必ず Secret にする。** Text（平文の変数）にすると、次のデプロイで消えます（wrangler は、設定ファイルにない変数を消すため）。
   - **Why Secret にするのか**: リポジトリにメールアドレスを残さないためです（[設計書 10.4](design/design.md#104-秘密情報nf-3)）。
   - この登録までは、画面は開けても API がすべて拒否されます（設定漏れで素通りしないための動き）。
   - **Why 最初のデプロイの後なのか**: Worker が Cloudflare にできてからでないと、Secret を登録する場所がないからです。

## 8. 動作を確認する

1. PC のブラウザで `https://calendar.ataraman.com` を開く（Google でのログインを求められる）。
   - Google でログインした後に、Access の「That account does not have access.」で止まったときは、[3](#3-access-のアプリを作る) の手順 3（ポリシーがアプリに付いているか）を見る。
2. ログインして `calendar.ataraman.com` の画面が開いたら、そのページで、開発者ツール（F12）の **Console** で、次を実行する。

   ```js
   await (await fetch('/api/health')).json();
   ```

   `{ ok: true }` が返れば成功です。

   - **Why 画面を開いた状態で実行するのか**: `fetch('/api/health')` は、いま開いているページのドメインに送られるからです。Access のログイン画面（`<チーム名>.cloudflareaccess.com`）を開いたまま実行すると、行き先が Access になり、404 になります。
   - ログは、ダッシュボードの **Workers & Pages → atara-calendar → Logs**（**Observability** という名前の画面もある）で見る。
   - **403** のとき: ログの `[auth] 403:` の行で、原因が分かります。

     | ログの行 | 原因 | 確かめるところ |
     | --- | --- | --- |
     | `JWT の検証に失敗しました (ERR_JWT_CLAIM_VALIDATION_FAILED (claim: aud, ...))` | `ACCESS_AUD` が、Access のアプリと食い違っている | `wrangler.jsonc` の `ACCESS_AUD` を、3 の AUD Tag（ドメインが `calendar.ataraman.com` のアプリの値）と見比べる |
     | `JWT の検証に失敗しました (ERR_JWT_CLAIM_VALIDATION_FAILED (claim: iss, ...))`。または、`JWT の検証に失敗しました (...)` の括弧の中が、`ERR_JWKS_` で始まるもの・`ERR_JOSE_GENERIC`・`unknown: ...` のどれか | `ACCESS_TEAM_DOMAIN` が、チームのドメインと食い違っている（大文字小文字の違いだけでも、`claim: iss` になる） | `wrangler.jsonc` の `ACCESS_TEAM_DOMAIN` を、2.1 のチームのドメインと見比べる |
     | `JWT の検証に失敗しました (ERR_JWT_EXPIRED (claim: exp, ...))` | ログインの有効期限が切れている | `calendar.ataraman.com` の画面を開き直して、ログインし直す |
     | `許可されていない相手です` | ログインしたアカウントのメールアドレスが、Worker の `ALLOWED_EMAIL` と違う | `ALLOWED_EMAIL`（7）を、ログインしたアカウントのメールアドレスと見比べる |
     | `JWT のヘッダーがありません` | Access を通っていない | 3 のアプリのドメインが `calendar.ataraman.com`（パスは空）か |
     | `[auth] 403` の行がない | 他のサイトからのリクエストとして弾かれた（[設計書 10.3](design/design.md#103-その他の対策)） | アドレス欄に `/api/health` を直接入れて開いていないか（ほとんどはこれ。下の注記を参照）。Console は、`calendar.ataraman.com` の画面を開いて使っているか |

     - `ACCESS_AUD`・`ACCESS_TEAM_DOMAIN` の値が違っていたら、5 と同じく、正しい値を Claude に伝える（`wrangler.jsonc` は Claude が直して PR を出す）。
     - **Why 括弧の中のコードと `claim` で分けるのか**: JWT は、署名を先に確かめ、そのあとで発行元（`iss`）と宛先（`aud`）を確かめます。`ACCESS_TEAM_DOMAIN` が違うと（大文字小文字の違いだけのときを除き）、公開鍵を別の URL から取るので、`aud` の確認まで進まず、署名の段階で失敗するためです。大文字小文字の違いだけなら、公開鍵の URL は同じ（ホスト名は小文字に直される）で署名が通り、`iss` の確認で失敗します。署名が通ったあとの失敗は、`ERR_JWT_CLAIM_VALIDATION_FAILED` というコードだけでは `aud` と `iss` のどちらが食い違ったか分からないので、`claim` の名前（食い違った項目。値は出ません）で分けます。

   - **500** のとき: ログの `[auth]` の行で原因が分かります。よくある原因は、Worker の `ALLOWED_EMAIL` の未登録です（7）。`ACCESS_AUD`・`ACCESS_TEAM_DOMAIN` が空のときや、`ACCESS_TEAM_DOMAIN` の書式が違うとき（`https://` が付いているなど）も 500 になります。
3. 別の Google アカウントで開いて（シークレットウィンドウなど）、弾かれることも確かめる（要件 AU-1）。Google の画面でブロックされるか、Access の画面で弾かれれば OK です。
   - 2.2 でテストユーザーを自分だけにしているので、ふつうは Google の画面で「アクセスをブロック」（Error 403: access_denied）と出て止まります。

> アドレス欄に `/api/health` を直接入れて開くと、403 になります。これは正常です。API は、同じサイトの画面からのリクエストだけを通すためです（[設計書 10.3](design/design.md#103-その他の対策)）。

## 9. Discord の Webhook を作り、Secret に登録する

通知（要件 NT-1）の送り先です。実装 11b（通知の送信）の PR を、**マージする前に**行います。

- **Why マージの前なのか**: main に取り込まれると、すぐ本番にデプロイされ、1 分ごとの定期実行が動き始めるからです。Secret が登録されていないと、通知は送られずに、通知の時刻だけが進みます（[設計書 9.3](design/design.md#93-定期実行で送る実装-11b)）。登録する前の通知は、あとから届きません。
- Secret を登録するだけなら、11b のデプロイの前でも、何も起きません（Worker はすでにあります。6 の後）。

### 9.1 Webhook を作る

1. Discord で、通知を受け取りたいサーバーの、チャンネルの設定を開く（チャンネル名の横の歯車）。
   - 自分専用のチャンネルを 1 つ作って使うのをおすすめします。**Why**: 通知だけが流れるので、ほかの話題と混ざらず、通知の音を、そのチャンネルだけで調整できるからです。
2. **連携サービス → ウェブフック → 新しいウェブフック** を選ぶ。
   - 名前は、自由（例: `atara-calendar`）。
   - 「ウェブフックの管理」の権限がないと、「ウェブフック」の項目が出ません（自分のサーバーなら、自分が持っています）。
3. **ウェブフック URL をコピー** を押して、URL を控える。**秘密の値です。Claude にもチャットにも貼らないでください。**
   - 形は `https://discord.com/api/webhooks/<数字>/<文字列>` です（`<文字列>` は、英数字のほかに、`-` や `_` も入ります）。
   - **Why 秘密なのか**: この URL を知っていれば、誰でも、そのチャンネルに投稿できるからです。

### 9.2 Cloudflare の Secret に登録する

7 と同じ画面です。

1. ダッシュボードで **Workers & Pages → atara-calendar → Settings → Variables and Secrets** を開く。
2. **Add → Secret** で、名前 `DISCORD_WEBHOOK_URL`、値に 9.1 の URL を入れて保存する。
   - **種類は必ず Secret にする。** Text（平文の変数）にすると、次のデプロイで消えます（wrangler は、設定ファイルにない変数を消すため）。ダッシュボードにも、URL がそのまま表示されます。
   - **Why Secret にするのか**: URL を知っていれば、誰でも、そのチャンネルに投稿できるので、リポジトリにも、ダッシュボードの平文にも残さないためです（[設計書 10.4](design/design.md#104-秘密情報nf-3)）。

### 9.3 動作を確認する（11b を本番に出した後）

11b のデプロイの後に行います。

1. `https://calendar.ataraman.com` で、予定を 1 つ作る。
   - 時間指定で、開始を、いまから 15 分以上先の時刻にする（例: いまが 10:03 なら、10:30）。
   - 通知は ON のまま、**10 分前**にする（初期値）。
2. 開始の 10 分前（例の場合は 10:20）に、Discord のチャンネルに、次のような通知が届く。届いたら成功です。

   ```
   🔔 10分後: （予定の題名）
   10/27（火）10:30〜11:30
   https://calendar.ataraman.com/day/2026-10-27
   ```

   - 通知は、保存したときに、通知の時刻が過ぎていた回には届きません。開始が近すぎる予定（上の例で、10:25 に保存して、10:30 開始にするなど）は、通知の時刻（10:20）が過ぎているので、届きません。
   - 通知の時刻は、予定を保存したときに決まります（[設計書 9.2](design/design.md#92-保存したときの計算実装-11a)）。通知の時刻の計算が入る前（実装 11a より前）に保存した予定は、保存し直すまで、通知されません。
3. 届かないときは、ダッシュボードの **Workers & Pages → atara-calendar → Logs**（**Observability** という名前の画面もある）を見る。

   | ログの行 | 原因 | 確かめるところ |
   | --- | --- | --- |
   | `DISCORD_WEBHOOK_URL が設定されていないので、通知を送りません` | Secret が登録されていない（または、名前が違う） | 9.2 の名前が `DISCORD_WEBHOOK_URL` か。種類が Secret か（Text にしていると、デプロイで消える） |
   | `Discord への送信に失敗しました（理由: HTTP 404）` | URL が違う、または、Webhook を Discord で削除した | 9.1 で、URL を取り直して、9.2 の値を更新する |
   | `Discord への送信に失敗しました（理由: HTTP 401）`・`HTTP 403` | 同上（URL の途中が欠けている、など） | 同上 |
   | Discord の投稿の回数の制限に当たり、5 秒待っても解けなかった（Webhook は、短い時間に 5 回ほどしか投稿できないと報告されています。ふつうは、前もって待つので、同じ時刻の通知が 6 件以上あっても、このログは出ません） | Discord の投稿の回数の制限に当たった（Webhook は、短い時間に 5 回ほどしか投稿できないと報告されています）。同じ時刻の通知が 6 件以上あるときに起きる | 通知の時刻をずらす（予定ごとの「何分前」を変える）。Discord が返す秒数（最大 5 秒）だけ待って、1 回だけ再送するが、それでも制限が解けないと、その通知は届かない |
   | `実行が 20 秒を過ぎたので、残りの N 行は、次の分に回します`（警告） | Discord の応答が遅く、1 回の実行が長くなった | 対処は要りません。残りの行は、次の分の実行で送られます（10 分を過ぎた行は送られません） |
   | `通知の処理に失敗しました（行の id: …）` | 壊れた行がある。D1 の一時的な失敗でも出る | 同じ行の id で、毎分、出続けるときが、壊れた行です（[設計書 付録 A.3](design/design.md#a3-壊れた行が見つかったとき)）。1〜2 回で消えるなら、D1 の一時的な失敗で、次の分に、自動で拾われます |
   | 届かない。エラーのログの行は出ていない | 通知が送られない決まりに当たっている | 次のどれか。保存したときに、通知の時刻が、すでに過ぎていた（上の注記）。予定の通知が OFF（フォームの通知の欄）。予定のワークスペースを削除した（その予定は、画面にも出ません）。通知の時刻から 10 分以上遅れた（定期実行が止まっていた）。どの場合も、エラーのログは出ません |
   | 上の行の決まりに当たらないのに、届かない | 定期実行が動いていない | ダッシュボードの **Workers & Pages → atara-calendar → Settings → Trigger Events** に、`* * * * *`（Cron Triggers）が出ているか。出ていなければ、デプロイが成功したか（GitHub の Actions）を見る |

   - ログに URL は出ません。送れなかった理由は、HTTP の状態か、例外の名前だけです（[設計書 9.3](design/design.md#93-定期実行で送る実装-11b)）。
   - 通知の時刻に、定期実行が動いても、Discord に送れなかった通知は、あとから送り直されません（再送は、その場で 1 回だけ）。

## 10. あると安心な設定（任意）

- Cloudflare の **SSL/TLS → Edge Certificates** で、**Always Use HTTPS** と **HSTS** を ON にする。
  - **Why**: `http://` で開いたときも必ず暗号化された通信になり、通信の途中での書き換えを防げるからです。
  - Always Use HTTPS と HSTS は、`calendar.ataraman.com` だけでなく `ataraman.com` 全体（ゾーン）の設定です。HSTS の **Include subdomains** と **Preload** は、ほかのサブドメインの事情（`http://` でしか開けないものがないか）を確かめてから ON にしてください。

## 11. スマホの Claude から使う

Worker の `/mcp`（[設計書 13章](design/design.md#13-claude-連携mcp)）を、既存の MCP サーバーポータル（`mcp.ataraman.com`）に足します。ポータルは、すでに claude.ai のコネクタとして足してあるので、claude.ai での作業はありません。設定する値は[設計書 13.2](design/design.md#132-認証と他サイトからのリクエストの確認)に従います。

### 11.1 Access で Managed OAuth を ON にする（`/mcp` の PR をマージする前に）

1. Zero Trust の **Access controls → Applications** で、`atara-calendar`（ドメインが `calendar.ataraman.com`）の **Edit** を開く。
2. **Advanced settings** で **Managed OAuth** を ON にし、次のようにして保存する。
   - **Allowed redirect URIs**: `https://dash.cloudflare.com/<アカウント ID>/one/access-controls/ai-controls/mcp-server/oauth-callback/calendar` だけ（ポータルの管理画面の戻り先。`calendar` は 11.2 で付ける Server ID）。
     - アカウント ID は、Cloudflare のダッシュボードを開いたときの URL（`dash.cloudflare.com/` のすぐ後ろ）で分かります。
     - **Why**: ポータルが、カレンダーにログインしに来るときの戻り先です。入れないと、11.2 のログインが失敗します。
   - **Allow localhost clients**・**Allow loopback clients**: OFF。
     - **Why**: 使わない転送先を許すと、ほかのプログラムが、自分のアカウントでログインを求められるようになるためです。
   - **Access token lifetime**: 既定（15 分）のまま。**Grant session duration**: 1 か月（選べなければ、選べるいちばん長い値）。
     - **Why**: トークンは短く、自動の更新で使い続け、更新のたびに Access がポリシー（メールアドレス 1 つ）を確かめ直します。ログインし直すのは、ブラウザと同じ 1 か月ごとになります。
3. ブラウザのシークレットウィンドウで `https://calendar.ataraman.com` を開き、今までどおり Google のログイン画面が出ることを確かめる。
   - **Why**: Managed OAuth は、ブラウザ以外への応答（転送 → 401）を変えます。画面のログインが変わっていないことを、先に確かめるためです。

### 11.2 ポータルにカレンダーのサーバーを足す（`/mcp` の PR をマージした後）

1. Zero Trust の **Access controls → MCP Portals → MCP servers** で、**Add MCP server** を選ぶ。
   - 名前は `atara-calendar`、**Server ID** は `calendar`、**HTTP URL** は `https://calendar.ataraman.com/mcp`。
   - **OAuth credentials** は **Automatic (recommended)**。
   - **Access policies** は、自分のメールアドレスだけを Allow にする。
2. 画面に dashboard callback URL が出ていれば、11.1 で入れた値と同じかを確かめる（違えば、画面の値に直す）。
3. **Save and connect server** を押し、開いた Google のログインで、自分のアカウントでログインする。状態が **Ready** になるのを待つ。
4. 既存のポータルの **Edit** で、このサーバーを足し、**Require user auth** を OFF にして保存する。
   - **Why**: 使うのは自分だけなので、ポータルのログインだけで使えるようにするためです。ポータルの Access のポリシーが、自分のメールアドレスだけを通していて、サービストークン（Service Auth）の規則がないことを確かめてください。
5. スマホの Claude アプリで、「来週の予定を教えて」と頼み、予定が返ることを確かめる。
- サーバーの状態が **Error** になったら、状態の表示にカーソルを当てて、出た内容（`status_code` など）を教えてください。
- ツールが失敗するときは、Cloudflare の **Workers & Pages → atara-calendar → Logs**（リアルタイムのログ）で、`[mcp]` で始まるログ（断った確認の名前）を見てください。
- サーバーの状態が **Sync required** になったら（Grant session duration が切れたとき）、**MCP servers** でサーバーの三点メニューの **Re-authenticate server** から、ログインし直してください。
