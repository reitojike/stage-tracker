# Production ランタイム構成

Canonical context: Issue #66。このドキュメントは新しいアーキテクチャの設計では
なく、現時点で実際に構築・運用されている実環境の記録です。実装の source of
truth は依然としてこのリポジトリ（migrations / route handler / config.toml）
であり、Dashboard 上の手動設定はここに記録した範囲でのみ効力を持ちます。

関連する既存ドキュメント:

- [docs/runbooks/gate-a-remote-environment.md](../runbooks/gate-a-remote-environment.md)
  — Gate A（2 ユーザー dogfood）環境の provisioning 手順書。本ドキュメントとの
  差分は「Local / CI / Remote 環境との差分」節と「既知の記載ずれ」節を参照。
- [docs/architecture/authentication.md](authentication.md) — Magic Link
  認証フローの詳細。

## 利用サービス一覧と責務

| サービス       | 責務                                                                                                                                              |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Vercel**     | Next.js アプリケーションのホスティング、Production domain routing、Environment Variables の配布、official ingestion Workflow の durable execution |
| **Cloudflare** | `stage-tracker.com` の Registrar（ドメイン取得）と DNS 管理、Resend 送信用の SPF/DKIM/DMARC レコード                                              |
| **Supabase**   | Authentication（Magic Link / Passkey）、Postgres Database、RLS by migration                                                                       |
| **Resend**     | Supabase Auth のメール配送用 SMTP provider                                                                                                        |
| **GitHub**     | Source control、Issue/PR ワークフロー、CI（`verify.yml`）                                                                                         |

## Production 構成図

```mermaid
flowchart LR
    subgraph User["ブラウザ"]
        Browser
    end

    subgraph CF["Cloudflare"]
        DNS["DNS\n(stage-tracker.com\nSPF/DKIM/DMARC)"]
    end

    subgraph Vercel["Vercel (Hobby plan)"]
        App["Next.js 16 App Router\n(main ブランチを auto-deploy)"]
        Workflow["Vercel Workflow\nofficial import review/apply"]
    end

    subgraph Supabase["Supabase (hosted project)"]
        Auth["Auth\n(Magic Link / GoTrue)"]
        DB["Postgres + RLS"]
    end

    Resend["Resend\n(SMTP provider)"]

    Browser -->|"https://stage-tracker.com"| DNS
    DNS -->|CNAME/A| App
    App -->|"NEXT_PUBLIC_SUPABASE_URL\nNEXT_PUBLIC_SUPABASE_ANON_KEY"| Auth
    App --> DB
    App -->|"authenticated catalog creator\nmanual shadow trigger"| Workflow
    Workflow -->|"dedicated sb_secret_ key\nstaging + approved apply"| DB
    Auth -->|"custom SMTP"| Resend
    Resend -->|"magic link mail"| Browser
    Auth -. RLS 適用 .-> DB
```

- `stage-tracker.com`（サブドメインではなくルートドメイン）が Vercel の
  Production domain です。Cloudflare 側でこのドメインを取得・DNS 管理し、
  Vercel プロジェクトへ向けています。
- GitHub Actions（`verify.yml`）は Production の
  deploy パイプラインには関与しません。Vercel が `main` への push を検知して
  auto-deploy する構成であり、CI は「PR の merge 前検証」の役割に閉じています
  （詳細は「デプロイ・実行経路」節）。
- `.github/workflows/apply-migrations.yml`（Issue #387、PO 判断 D1 = D）は
  `main` への push を検知して Production migration を自動適用しますが、これも
  deploy パイプラインではありません。deploy を起動も抑止もせず、Vercel の
  auto-deploy とは独立に動きます（詳細は「migration pre-merge ordering
  fence」節）。

## デプロイ・実行経路

1. PR が `main` へ merge される（repository の review / merge policy に従う
   通常の PR フロー）。
2. Vercel が `main` の push を検知し、Production ビルドを自動実行・デプロイ
   します。`main` 以外の branch push は `apps/web/vercel.json` の
   `git.deploymentEnabled` により Git-triggered deployment を作成しません。
   Vercel 側の deploy を起動する専用の GitHub Actions ステップは存在しません。
