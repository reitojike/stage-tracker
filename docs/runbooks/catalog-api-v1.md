# カタログ読み取り API v1 運用手順（トークン発行・ローテーション・読み取り専用 DB 資格情報）

Issue #1029 に基づく外部エージェント（Muse 等）向け「カタログ読み取り API v1」の認証情報セットアップ、固定 Bearer トークンの発行・無停止ローテーション、緊急失効、および読み取り専用 DB ロール資格情報の更新手順を定義します。

> [!CAUTION]
> 実トークン・DB パスワード・接続文字列の実値は、リポジトリ・Issue・PR・ログ・チャット履歴に一切書き込まないでください。本手順では環境変数名と生成コマンドのみを扱います。

## 対象エンドポイントとセキュリティ境界

すべて `GET` のみ・共有カタログのみ（個人の参加状態・チケット申込予定・個人予定・共有設定は一切含みません）・Production 環境（`VERCEL_ENV === "production"`）限定です。

- `GET /api/v1/catalog/events?from=YYYY-MM-DD&to=YYYY-MM-DD`
- `GET /api/v1/catalog/events/<eventId>`
- `GET /api/v1/catalog/occurrences/<occurrenceId>`
- `GET /api/v1/catalog/import-health`
- `GET /api/v1/catalog/ticket-deadlines`

応答境界:

- Production 以外（Preview / Development / Local）: HTTP `404`（応答ボディ空）
- トークン未指定・形式不正・不一致・サーバー側未設定: HTTP `401`（応答ボディ空）
- DB 権限境界: Route Handler は `catalog_api_reader` ロール専用の接続文字列で Postgres へ接続します。`catalog_api_reader` は `catalog_api.*` ビューの `SELECT` のみを持ち、基底 `public.*` テーブル・個人テーブル・`auth.*` への権限を持たず、セッション既定で `default_transaction_read_only = on` が強制されます。Muse 用の Supabase Auth アカウントや `service_role` キーは作成・配布しません。

### MCP エンドポイント（Issue #1035）

REST v1 と同じ読み取りを MCP ツールとしても公開します。REST v1 の Route Handler と同じ共有処理（`apps/web/src/lib/catalog-api/operations.ts` の入力検証と `queries.ts` の読み取り関数）を呼ぶ薄いラッパーで、MCP 専用の SQL や整形はありません。

- エンドポイント: `https://stage-tracker.com/api/mcp`（Streamable HTTP・ステートレス。`mcp-handler` の `createMcpHandler` を Next.js Route Handler に配置）
- 認証: REST v1 と同じ固定 Bearer トークン（`STAGE_TRACKER_CATALOG_API_TOKEN`、ローテーション中は `STAGE_TRACKER_CATALOG_API_TOKEN_PREVIOUS` も受理）を `Authorization: Bearer <token>` ヘッダーで送ります。トークン検証は REST v1 と同じ判定関数を `withMcpAuth` から呼びます。OAuth・追加の環境変数・別トークンはありません。トークンの発行・ローテーション・緊急失効は下記の REST v1 と同じ手順で、REST と MCP の両方に同時に効きます。
- ツール（すべて読み取り専用・共有カタログのみ）:

  | ツール名                        | 引数                                                                                                        | 対応する REST v1                       |
  | ------------------------------- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------- |
  | `list_catalog_events`           | `from`, `to`（必須、`YYYY-MM-DD`、`from <= to`）                                                            | `GET /api/v1/catalog/events`           |
  | `get_catalog_event`             | `eventId`                                                                                                   | `GET /api/v1/catalog/events/<eventId>` |
  | `get_catalog_occurrence`        | `occurrenceId`                                                                                              | `GET /api/v1/catalog/occurrences/<id>` |
  | `get_import_health`             | なし                                                                                                        | `GET /api/v1/catalog/import-health`    |
  | `list_catalog_ticket_deadlines` | `from`, `to`（任意、`YYYY-MM-DD`）、`includeCanceled`（任意、真偽値・既定 `true`）、`milestoneType`（任意） | `GET /api/v1/catalog/ticket-deadlines` |

- 応答: 成功時はツール結果の text（JSON 文字列）と `structuredContent` に、REST v1 の `200` 応答ボディと同じ JSON（期限の精度 `date` / `datetime` / `window` を含む）が入ります。入力不正・未検出・未設定・読み取り失敗は `isError: true` と REST v1 と同じエラーボディ（`{"error":"invalid_query"}` 等）を返します。

