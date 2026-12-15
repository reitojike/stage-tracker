# Google カレンダー登録の運用手順（サービスアカウント・カレンダー共有・カレンダー ID 登録）

[Spec 014](../../specs/014-attendance-google-calendar-registration/spec.md)（「参加する」操作による
Google カレンダーへの一回登録）の書き込み経路を使えるようにするための operator 手順です。
対象は次の 4 つです（Issue #1030）。

1. 書き込みに使う Google サービスアカウントの用意
2. 利用者ごとの専用カレンダーのサービスアカウントへの共有
3. サービスアカウント鍵の環境変数設定
4. operator script による利用者ごとのカレンダー ID 登録

「参加する」押下時の登録処理そのもの（Google Calendar API の呼び出し）は別 Issue の範囲です。

> [!CAUTION]
> サービスアカウント鍵（JSON）・実在利用者のメールアドレス・実在のカレンダー ID を、
> リポジトリ・Issue・PR・ログ・チャット履歴に書き込まないでください。本手順では
> 変数名・コマンド・プレースホルダーだけを扱います。

## 境界

- 書き込みは stage-tracker のサービスアカウント 1 つで行い、利用者は自分用の専用カレンダーを
  そのアカウントへ共有します。利用者ごとの OAuth 認可、ICS 購読は使いません（GCR-018 / GCR-019）。
- 利用者ごとの登録先カレンダー ID は operator が `public.google_calendar_targets` に登録します。
  利用者が画面から登録・変更する経路はありません（GCR-018）。書き込めるのは `service_role` だけで、
  `authenticated` は本人の行だけを読めます。
- `public.google_calendar_targets` が持つのは「利用者 → 専用カレンダー ID」の対応だけです。
  同期状態・登録履歴・登録済み予定との対応付け・失敗状態は stage-tracker に持ちません
  （GCR-003 / GCR-016）。未登録の利用者には登録を実行せず、その旨をその場の操作結果として返します（GCR-020）。