3. スキーマ変更を伴う PR の場合、`main` への push を検知した
   `.github/workflows/apply-migrations.yml`（Issue #387、PO 判断 D1 = D）が
   `supabase db push` を自動実行し、Supabase 側へ migration を適用します。
   operator が手元で `supabase login` / `supabase link` / `db push` を実行する
   運用は不要になりました（旧運用は「Local / CI / Remote 環境との差分」参照）。
   Artifact Sequencing Fence（`scripts/lib/artifactSequencingFence.mjs`）が
   migration と app code の**同一 PR 同居**を拒否しているため、「この PR
   自身のコードが、まだ Production に無い schema を必要とする」状態は
   単一 PR の中ではもう作れません。**ただし PR をまたぐ merge 順序までは
   保証しません**（経緯: Issue #387）。新しい build が直ちに参照する migration を分離した場合、
   その migration PR が app code PR より先に merge・適用済みであることを、
   app code PR の reviewer が確認する運用は引き続き必要です
   （Issue #121/#124/#125 の事故と同じ code → schema 方向）。
   - 逆方向（schema → code）は ordering fence が問います。**この
     migration 自体が、既に deploy されているコードの挙動を変えるか。**
     変えないなら（新規 nullable column の追加等）、適用が deploy の
     前後どちらでも安全です。下記の ordering fence ではこれを `additive`
     と呼びます。
   - 変えるなら（DB が出す値の変更・既存 reader が読む列や制約の変更等）、
     その値を理解できる runtime 変更が **Production へ deploy 済み**で
     なければなりません。**merge だけでは不十分です** — Vercel の deploy
     は非同期で、merge 直後は build 中・待機中・失敗のいずれもあり得ます。
     下記の ordering fence ではこれを `runtime-first-required` と呼びます
     （経緯: Issue #393）。

`docs/runbooks/gate-a-remote-environment.md` の「Deploy / update」節が、この
判断基準の canonical な記述です。

### main-only Git deployment と merge-ready contract（Issue #583）

Node.jsはrepo rootとVercel Root Directoryである`apps/web`の`package.json`で
`engines.node: "26.x"`を明示します。Vercelはproject rootのpackage指定でDashboardの
Node.js Versionを上書きするため、Dashboardが24.xでも本指定のdeploymentは26系を
選択します。CIとローカル検証も26系を使用します。Root Directoryやアクセス設定は
変更しません。反映確認と復帰手順は[`Node runtime upgrade`](../runbooks/node-runtime-upgrade.md)を参照してください。

Vercel Project はこの repository に接続され、Production Branch は `main`、
Root Directory は `apps/web` です。Vercel の project root に置く設定として
`apps/web/vercel.json` の `git.deploymentEnabled` を使用します。`**: false`
で non-main branch を抑止し、`main: true` を重ねます。Vercel の minimatch
ルールは複数 match 時に 1 つでも `true` なら deployment するため、`main` の
Production auto-deployだけが維持されます。

non-main branch の push では、GitHub CI と Codex review は従来どおり実行され、
Vercel Preview Deployment は意図的に作成されません。したがって non-main PR
head に Vercel commit status が存在しないことは expected state であり、
blocker ではありません。merge-ready は次の repository evidence で判定します。

- base が fresh で mergeable であること
- `Verify / Code`、`Verify / Build`、`Verify / Database`、`Verify / E2E`、
  `Verify / Migration Ordering Fence` が green であること
- current exact-head の Codex review が clean であること
- unresolved review threads が 0 であること

GitHub Verify / Build が引き続き pre-merge の deterministic build verification
を担います。Vercel Production deployment は `main` push 後に作成される外部
evidence であり、Production failure は正常扱いしません。Preview を作らない
trade-offとして、Vercel 固有の environment/config failure が pre-merge では
なく Production deployment 後に初めて見つかる可能性があります。その場合は
Production deployment evidence を確認し、必要に応じて correction / rollback
を行います。

Issue #394 の Preview build / isolation evidence は historical evidence として
保持します。今回の main-only contract は Preview verification を再構築する
ものではありません。migration ordering fence が明示的に Production へ
deploy 済みの runtime evidence を要求する場合の判断は、#387 / #393 の
separate migration contract として引き続き有効です。

### migration pre-merge ordering fence（Issue #131、語彙は #393 で改訂）

Issue #121 / #124 / #125 は、当時の判断（`schema-first-required` /
`post-deploy-safe`。code → schema 方向: この PR のコードが新しい schema を
必要とするか）自体は正しく認識されていたにもかかわらず、3 件連続で
Production migration 適用が Vercel デプロイより後回しになった（詳細は
Issue #131 の Context 参照）。human memory だけに依存した手順では
recurring failure になったため、次の 2 段構えの deterministic fence を
追加した。