応答境界:

- Production 以外: HTTP `404`（応答ボディ空、REST v1 と同じ）
- トークン未指定・形式不正・不一致・サーバー側未設定: HTTP `401`。`withMcpAuth` による `WWW-Authenticate: Bearer ...` チャレンジと OAuth エラー JSON（`{"error":"invalid_token",...}`）のみで、ツール一覧・カタログデータは一切返さず MCP サーバー処理にも到達しません。チャレンジ内の `resource_metadata`（`/.well-known/oauth-protected-resource`）は提供していません（OAuth は使わず固定トークンのみのため）。
- `src/proxy.ts` のブラウザセッション境界は `/api/mcp` の完全一致のみ通過させます（配下・類似パスはユーザー認証のまま）。

## 使用する環境変数（Vercel Production scope のみ）

すべて **Vercel → stage-tracker → Settings → Environment Variables** の **Production scope のみ** に **Sensitive** として登録します。Preview / Development scope には登録しないでください。

| 変数名                                     | 必須           | 用途                                                                                                         |
| ------------------------------------------ | -------------- | ------------------------------------------------------------------------------------------------------------ |
| `STAGE_TRACKER_CATALOG_API_TOKEN`          | 必須（運用時） | Muse 専用の固定 Bearer トークン（32 文字以上、256-bit 以上の乱数推奨）                                       |
| `STAGE_TRACKER_CATALOG_API_TOKEN_PREVIOUS` | 任意（切替時） | 無停止ローテーション中に旧トークンを一時的に並行受理するための変数。切替完了後は必ず削除する                 |
| `STAGE_TRACKER_CATALOG_API_DATABASE_URL`   | 必須（運用時） | `catalog_api_reader` ロールで接続する Supabase Supavisor Transaction Pooler 接続文字列（`postgresql://...`） |

## 前提条件

1. migration PR（`20261214153000_create_catalog_api_read_only_role_and_views.sql`）が `main` へマージされ、Production DB へ適用済みであること（`docs/runbooks/v2-migration-apply-setup.md` の自動適用または `pnpm run supabase:migrations:drift -- --linked` で pending 0 件を確認）。
2. app PR が `main` へマージされ、Vercel Production へデプロイ済みであること。

---

## 初回セットアップ

### 1. 読み取り専用 DB ロール（`catalog_api_reader`）のログイン有効化と接続文字列設定

migration で作成された `catalog_api_reader` は初期状態で `NOLOGIN` です。初回のみオペレーターが Production DB に対してログイン有効化とパスワード設定を行います。

1. 英数字のみの高強度パスワードを生成します（URI での記号 percent-encode 漏れを防ぐため、`v2-migration-apply-setup.md` と同様に英数字のみを推奨します）。

   ```sh
   node -e "const crypto = require('node:crypto'); console.log(crypto.randomBytes(36).toString('base64url').replace(/[^A-Za-z0-9]/g, '').slice(0, 40));"
   ```

2. Supabase Dashboard の SQL Editor（または Production 向け管理接続）で、生成したパスワードを設定し `LOGIN` を有効化します（`<GENERATED_PASSWORD>` を置き換え、SQL 履歴に保存しないこと）。

   ```sql
   alter role catalog_api_reader with login password '<GENERATED_PASSWORD>';
   ```

3. Supabase Dashboard 右上の **Connect** → **Transaction pooler**（port `6543`）の URI を確認し、ユーザー名を `catalog_api_reader.<project-ref>`、パスワードを `<GENERATED_PASSWORD>` に差し替えた接続文字列を組み立てます。
   - **重要**: `postgres.<project-ref>` ではなく、必ず `catalog_api_reader.<project-ref>` を指定してください。
4. Vercel の **Production scope のみ** に `STAGE_TRACKER_CATALOG_API_DATABASE_URL`（Sensitive）として登録します。

### 2. 固定 Bearer トークンの初回発行

1. オペレーターの手元端末で 256-bit 以上（43 文字 `base64url`）の乱数トークンを生成します。

   ```sh
   node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
   ```