- サービスアカウント鍵は `STAGE_TRACKER_GOOGLE_CALENDAR_SERVICE_ACCOUNT_KEY` として
  Vercel Production にだけ置き、`apps/web/src/lib/google-calendar/privileged/` の
  `server-only` module だけが読みます。ESLint の境界
  （`apps/web/eslint/google-calendar-boundary.mjs`）が、通常の画面コードからの import と
  変数参照を拒否します（[runtime-stack](../architecture/runtime-stack.md#environment-variables-の所有境界)）。

## 1. サービスアカウントの用意（初回のみ）

1. Google Cloud Console で stage-tracker 用のプロジェクトを選び、**Google Calendar API** を有効化します。
2. **IAM と管理 → サービス アカウント** でサービスアカウントを作成します。プロジェクトの IAM ロールは
   付与しません（カレンダーへの権限は各利用者の共有設定だけで与えます）。
3. ドメイン全体の委任（Domain-Wide Delegation）は設定しません。予定に参加者（attendees）を
   含めないため不要です（GCR-011）。
4. 作成したサービスアカウントの **鍵 → 鍵を追加 → 新しい鍵を作成 → JSON** で鍵を発行します。
   ダウンロードした JSON は次の手順 3 で使い、使い終わったら端末から削除します。
5. サービスアカウントのメールアドレス（`<name>@<project>.iam.gserviceaccount.com`）を控えます。
   利用者に共有先として伝えるのはこのアドレスだけです。

書き込みに必要な OAuth スコープは `https://www.googleapis.com/auth/calendar.events`
（または `https://www.googleapis.com/auth/calendar`）です。

## 2. 利用者の専用カレンダーの共有（利用者ごと）

利用者本人に次を依頼します。

1. Google カレンダーで stage-tracker 登録用の **新しいカレンダー**（専用カレンダー）を作成する。
   既存のメインカレンダー（Gmail アドレスのカレンダー）は使わない。
2. 専用カレンダーの **設定と共有 → 特定のユーザーまたはグループと共有する** に、手順 1-5 の
   サービスアカウントのアドレスを追加し、権限を **予定の変更**（Make changes to events）にする。
3. 同じ設定画面の **カレンダーの統合 → カレンダー ID**（`...@group.calendar.google.com`）を
   operator へ伝える。

共有されたカレンダーは、サービスアカウント側の `CalendarList` に自動では追加されません。
登録処理はカレンダー ID を直接指定して書き込むため、`CalendarList` への追加は前提にしません。

## 3. 環境変数の設定（初回・鍵の更新時）

1. Vercel → stage-tracker → **Settings → Environment Variables** で、
   `STAGE_TRACKER_GOOGLE_CALENDAR_SERVICE_ACCOUNT_KEY` を **Production scope のみ**・**Sensitive** として登録します。
   値は手順 1-4 の鍵 JSON の内容をそのまま貼り付けます（`private_key` の改行は JSON 内の `\n` のまま）。
   Preview / Development scope には登録しません。`NEXT_PUBLIC_` は付けません。
2. Vercel Production を再デプロイします（環境変数変更の反映）。
3. 鍵は 1 変数に JSON ごと入れます。サービスアカウントのアドレスと秘密鍵を別々の変数に分けないため、
   鍵の更新時に片方だけ古いまま残る不整合が起きません。

未設定のとき、または値が JSON でない・`type` が `service_account` でない・`client_email` が
サービスアカウントのアドレスでない・`private_key` が PEM 秘密鍵として読めないときは、
資格情報の取得が失敗し、Google カレンダーへは到達しません（fail-closed）。エラーメッセージに鍵の内容は出ません。

### 鍵の更新・失効

1. Google Cloud Console で同じサービスアカウントに新しい JSON 鍵を発行します。
2. Vercel の `STAGE_TRACKER_GOOGLE_CALENDAR_SERVICE_ACCOUNT_KEY` を新しい値に置き換え、再デプロイします。
3. 再デプロイ後、Google Cloud Console で古い鍵を削除します。
   漏洩が疑われる場合は、先に古い鍵を削除してから 1–2 を行います（その間の登録は 401 で失敗します）。

サービスアカウント自体（アドレス）を作り直した場合は、全利用者に共有先の変更（手順 2）を依頼する必要があります。

## 4. カレンダー ID の登録（利用者ごと）

前提: 利用者のアカウントが provision 済みであること（`node scripts/provision-user.mjs <email>`）、
および PR 1 の migration（`public.google_calendar_targets`）が対象環境に適用済みであること。

```sh
# 登録・更新（同じ利用者に再実行するとカレンダー ID を置き換える upsert）
pnpm run calendar:register-target -- <email> <calendar-id> --remote

# 登録の削除（未登録状態に戻す）
pnpm run calendar:register-target -- <email> --remove --remote
```

- `--remote` を付けない場合はローカルの Supabase（`supabase start`）が対象です。
- `--remote` には、コマンド実行中だけ operator の shell で
  `STAGE_TRACKER_REMOTE_SUPABASE_URL` と `STAGE_TRACKER_REMOTE_SERVICE_ROLE_KEY` を export します
  （[`scripts/lib/adminTarget.mjs`](../../scripts/lib/adminTarget.mjs)、
  [runtime-stack](../architecture/runtime-stack.md#environment-variables-の所有境界)）。
- カレンダー ID は専用カレンダーの ID（`...@group.calendar.google.com`）だけを受け付けます。
  Gmail アドレス（メインカレンダー）やカレンダーの URL を渡すと、登録せずに終了します。
- メールアドレスに対応するアカウントがない場合は、登録せずに終了します。
- 登録されるのは `user_id` と `calendar_id` だけです。登録の記録や同期用の情報は残りません。

## 5. 初回疎通確認（未確認事項の確認）

個人の Google アカウント（`@gmail.com`）からサービスアカウント宛に専用カレンダーを共有し、
ドメイン全体の委任なし・`CalendarList` への追加なしで予定を書き込めること自体は、
Google 公式ドキュメントに個人アカウント向けの手順として明示がなく **未確認** です。
登録処理の実装後、最初の利用者（検証用アカウント）で次を確認し、結果を Issue に記録してください。

1. 手順 2 で共有した専用カレンダーへ、登録処理から予定が 1 件作成されること。
2. 共有を解除した状態で登録すると 404 になること。
3. 共有権限を「閲覧のみ」へ下げた状態で登録したときのエラー（下表の未確認項目）。

## 外部仕様の確認結果（2026-12-15 確認）

Google 公式ドキュメント等の一次情報で確認した内容です（Issue #1030）。

### Google Calendar API のエラー

| 状況                                                                    | 応答                                                                                                                                            | 出典                                                                                    |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| 未共有・共有解除・存在しない `calendarId`（アクセス権のないカレンダー） | **404 Not Found**（`reason: "notFound"`）                                                                                                       | [Handle API errors](https://developers.google.com/workspace/calendar/api/guides/errors) |
| 認証情報不正・トークン失効（鍵の設定誤り・鍵の削除等）                  | **401 Unauthorized**（`reason: "authError"`, `Invalid Credentials`）                                                                            | 同上                                                                                    |
| レート制限・クォータ超過                                                | **403** または **429**（`domain: "usageLimits"`, `rateLimitExceeded` / `userRateLimitExceeded` / `quotaExceeded`）                              | 同上                                                                                    |
| 共有は残っているが権限が「閲覧のみ」に下げられた状態での書き込み        | **未確認**（実運用報告では 403 `requiredAccessLevel` が知られるが、公式のエラー表に記載なし）。403 / 404 の両方を共有・権限異常の候補として扱う | 実機で確認が必要                                                                        |

### 共有とサービスアカウント

- Google カレンダーは、所有するカレンダーを特定のメールアドレスへ「予定の変更」等の権限で共有できます。
  Google Workspace では管理者が外部共有を制限できる一方、個人アカウントでの共有禁止の記載はありません
  （[カレンダーを共有する](https://support.google.com/calendar/answer/37082?hl=ja)）。
- Calendar API の ACL では `scope.type = "user"` のアドレスに `writer` / `writerWithoutPrivateAccess` /
  `owner` を付与できます。共有されたカレンダーは相手の `CalendarList` に自動追加されません
  （[Calendar sharing](https://developers.google.com/workspace/calendar/api/concepts/sharing)、
  [Acl](https://developers.google.com/workspace/calendar/api/v3/reference/acl)）。
- サービスアカウントは固有のアドレスと鍵ペアを持ち、アプリ自身として Google API を呼べます。
  ドメイン全体の委任は Google Workspace 管理者向けの機能です
  （[Using OAuth 2.0 for Server to Server Applications](https://developers.google.com/identity/protocols/oauth2/service-account)）。
- `Events: insert` で `attendees[]` を設定するにはドメイン全体の委任が必要ですが、登録する予定は
  参加者・招待情報を含めないため（GCR-011）、この制約には当たりません
  （[Events: insert](https://developers.google.com/workspace/calendar/api/v3/reference/events/insert)、
  [Choose Google Calendar API scopes](https://developers.google.com/workspace/calendar/api/auth)）。
- **未確認**: 個人 Google アカウントから `*.iam.gserviceaccount.com` 宛に専用カレンダーを共有し、
  委任なし・`CalendarList` 追加なしで `events.insert` が成功すること。手順 5 の初回疎通確認で確かめます。