その後 Issue #387（PO 判断 D1 = D）で Artifact Sequencing Fence が
migration と app code の**同一 PR** 同居を拒否するようになった。これは
code → schema 方向の事故を単一 PR 内では防ぐが、**PR をまたぐ merge 順序は
保証しない**（経緯: Issue #387）。
PO 判断 D 自身が、この機械的な gate を作らないという判断である）。
一方 PR #389 は逆方向（schema → code: migration 自体が既存 deploy 済み
コードを壊す）で実際に P1 を出した（経緯: Issue #393）。
**当時の語彙にこの方向を表す言葉が無かった**ため、Issue #393 で語彙を
schema → code 方向へ置き換えた。code → schema 方向の判断は、この fence の
marker ではなく、依然として reviewer の運用規律が担う。

1. **CI merge-fence（`Verify / Migration Ordering Fence` job、
   `.github/workflows/verify.yml`）**:
   `scripts/check-migration-ordering-fence.mjs`。`supabase/migrations/**.sql`
   を追加する PR は、PR 本文に次のどちらかの marker が無ければ fail する。

   ```text
   Migration ordering: additive
   Migration ordering: runtime-first-required
   ```

   `additive` は「既存の deploy 済みコードの挙動を変えない」宣言（新規
   nullable column 等）。`runtime-first-required` は「DB が出す値・既存
   reader が読む列や制約を変える」宣言で、さらに次の marker も必須とする
   （テンプレートは `.github/pull_request_template.md` を参照）。

   ```text
   Runtime dependency deployed: <evidence>
   ```

   このマーカーは「merge した」ではなく「**Production への deploy が完了
   した**」ことの evidence を要求します。Vercel の deploy は merge に対し
   非同期であり、merge 直後は build 中・待機中・失敗のいずれもあり得ます。
   この job は Production 認証情報を一切必要とせず（PR 本文と `git diff`
   だけを見る）、宣言した runtime 依存が実際に deploy 済みかを検証
   できない — 検証できるのは「その判断が PR evidence として記録されて
   いるか」だけである。判断の正しさは reviewer が担う
   （経緯: Issue #393）。
   `SUPABASE_DB_URL` を下記 3 の workflow 専用の CI secret として追加した
   Issue #387 の判断は、この job（`Verify / Migration Ordering Fence`）
   自体には影響しない。

2. **operator-facing read-only drift check
   （`scripts/check-migration-drift.mjs`）**: `supabase migration list
--linked` を wrap し、repository の migration file と Production へ
   適用済みの migration を比較する。

   ```text
   pnpm run supabase:migrations:drift -- --linked
   ```

   pending（repository にはあるが Production 未適用）・unexpected
   remote-only（Production にはあるが repository に対応 file がない）の
   いずれかがあれば non-zero で fail する。認証・接続に失敗した場合も
   synced とはみなさず、`UNKNOWN`（exit code 2）として fail する — この
   スクリプト自体は CI からは実行しない、operator が
   `supabase link --project-ref <ref>` 済みの shell から明示的に実行する
   コマンドである（`docs/runbooks/gate-a-remote-environment.md`
   「Deploy / update」参照）。下記 3 の自動適用 workflow は、この
   operator-facing スクリプトを呼ばず、`scripts/lib/migrationDrift.mjs` を
   共有しつつ別経路（`scripts/apply-pending-migrations.mjs`）で同じ
   classify を行う。

3. **Production migration の自動適用（`.github/workflows/apply-migrations.yml`、
   Issue #387、PO 判断 D1 = D）**: `main` への push（および
   `workflow_dispatch`）を検知し、`scripts/apply-pending-migrations.mjs` が
   `supabase migration list --db-url` → 分類 → `supabase db push --db-url
--include-all --skip-vault --yes` を実行する。`SUPABASE_DB_URL` は
   `production` environment の Environment secret で、Deployment branches が
   `main` に限定される（`docs/runbooks/v2-migration-apply-setup.md`）。
   pending 以外（remote-only / unknown）を検知した場合は書き込まずに stop
   し、適用後も同じ classify 経路で `skip` を再確認する（詳細は runbook と
   Issue #393 に記録された経緯。deploy の起動・抑止には一切関与せず、
   Vercel の Git auto-deploy とは独立に動く。

## Environment Variables の所有境界