2. 生成した値を Vercel の **Production scope のみ** に `STAGE_TRACKER_CATALOG_API_TOKEN`（Sensitive）として登録します。
3. Vercel Production を再デプロイします（環境変数変更の反映）。
4. 生成したトークンを安全な経路（Muse 側の秘密情報ストア等）へ設定します。Git・Issue・PR・平文ログへ残さないでください。

### 3. 疎通・拒否確認（スモークチェック）

```sh
# 1) トークンなし -> HTTP 401 かつ応答ボディが空であること
curl -sS -D - -o /dev/null https://stage-tracker.com/api/v1/catalog/ticket-deadlines

# 2) 不正トークン -> HTTP 401 かつ応答ボディが空であること
curl -sS -D - -o /dev/null \
  -H "Authorization: Bearer invalid-token-check" \
  https://stage-tracker.com/api/v1/catalog/ticket-deadlines

# 3) 正しいトークン（環境変数経由で渡し、シェル履歴に残さない） -> HTTP 200 JSON かつ個人状態キーが無いこと
#    例: read -rs CATALOG_TOKEN && echo
curl -sS -w "\nHTTP %{http_code}\n" \
  -H "Authorization: Bearer ${CATALOG_TOKEN}" \
  "https://stage-tracker.com/api/v1/catalog/ticket-deadlines"
unset CATALOG_TOKEN
```

MCP エンドポイントも同じトークンで確認します。

```sh
# 4) MCP: 不正トークン -> HTTP 401（ツール一覧を含まないこと）
curl -sS -w "\nHTTP %{http_code}\n" -X POST \
  -H "Authorization: Bearer invalid-token-check" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -H "MCP-Protocol-Version: 2025-06-18" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' \
  https://stage-tracker.com/api/mcp

# 5) MCP: 正しいトークン -> 5 ツール（list_catalog_events / get_catalog_event /
#    get_catalog_occurrence / list_catalog_ticket_deadlines / get_import_health）が返ること
#    例: read -rs CATALOG_TOKEN && echo
curl -sS -X POST \
  -H "Authorization: Bearer ${CATALOG_TOKEN}" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -H "MCP-Protocol-Version: 2025-06-18" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' \
  https://stage-tracker.com/api/mcp
unset CATALOG_TOKEN
```

---

## トークンの定期ローテーション（無停止）

`STAGE_TRACKER_CATALOG_API_TOKEN_PREVIOUS` を使うことで、クライアント側の設定切替中にダウンタイムを出さずローテーションできます。

1. 新しい 256-bit トークンを生成します。

   ```sh
   node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
   ```

2. Vercel の **Production scope のみ** で次を同時に更新します（いずれも Sensitive）:
   - `STAGE_TRACKER_CATALOG_API_TOKEN_PREVIOUS` = 現在運用中の旧トークン
   - `STAGE_TRACKER_CATALOG_API_TOKEN` = 手順 1 で生成した新トークン
3. Vercel Production を再デプロイし、完了を待ちます。
4. Muse 側の設定を新トークンへ更新し、新トークンで `GET /api/v1/catalog/ticket-deadlines` が `200` を返すことを確認します。
5. Vercel Production から `STAGE_TRACKER_CATALOG_API_TOKEN_PREVIOUS` を **削除** し、Production を再デプロイします。
6. 旧トークンが `401`（空ボディ）で拒否され、新トークンが `200` で通ることを確認します。

---

## 漏洩時の緊急失効

トークンの漏洩が疑われる場合は、無停止手順を使わず即時に旧トークンを失効させます。

1. `STAGE_TRACKER_CATALOG_API_TOKEN_PREVIOUS` が残っていれば即時に削除します。
2. 新トークンを生成して `STAGE_TRACKER_CATALOG_API_TOKEN` を直接上書きします（API 自体を一時停止したい場合は `STAGE_TRACKER_CATALOG_API_TOKEN` を削除します。未設定時はすべてのリクエストが `401` 空ボディで fail-closed します）。
3. 即時に Vercel Production を再デプロイします。
4. 旧トークンが `401`（空ボディ）になることを確認してから、Muse 側へ新トークンを再配布します。

---

## 読み取り専用 DB ロール（`catalog_api_reader`）のパスワードローテーション

`STAGE_TRACKER_CATALOG_API_DATABASE_URL` の漏洩や定期更新が必要な場合:

1. 新しい英数字パスワードを生成します（初回セットアップ手順 1 と同じコマンド）。
2. Production DB で `alter role catalog_api_reader with password '<NEW_PASSWORD>';` を実行します。
3. Vercel Production の `STAGE_TRACKER_CATALOG_API_DATABASE_URL` を新パスワードの接続文字列へ更新し、Production を再デプロイします。
4. スモークチェックで `200` を確認します。
5. API の DB 接続を即時遮断したい場合は、Production DB の管理接続（Supabase Dashboard の SQL Editor 等。`catalog_api_reader` 以外のロール）で次の順に実行します。`NOLOGIN` は新規ログインを止めるだけで既存セッションは切断されず、接続プールに残ったセッションが再利用され続けるため、既存セッションの終了まで行わないと即時遮断になりません。
   1. 新規ログインを禁止します。

      ```sql
      alter role catalog_api_reader nologin;
      ```

   2. `catalog_api_reader` の既存セッションをすべて終了します（各行の `terminated` が `true` であること）。

      ```sql
      select pid, pg_terminate_backend(pid) as terminated
      from pg_stat_activity
      where usename = 'catalog_api_reader';
      ```

   3. 既存セッションが残っていないことを確認します（`0` であること。`0` にならない場合は手順 2 を再実行します）。

      ```sql
      select count(*) from pg_stat_activity where usename = 'catalog_api_reader';
      ```

   4. 正しいトークンで `GET /api/v1/catalog/ticket-deadlines` を呼び出し（初回セットアップ「3. 疎通・拒否確認」の 3) と同じ方法）、`200` ではなく `500`（`{"error":"query_failed"}`）で読み取りが拒否されることを確認します。

## 一覧検索と取得期間の上限（#1139）

上記の公演・締切の一覧 GET と対応する MCP ツールは [共通の検索条件](../../specs/011-catalog-classification-filter/spec.md) を受け付けます。例えば `GET /api/v1/catalog/ticket-deadlines?from=2026-01-01&to=2026-01-31&includeClassifications=true` で候補を取得し、次回から `genreKey`、`groupKey`、`keyword`、`updatedSince` で絞れます。MCP の `includeClassifications` は真偽値です。

公演一覧と締切一覧で `from` と `to` の両方を指定し、東京暦で両端を含む日数が 366 日を超える場合は、DB を読まずに `400`（`{"error":"invalid_query"}`）で拒否します。MCP ツールも同じエラーボディを `isError: true` で返します。366 日ちょうどは通常どおり返します。締切で片端だけ、または両端を省略した取得は日数が定まらないため上限の対象外で、従来どおり返します。公演は従来どおり両端必須です。

拒否した要求は警告ログ `Catalog API v1 range exceeded` に操作（`operation`）、要求日数（`days`）、閾値（`maxDays`）だけを出します。検索語や認証情報は出しません。呼び出し側が上限超過で失敗していないかは、このログを検索して確認します。警告がなくても締切の無指定・片端指定の利用有無は判断できません。

## Muse による週次取り込みの確認

`20261221130000_catalog_import_health.sql` 適用後、Muse は[週次実行](official-source-scheduling.md)（土曜 07:00 JST）の後、土曜 08:00 JST を目安に `get_import_health` または `GET /api/v1/catalog/import-health` を呼びます。

- `sources` の各要素は `sourceId`、`displayName`、直近（手動を含む）の `status`、`finishedAt`、`failureClassification`、その run の確認待ち（pending）の `candidateCount` と保留ページの `heldPageCount`、全履歴の `hasStaleRunning` を返します。未実行は状態・時刻・分類が null、件数は 0 です。取り込み元の追加時はビューの ID・表示名一覧も更新します。
- `status` が `failed` または `hasStaleRunning` が true なら、Muse は本人に取り込み元、状態、完了時刻、分類、件数、リース異常の有無を知らせます。取得失敗は確認不能として知らせます。詳細は管理画面で確認します。
- リース期限切れまたは解放済み（期限が NULL）の running は、後続 run が成功しても残っている間は検出します。一時障害のステップリトライ最終超過時は、#1136 以降 run を一時的な分類の `failed` で確定するため、解放済み running は Workflow 自体の停止や失敗記録の失敗などの異常時にだけ残ります。再試行の合間にも解放され得るため、通知だけで失敗確定や自動再実行はしません。