| 変数                                                                          | 所有者 / 設定場所                                                                         | 用途                                                                                                                                                                                                                            |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`                                                    | Vercel Production / Preview Environment Variables                                         | ブラウザ/サーバー双方で読まれる公開値（[apps/web/src/env.ts](../../apps/web/src/env.ts)）                                                                                                                                       |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY`                                               | Vercel Production / Preview Environment Variables                                         | 同上。anon key であり service role key ではない                                                                                                                                                                                 |
| `STAGE_TRACKER_INGESTION_SUPABASE_SECRET_KEY`                                 | Vercel **Production only** Sensitive Environment Variable                                 | official ingestion Workflow 専用の dedicated `sb_secret_...`。staging run/candidate と、承認済み candidate の catalog apply にだけ使い、通常の Route / Server Action / Server Component からは import boundary で到達不能にする |
| `JEV_API_KEY`                                                                 | Vercel **Production only** Sensitive Environment Variable                                 | official ingestion の ambiguous Event alignment 専用。optionalであり、未設定・provider failure・low confidenceは identity review blockへfail-closedする                                                                         |
| `STAGE_TRACKER_GOOGLE_CALENDAR_SERVICE_ACCOUNT_KEY`                           | Vercel **Production only** Sensitive Environment Variable                                 | Spec 014 の Google カレンダー登録専用のサービスアカウント鍵 JSON。`src/lib/google-calendar/privileged/**` の `server-only` module だけが読み、通常の app surface からは import / 変数参照の境界で到達不能にする                 |
| Supabase Auth SMTP 資格情報（Resend）                                         | Supabase Dashboard → Authentication → SMTP Settings                                       | アプリコードにもVercelにも存在しない。Dashboard にのみ入力                                                                                                                                                                      |
| `STAGE_TRACKER_REMOTE_SUPABASE_URL` / `STAGE_TRACKER_REMOTE_SERVICE_ROLE_KEY` | オペレーターの shell（コマンド実行時のみ export）                                         | `scripts/provision-user.mjs` / `scripts/grant-catalog-creator.mjs` / `scripts/register-google-calendar-target.mjs` からの remote 操作専用。恒久的な保存場所を持たない                                                           |
| `SUPABASE_DB_URL`                                                             | GitHub `production` environment の Environment secret（Deployment branches: `main` のみ） | `.github/workflows/apply-migrations.yml` 専用。Postgres 接続文字列で `--db-url` の到達範囲はその 1 データベースに限られる。Personal Access Token や service-role key ではない                                                   |

- `NEXT_PUBLIC_*` プレフィックスの 2 変数だけが browser bundle へ渡る
  Supabase client 値です（[apps/web/src/env.ts](../../apps/web/src/env.ts)）。
  どちらも public であることを前提に設計されています。
- `STAGE_TRACKER_INGESTION_SUPABASE_SECRET_KEY` は browser bundle に含めず、
  Vercel Production scope の Sensitive Environment Variable としてだけ設定します。
  `src/workflows/official-import/privileged/**` の `server-only` client が唯一の
  consumer です。ESLint architecture rule は通常の app surface から当該 module
  への static / dynamic import を拒否します。CI/build/Preview はこの secret が
  無い状態で成立し、実行時だけ fail-closed します。
- `JEV_API_KEY` も browser bundle と通常 app surface から隔離します。Jevへ渡すのは
  title、date/time、venue、known group、bounded candidate ID のcompact factsだけで、
  raw source bodyやcredentialは渡しません。Jevはsource key、日時、permission、applyを
  決めるauthorityではありません。
- `FIRECRAWL_API_KEY` は宝塚友の会 PDF canary の v2 `/parse` 呼び出しだけに使い、
  browser bundle と HTML adapters から隔離します。未設定時は当該 provider が
  fail-closed し、PDF source policy を自動的に approved へ変更しません。
- `STAGE_TRACKER_GOOGLE_CALENDAR_SERVICE_ACCOUNT_KEY` は browser bundle に含めず、
  Vercel Production scope の Sensitive Environment Variable としてだけ設定します。
  `src/lib/google-calendar/privileged/**` の `server-only` module が唯一の
  consumer で、ESLint architecture rule（`apps/web/eslint/google-calendar-boundary.mjs`）が
  `src/lib/google-calendar/**` の外からの static / dynamic import・re-export と、
  privileged の外での当該変数名の参照を拒否します。未設定・不正な鍵は実行時に
  fail-closed します。利用者ごとの登録先カレンダー ID は `public.google_calendar_targets`
  に operator が登録します（[runbook](../runbooks/google-calendar-registration.md)）。
- operator shell 用の `STAGE_TRACKER_REMOTE_SERVICE_ROLE_KEY` は従来どおり
  Vercel に設定しません。Workflow 専用 key と operator script 用 key を共有しません。
- Resend の API キー / SMTP 資格情報は Supabase Dashboard の Auth → SMTP
  設定にのみ存在し、このリポジトリにもVercelにも存在しません。

## Official import Workflow, review, and apply boundary（Issues #629, #630, #632, #633）

- Vercel / Next.js の current stable path として `workflow@5.2.0` を固定し、
  `withWorkflow` と `"use workflow"` / `"use step"` を使用します。手動起動の
  shadow ingestion と承認済み candidate apply を durable に実行します。Cron は
  P8 の責務であり、ここには含めません。
- `POST /api/official-import/shadow` は認証済み designated catalog creator が
  code-owned Source Registry の `sourceId` だけを指定できる manual trigger です。
  URL input は受け付けず、policy hold / disabled source も起動できません。
- source adapter は fetch と parse/extract を同一 durable step 内で完了します。
  raw HTML、HTTP body、PDF bytes/text、DOM snapshot、provider response、Jev prompt
  は step output にしません。durable output は run id、source id、status、件数、
  failure classification の compact representation のみです。
- `packages/official-import` の candidate factory が Event / TicketOpportunity proposal
  を既知の normalized field から再構成し、`candidate_kind + proposal_version`、
  `EvidenceLocator`、`JevDecisionEvidence`、`PlanSummary` の exact boundary を所有します。
  staging repository は factory output の typed batch commit method だけを公開し、
  arbitrary proposal / evidence / Jev / plan JSON は受け付けません。
- Workflow step ID から安定した staging run UUID、step ID と attempt 番号から
  attempt token を導出し、retry は同じ run を再利用しつつ別の所有者として動作します。
  専用 RPC が run row を lock して attempt に 5 分の lease を付与し、現在の所有者だけが
  completion / failure を確定できます。競合 attempt は lease より後まで backoff し、
  古い attempt は lease 切れや所有権移譲後に候補を commit できません。全draftを検証・
  planしてから、locked run の候補全置換、typed batch INSERT、identity-review block、
  run completion を専用 RPC の 1 transaction で commit します。completed run は既存件数を
  再利用します。candidate の review は親runが `completed` の場合だけ許可し、
  interrupted / failed runをreview queueへ公開しません。
- source fetch と provider unavailable は attempt の所有権を解放し、raw response や
  exception detail を durable output / log に含めず compact failure classification だけを
  Workflow retry に渡します。parse、validation、unexpected failure は現在の所有者だけが
  terminal failure として記録します。failure 記録時に所有権を失っていた場合は terminal
  state を上書きせず、現在の attempt または次の retry が確定済み state を読み直します。
- 歌舞伎sourceは、個別詳細ページの厳密な日程解析だけが失敗した場合、そのページを
  候補から除外してURL・公式ID・作品名・日付範囲・定型理由コードをheld reportへ記録します。
  同じ開演回の既存終演時刻が今回の公式情報から消えた場合も、その公演の候補を作らず
  別の定型理由コードで報告し、既存の時刻は自動削除しません。
  検証済みの兄弟ページの候補とheld reportは、所有権を確認した単一DB transactionで
  完了します。index全体、HTTP/provider、所有権、候補検証の失敗は従来どおりrun全体を
  fail-closedにします。報告は指定creatorに限って見せ、raw本文・解析エラー文は保存しません。
- P4 の Event canary は宝塚公式、歌舞伎美人、SKIYAKI calendar（CYNHN）を
  source-family extractorとして実装します。取得方式とextractor familyはregistryで
  分離し、MEME TOKYO / ARCANA PROJECTは同じSKIYAKI extractorを再利用できます。
  exact official `source_key`、documented deterministic cross-source evidence、bounded
  candidate retrievalの順で解決し、なお曖昧な場合だけoptional Jevを呼びます。
  manual `source_key = null` のpossible duplicate、Jev unavailable / low confidenceは
  `blocked_for_identity_review`となり、secondary source identityのattachやauto-mergeは
  行いません。P4もstaging candidate生成だけで、catalog apply / Cron / review UIは
  それぞれP7 / P8 / P6の責務です。未実装 extractor の run は従来どおり
  `provider_unavailable`としてretryされます。
- P5 の Ticket canary は松竹の east / west 販売日程 HTML を bounded native fetch
  と source-specific table parser で読み、販売行の公式 label をそのまま
  `displayName` として保持します。時刻の無い日付に時刻を補わず、明記された
  1 時点は `datetime`、同日中の開始・終了時刻は `window`、それ以外は
  `date` として扱います。各 draft は title / venue / 公演期間で bounded Event
  candidates を検索し、exact source identity、title + venue + exact range の一意一致、
  ambiguous 時だけ Jev の順で解決します。解決済みの場合だけ durable proposal の
  `eventSourceKey` を catalog の current source key に置き換え、未解決・manual identity・
  low confidence は identity review block にします。designated catalog creator が既存 Event
  を明示的に確認した場合は、manual `source_key = null` の Event も Event ID で紐づけます。
  この判断は Ticket source identity と Event ID の binding に保存し、後続取得で再利用します。
  source key の無い Event に仮の source key は付けません。初回の手動判断だけでは既存
  Opportunity の未確認更新を反映せず、後続の差分は通常の review / apply を通します。
- 2026-09-22 の bounded live shadow check では、raw pageを保存せず同じ parserを公式
  east / west URLへ適用し、HTTP 200 / `text/html` からそれぞれ 34 / 16 の販売行を
  抽出しました。全 50 行に source date があり、この時点の precision はすべて `date`、
  導出した 50 source keys も全件一意でした。fixtureは synthetic shapeだけをrepositoryへ
  置き、live bodyは保持していません。
- `/catalog/imports` は authenticated designated catalog creator だけが利用できる
  review / apply queue です。通常の user-scoped Supabase client と staging RLS を使い、completed
  run の未判断 candidate と未反映の approved candidate を読みます。proposal、現在の
  対象、plan diff、evidence locator、deterministic / Jev 補助結果を表示しますが、raw source
  body と provider secret は扱いません。Jev は参考情報と明記し、identity blocked candidate
  には通常の承認操作を出しません。Ticket は確認者が既存 Event ID を指定した場合だけ
  guarded binding RPC で紐づけと承認を同時に記録できます。
- review action の client input は candidate UUID と `approved` / `rejected` decision だけです。
  reviewer と reviewed time は P2 RPC が `auth.uid()` / database time から記録します。この
  action 自身は Event / Occurrence / TicketOpportunity を直接変更しません。
- failed apply の閉鎖 action は candidate UUID だけを受け、designated catalog creator
  のみが専用 RPC を呼べます。completed run の `approved` / `failed` candidate に限って
  `dismissed_at` と `dismissed_by` を DB が記録し、review / failure evidence は保持します。
  DB guard は閉鎖後の apply retry を拒否します。通常の queue は `dismissed_at is null` の
  candidate だけを読み、閉鎖しても Event / Occurrence / TicketOpportunity は変更しません。
- apply action の client input は candidate UUID だけです。designated catalog creator の
  server action が durable Workflow を開始し、Workflow の privileged step だけが dedicated
  secret と apply ownership RPC に到達します。candidate row は5分leaseのattempt tokenでclaimし、
  同時実行はbackoff、完了済みretryはno-op、lease切れは新しいattemptが引き継ぎます。
- apply step はreview時のplanをそのまま書きません。candidateをfresh readして保存済みの公式
  structured proposalを再validateし、Production DBを再読込してresolve / re-planした上で、
  review済みのidentityとplan fingerprintを比較します。identity変更、unsafe drift、Jevだけに
  依存する未解決identityはcatalogを書かず、
  bounded failure classificationを記録して再reviewを要求します。exact match、または前回write後の
  crash retryでcatalogが既に完全収束している場合だけ、既存P1 Event/Ticket import coreを使って
  apply / completionします。
- reviewed applyではP1 coreが読んだEvent/Occurrence/classificationまたは
  TicketOpportunity/target/milestoneのsnapshotをservice-role-only RPCへ渡します。
  RPCは対象行をlockし、同一DB transaction内でsnapshotを照合してから既存import RPCを
  実行します。直前の並行更新で照合が外れた場合はwriteせず`source_changed`として再reviewを
  要求します。手動CLIのimport RPCは従来の契約を維持します。
- candidate は公式sourceとProduction DBの間の一時的なreview artifactであり、正本ではありません。
  公演・販売情報の正本は公式source、現在のcatalogの正本はProduction DBです。Ticket applyはshared
  catalogだけを更新し、`user_ticket_opportunity_states`には到達しません。
- 宝塚友の会 PDF は PDF bytes を 15 MB、50 pages、manual redirect allowlist に制限し、
  Firecrawl v2 `/parse` の JSON Schema output を受ける provider abstraction を実装済みです。
  provider output は strict validation 後に第1〜第3抽選 / 一般前売を別 Opportunity にし、
  application range は open / close milestone へ分解します。明記時刻があればTokyo offsetの
  `datetime`、無ければ `date` のまま保持します。単一日でない result range や conditional /
  `なし` は milestone を作らず、逆転した公演期間やdateを伴わないtimeはrejectします。raw PDF、
  page markdown、layout blocks、provider responseを stagingへ保存しません。
- 2026-09-23 にcredentialed bounded canaryとして、公式15-page target PDFをFirecrawl v2
  `/parse`へ渡し、rendered page / extracted textとのgolden comparisonを実施しました。
  providerは7 productions / 19 opportunitiesを返しましたが、前夜祭と隣接本公演のidentity・
  一般前売日を結合し、2026-12-19〜2027-02-07を2027-12-19〜2027-02-07へ逆転し、
  複数の2026年公演を2027年へ誤変換し、複数公演・会場を欠落させました。明記時刻もdate-only
  outputへ落ちており、hallucinated / incorrect values = 0 とtable / production / precisionの
  reviewabilityを満たしません。このため現行Firecrawl構成は不採用とし、
  `ticket.takarazuka-friends.schedule-pdf` は `planned` / disabled のままです。provider
  abstractionとstrict adapter mappingは維持します。次のcanonical extraction候補は、先行・
  一般発売を掲載する個別公演HTMLです。PDFは全公演を横断するcoverage sourceとして必要性を
  再評価し、採用価値が残る場合だけ固定layout向けdeterministic parserまたは別standard
  structured extractionを別checkpointで比較します。credential未設定時は
  `provider_unavailable`でfail-closedし、FirecrawlをHTML fetch layerへ拡張しません。
  Vpassもsource-policy gateがclearになるまで`hold` / disabledを維持します。

## Vercel Preview Auth runtime contract（Issue #268）

- Vercel Project Settings の Preview scope には
  `NEXT_PUBLIC_SUPABASE_URL` と `NEXT_PUBLIC_SUPABASE_ANON_KEY` を設定します。
  どちらも public runtime value であり、Preview に service-role key は設定
  しません。
- Next.js Framework Preset が提供する Framework Environment Variables
  `NEXT_PUBLIC_VERCEL_ENV`、`NEXT_PUBLIC_VERCEL_BRANCH_URL`、
  `NEXT_PUBLIC_VERCEL_URL`を使用します。Previewでは branch URLを優先し、無い
  場合だけ generated deployment URLへfallbackします。legacy raw
  `VERCEL_ENV` / `VERCEL_URL` のためにSystem Environment Variables exposureを
  手動で要求しません。
- [docs/architecture/authentication.md](authentication.md) の実装は、
  `NEXT_PUBLIC_VERCEL_ENV === "preview"` と trusted host が揃った場合だけ
  `https://<trusted-host>/` を Magic Link の `emailRedirectTo` にします。trailing
  slashはSupabaseのVercel wildcard `https://*-reitojike.vercel.app/**` とcallback
  pathの連結に合わせたcanonical形式です。GoTrueがredirect未指定時にSite URLを
  `.RedirectTo`へfallbackするため、templateは `.RedirectTo` が `.SiteURL` と異なる
  明示targetのときだけ使い、そこへ直接 `auth/confirm`を連結します。double slashを
  作りません。
  `NEXT_PUBLIC_VERCEL_PROJECT_PRODUCTION_URL` はPreview redirectへ使いません。
  Production / local では explicit target を渡さず、Supabase Site URL fallback
  を維持します。request `Host` / `X-Forwarded-Host` や user input は authority
  になりません。
- hosted Supabase Auth の Site URL は `https://stage-tracker.com` のままです。
  Redirect URLs には current Vercel account slug に bounded な
  `https://*-reitojike.vercel.app/**` を追加し、hosted Magic Link template は
  `.RedirectTo` 条件分岐と `.SiteURL` fallback を repository template と同期
  します。Previewごとのexact Redirect URLはsteady stateでは不要です。
- Preview と Production が同じ hosted Supabase を共有する場合、Preview の
  write は real remote dogfood data に反映され得ます。remote Dashboard 設定と
  メール受信を含む materialization は operator-owned で、agent が未確認の設定を
  configured と報告してはいけません。
- このFramework Environment Variables契約は、PR #269のPreview smokeでraw
  `VERCEL_ENV` / `VERCEL_URL`前提がProduction fallbackを起こしたため採用しました。
- 同じsmokeではbare Preview originがwildcard-onlyで受理されず、`Site URL`へfallback
  しました。bare Preview exact URLを一時追加した後はPreview authが成功したため、
  このPRではtrailing slash付きoriginへreconcileし、exact URLを削除した状態で
  wildcard-only smokeを再実施します。

## Local / CI / Remote 環境との差分

| 項目                | Local dev                                         | CI（`verify.yml`）                             | Production (Remote)                                                    |
| ------------------- | ------------------------------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------- |
| Supabase            | ローカル Docker スタック（`supabase start`）      | ローカル Docker スタック（同上、CI 内で起動）  | 新規作成した hosted Supabase project                                   |
| `site_url`          | `http://localhost:3000`（`supabase/config.toml`） | 同左                                           | `https://stage-tracker.com`（Dashboard で個別設定）                    |
| SMTP                | `[local_smtp]`（実送信せず Web UI で確認のみ）    | 同左                                           | Resend（Supabase Dashboard の Auth SMTP 設定）                         |
| Auth 設定の適用方法 | `supabase/config.toml` を直接読む                 | 同左                                           | **`supabase config push` は使わない**。Dashboard へ手動反映            |
| migration 適用      | `supabase db reset` / CLI が自動適用              | CI 内で自動適用                                | `main` push を検知した `apply-migrations.yml` が自動適用（Issue #387） |
| Env vars            | `.env.local`（`.env.local.example` を複製）       | 不要（ローカル Docker スタックの既定値を使用） | Vercel Production Environment Variables                                |

### なぜ `supabase config push` を remote へ使わないか

`supabase/config.toml` はローカル開発スタック向けに書かれています
（`site_url = "http://localhost:3000"`、`[studio]` / `[local_smtp]` / `[db]`
のポート設定などローカル専用のセクションを含む）。これをそのまま
`config push` で remote project へ適用すると、意図しない Site URL や
ローカル専用設定を Production へ書き込んでしまうリスクがあります。

そのため、Production の Auth 関連設定（Site URL、Redirect URLs、Email
Templates など）は Supabase Dashboard 上で手動反映する運用としています。
remote 専用の `config.toml`（または別の config-as-code 手段）を用意して
`config push` を安全に使えるようにすることは、将来の改善候補として
「将来的な改善領域」節に記録します。

## 既知の記載ずれ（解消済み・履歴記録）

Issue #66 完了時点では以下 2 件の記載ずれが未解消として記録されていました。
Issue #61 の docs consistency 対応で両方とも解消済みです。履歴として残します。

- `docs/runbooks/gate-a-remote-environment.md` は当初 SMTP provider を
  Postmark と記載していましたが、実際に Production で稼働している SMTP
  provider は Resend であり、runbook 側を Resend 向けに書き換え済みです。
  runbook 冒頭に「Gate A の bounded provider decision は当初 Postmark
  Developer だったが、実際の Production 運用では Resend に変更された」
  という履歴注記を残しています。
- `src/infrastructure/supabase/serverClient.ts` の該当コメントは
  `middleware.ts` という古い呼称を使っていましたが、`proxy.ts` を指すよう
  修正済みです。

## 将来的な改善領域

- **Remote Supabase config materialization**: 現在 Dashboard への手動反映に
  依存している Auth 設定（Site URL、Redirect URLs、Email Templates、
  signup 無効化設定）を、config-as-code で管理し drift を検知できる仕組みに
  すること。
- **Drift 検知の継続的自動化**: Issue #131 で `pnpm run
supabase:migrations:drift -- --linked` という operator-facing の
  on-demand deterministic command は追加したが（上記「migration
  pre-merge ordering fence」参照）、これは手動実行が前提であり、
  スケジュール実行等による継続的な自動検知ではない。Issue #387（PO 判断
  D1 = D）で「CI へ Production 認証情報を持たせるか」という trade-off 自体は
  `main` push 契機の自動適用（上記「migration pre-merge ordering fence」3）
  として決着し、`SUPABASE_DB_URL` を到達範囲の狭い（`--db-url` のみ、
  Personal Access Token ではない）CI secret として導入した。ただしこれは
  push 契機の apply であり、独立したスケジュール実行による continuous drift
  detection ではない。両者を同一視しない。
