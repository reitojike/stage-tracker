# stage-tracker UX/UI baseline

この document は、stage-tracker の screen / feature 横断で適用する global
UX/UI rule の canonical source です。product / domain semantics は relevant Living
Spec、feature-local な exact presentation / copy /
layout / state rendering は current runtime と tests が所有します。

## Canonical ownership と current implementation pointer

- smartphone-first、information hierarchy、interaction principle、visual
  semantics、accessibility baseline など、screen 横断の UX/UI rule は本書で
  固定します。
- product / domain semantics は relevant Living Spec が所有し、本書では画面単位・domain
  単位に再掲しません。Occurrence Participation の
  current behavior は
  [`specs/001-occurrence-participation/spec.md`](../specs/001-occurrence-participation/spec.md)、
  その他の current semantics も各 topic の Living Spec を参照します。
- cross-screen UX/UI convention は本書が所有します。feature-local な exact
  presentation、copy、layout、state rendering とその deterministic exactness は
  current runtime / action と tests を参照します。exact literal の一覧を本書へ複製しません。
- Storybook は rendered examples / states catalog です。Storybook や実装の
  class 名は本書の design rule の正本ではありません。
- current runtime の実装参照先は `apps/web/`、shared UI ownership は
  `packages/ui/` です。`AppShell` / `AppBar` / `PrimaryNav` は
  `packages/ui/src/` が所有し、authenticated route の shell composition は
  `apps/web` の app route group が行います。screen / domain semantics を持つ
  component は `apps/web` 側の feature boundary に残します。
- styling は Tailwind CSS v4 と shadcn の component conventions を使います。
  app-wide の theme / semantic styling values の実装は `apps/web/src/app/globals.css`
  とその `@theme` composition が持ち、shared component はそれを utility
  class と shadcn primitive 経由で利用します。例外として、色の role と token 値の
  対応表（[色の値](#色の値)）は本書が所有し、`globals.css` の値はこの表に合わせます。
  それ以外の CSS custom-property 名、class 名、component inventory、pixel 値の一覧は
  別の implementation authority として本書へ複製しません。
- current rendered examples は `packages/ui/src/*.stories.tsx` と
  `packages/ui/src/ui/*.stories.tsx` にあります。Storybook の a11y check は
  QA aid であり、本書の意味規則や WCAG 適合そのものの証明ではありません。

本書に implementation reference が必要な場合も、上記の package / app / theme
boundary を pointer として使います。migration-era の styling / token mechanics を
current rule として参照しません。

## Origin

ここに記載する global decision は、Issue #10 Phase 1 の PO checkpoint を起点に、
その後の Design Wave と v2 cutover で current runtime に採用された UX/UI semantics
を整理したものです。過去の handoff、parity evidence、migration record は
historical context であり、本書の current implementation authority ではありません。
実装と rule が食い違う場合は、UI behavior を変更せずに fresh な implementation
cross-check と product checkpoint を行います。

## Platform priority

stage-tracker は **smartphone-first** です。desktop では secondary information、
list density、補助 controls のために余白を使えますが、mobile experience を
desktop 版の縮小として扱いません。

content は単一の bounded column とし、広い画面で無制限に伸ばしません。各 page が
top-level margin を個別に持つのではなく、shell が content の幅・padding・section
間隔を統一します。shell は mobile viewport の可視領域を優先し、bottom navigation
や safe-area が content を隠さない構成にします。

## Product personality

Native-feeling で calm な mobile organizer とします。iOS / Android 標準の
convention から大きく逸脱せず、派手な motion、glass effect、oversized card を
global default にしません。特定 OS 専用ではなく cross-platform の体験を狙います。

## Primary interaction pattern

> この節は current runtime の記述です。個人予定と `/calendar` の撤去に伴う最終形への
> 書き換えは、撤去する段階（Issue #1061 の手順8）と仕上げ（同 手順9）で行います。
> それまでは下記の記述を変えません。

primary time granularity は day-level です。month view を primary view とし、
hourly timeline / week scheduler を global center にしません。

global な primary interaction pattern は次です。

```text
month calendar → selected-day list → event detail
```

この pattern は次の context で共通に使います。ただし query、empty state、action
などの domain semantics は分離し、shared catalog と personal participation を
同じ意味として混在させません。

1. **Event Catalog** (`/catalog`) — authenticated users 間の shared catalog を見る・探す
2. **My Calendar** (`/calendar`) — participation 登録した occurrence と、
   event-independent な personal schedule entry を見る

## Navigation principle

> この節は current runtime の記述です。デザイン見直しでは PrimaryNav を
> **ホーム / イベント / チケット** の3項目にし、AppBar をロゴと My Page だけにして
> お知らせのベルを外しますが、この書き換えは各機能を撤去する段階で行います。
> ベルとお知らせは個人の状態と招待を撤去する段階（Issue #1061 の手順7）、
> カレンダー項目は個人予定を撤去する段階（同 手順8）、最終形の記述は仕上げ
> （同 手順9）で書き換えます。それまでは下記の記述を変えません。

mobile で shared catalog と personal schedule の間を自然に移動できる IA とします。
current PrimaryNav は **ホーム / イベント / チケット / カレンダー** の4項目です。
現在地は色だけに依存せず、label の強調、上辺の indicator、`aria-current="page"`
を併用します。My Page とお知らせは nav の同列に置かず、AppBar から開きます。

AppBar は画面上部に残り、左のお知らせ affordance、中央の logotype、右の My Page
affordance という3領域で構成します。左右の affordance の位置を揃え、本文とは
面を増やさず細い境界で区切ります。お知らせ affordance は current `/notifications`
への link として扱い、お知らせの product semantics は
[`specs/002-notifications-screen/spec.md`](../specs/002-notifications-screen/spec.md) が、
feature-local な exact UI は current runtime / tests が所有します。

`/sign-in` は PrimaryNav と AppBar actions を表示しない認証外側の画面です。
Search の独立 tab、Settings の配置、future feature nav は追加の product decision
なしに固定しません。

## Information density

mobile は medium、desktop は medium-high まで許容します。giant card で viewport を
使い切らず、calendar と event list の scanability を優先します。month calendar の
date cell は装飾より情報認識を優先します。

## Typography

日本語可読性を優先し、heading hierarchy は restrained にし、marketing 向けの巨大な
文字を使いません。

### 書体の方針

- 明朝は公演・イベントの名前だけに使います。書体は「しっぽり明朝 B1」（600、700）
  です。
- それ以外（操作、説明、利用者が入力した項目名など）はゴシックにします。書体は
  「BIZ UDPゴシック」（400、700）です。
- どちらも SIL Open Font License 1.1 です。
- 公演名用に font-family のトークンを1つ追加し、公演名の要素に当てます。typography
  role（下表）は現行のまま変えません。
- BIZ UDPゴシックは一般的なシステムのゴシックより字幅が広く、デザインのモックは
  この書体の字幅で折り返しを確認しています。ゴシックの字幅を前提にした箇所
  （半券の幅 68px、公演回の日付の列 76px）は狭くしません。

書体の配信方法（自前配信か、代替案 A〜D のどれか）は未決であり、書体を入れる段階
（Issue #1061 の手順3）の開始前に決めます。代替案は次のとおりです。

| 案                                | 内容                                                                                                                                                                       |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. 端末の書体を使う（第一候補）   | ゴシックは現行のシステムフォントのまま。公演名だけ端末の明朝を指定する。例: `"Hiragino Mincho ProN", "Yu Mincho", "YuMincho", "Noto Serif CJK JP", "Noto Serif JP", serif` |
| B. 明朝だけ自前配信する           | ゴシックはシステムフォント。明朝（1ウェイト、700）だけを `next/font/local` で配信する                                                                                      |
| C. 実行時に Google Fonts から読む | `<link>` で Google Fonts の CSS を実行時に読み込む。`next/font/google` はビルド時に取得するので使わない                                                                    |
| D. 明朝をやめる                   | 公演名もゴシックにし、太さと文字サイズで区別する                                                                                                                           |

自前配信を採る場合は webfont を許可します。その場合はサブセット化した woff2 を
リポジトリに置き、`next/font/local` で読み込みます。Google Fonts をビルド時に取得
しません（ビルド時のネットワークアクセスを避けるため）。いずれの案でも、UI font の
ためだけに上記以外の webfont dependency を増やしません。

typography role は次の ladder に限定します。

| role    | 主な用途                                         |
| ------- | ------------------------------------------------ |
| heading | page-level heading                               |
| title   | list / section / sheet heading、list title       |
| body    | 本文                                             |
| body-sm | 副文、helper text、compact control、write notice |
| label   | 短い項目名                                       |
| caption | weekday、補助情報、bottom navigation label       |

title は body より単純に大きくするのではなく、weight と line-height の組み合わせ
で階層を作ります。現在地の navigation label は非現在地より明確に強調します。
見出しが直下の subordinate な本文より小さくなる構成は作りません。

genuine section の `h2` は shared `SectionHeading` の typography を使えます。
この component は `h2` semantics、title typography、canonical line-height と
`className` passthrough だけを所有します。heading 自身の強い下線、section の
separator、destructive section の罫と色は caller が semantic ownership を持ちます。

## 面と区切り

- card 面を global default にせず、罫と縦の間隔で情報を区切ります。
- 例外として、白い面と枠（カード）はチケット関連の要素（[半券](#半券)など）だけに
  使います。それ以外は罫と余白で区切ります。
- 画面と overlay の地は neutral な canvas、control / chrome はそれと区別できる
  neutral surface とします。content の card 面を増やして階層を作りません。
- 1px の細罫は list row、AppBar、Sheet、StatePanel の境界に使います。
- 2px の太罫は section heading や section block の境界に限定します。
- destructive section は通常の content と視覚的に分離します。
- spacing は小さい間隔、行内間隔、section 間隔を段階的に使い、任意の値を増やして
  density を調整しません。

## 半券

申し込み期限はチケットの半券の形で示します。チケットのドメインの意味を持つので、
component は `packages/ui` ではなく `apps/web` 側に置きます。

- 左の半券部分（幅 68px）に残り日数を出します。
- 半券部分の右にミシン目を置き、その右に受付の種類、公演名、会場を置きます。
- ミシン目は 2px の破線で、上下に半円の切り欠きを付けます。
- 半券部分の表示は状態ごとに次のとおりです。

| 状態           | 半券部分の表示               |
| -------------- | ---------------------------- |
| 当日           | 紅の塗りに「今日」と締切時刻 |
| 3日以内        | 紅の数字で「あと◯日」と日付  |
| それより先     | 墨の数字                     |
| 中止・受付終了 | 鼠の塗りに「中止」などの文字 |

- 締切以外の時刻（12:00 など）は半券に入れず、右側の受付種別の行に書きます。
- 行全体が1つのリンクで、高さは 44px 以上です。
- 状態は色だけでなく「今日」「あと2日」「中止」の文字でも伝えます。
- 残り日数の計算は、現行の `ticketDeadlineBadgeDisplay`
  （`apps/web/src/app/_lib/ticket-display.ts`）と同じ基準にします。

## 角丸

箱の大きさに応じた2段階の形状を基本とします。小さい badge / marker / checkbox
と、button / input / sheet などの control-sized box を同じ見え方にしません。
完全な pill は、円形・帯状であること自体が意味になる avatar、dot、chip、marker、
current indicator などに限定し、汎用 surface の default にはしません。

## Control vocabulary

visible fill の高さと tap target を同一視しません。compact な見た目でも、control
または行全体が十分な操作範囲を持つようにします。stage-tracker の通常の tap
target floor は 44px です。これは product usability floor であり、特定の CSS
mechanism や component inventory を意味しません。

control の強調順序は次です。

| variant   | 意味                                              |
| --------- | ------------------------------------------------- |
| primary   | 画面または sheet の主操作。1つのまとまりに原則1つ |
| secondary | 通常の補助操作。neutral な境界を持つ              |
| small     | compact な inline action                          |
| quiet     | 塗り・枠を持たない低強調 action                   |
| icon      | icon 自体が action を表す正方形 control           |
| danger    | hard delete など irreversible な操作だけ          |

cancel / uncancel のような reversible lifecycle action は danger に格上げしません。
Button label は原則折り返さず、入力 control も同じ tap target の考え方を満たします。
touch interaction は scroll、pinch zoom、単発 activation を妨げない形にします。

## Form field vocabulary

Event / Occurrence / Personal Schedule の management form は、required / optional の
表示、label と control の association、fieldset / legend の semantics を共有します。
視覚的な required marker は補助であり、assistive technology には native required
semantics を伝えます。任意であることだけを説明する helper text は増やしません。

form grouping は box を増やすためではなく、関連する入力を意味的にまとめるために
使います。choice group には fieldset semantics を使い、feature-specific な section
の見た目や domain semantics を generic primitive に無理に統合しません。

submit action は footer / action area で到達しやすくし、複数の独立した write unit は
互いの feedback を巻き込みません。

## Sheet

route を持たない独立した表示状態は、current shared Sheet primitive
（`packages/ui/src/components/sheet.tsx`）を使います。新しい overlay vocabulary を
screen ごとに作りません。

- overlay は背後の画面を見せたまま操作対象でなくなったことを示します。
- Sheet は wide screen で横に伸びきらず、bottom sheet は背後の画面を残します。
- heading と header boundary を持ち、body が伸びる場合も submit footer は scroll
  body の外側で到達可能にします。
- submit-based Sheet は header に close action を重ねず、footer の primary action
  で完了します。immediate-choice Sheet は選択せずに離脱できる close affordance を
  持ちます。
- overlay tap と Escape は confirmation Sheet の cancel として扱います。
- Sheet 自体は choice / form / save の domain semantics を所有せず、呼び出し側が
  所有します。

## 書き込みのフィードバック

- 成功は、書き込みを起こしたまとまりの lifecycle に応じて、読み上げ対象の notice、
  navigation、Sheet close と durable な更新済み state、または visibly changed state
  で完了を伝えます。standalone な notice はすべての mutation に必須ではありません。
  notice を使う場合はまとまりの先頭に置き、ボタンの隣に置いて action row を崩しません。
- mutation / action の失敗は feature-local な compact alert で伝え、同じ試行でも再度
  読み上げられるようにします。`StatePanel` は block-level の read / render failure、
  empty、unavailable を所有し、write error をその代わりにはしません。error を赤や
  icon だけで表現しません。
- 送信中は form を busy として扱い、入力を無効化し、button label だけを action の
  動詞に沿って変えます。label の変化で layout が跳ねないようにします。
- 失敗文言は「権限がない」「対象が見つからない」「入力に問題がある」「通信に
  失敗した」を区別します。screen ごとの実文言と operation-specific な feedback は
  current action / runtime と tests を参照します。

## 一時的に操作できる行

write notice と undo row は別の語彙です。

shared `WriteNotice` は domain-independent な presentation です。`polite` live
region、current の body-sm typography、同一文言を再試行時にも再通知できる
`attempt` keyed message node だけを所有します。success/error taxonomy、domain
copy、toast や notification framework は所有しません。

- notice は「終わったこと」の控えで、操作を持ちません。
- undo row は「まだ操作できる」ことを示し、tap target を満たす行と1つの action を
  持ちます。client-local な表示差し替えであり、新しい persisted state を作りません。

## 破壊的操作の置き場所

irreversible な操作は本文の下部の独立した destructive section に隔離します。1件の
occurrence を扱う Sheet では、その対象の action を Sheet 内に置けます。

ここでいう削除は Event、Occurrence、Personal Schedule entry の hard delete を指します。
対象を明記した confirmation Sheet とし、close affordance を出さず、footer の danger
action だけで実行します。認証 credential など別の security flow の削除はこの rule の
対象に含めず、その operation-specific rule に従います。overlay tap と Escape は
cancel です。中止・中止解除のような reversible action は確認を出さず、実行結果を
notice で伝えます。native `window.confirm()` は使いません。

## 読み込み中の見せ方

layout が先に決まる calendar 系画面は skeleton を使い、内容量で layout が変わる
画面は spinner を使います。遷移中も AppBar と PrimaryNav は残し、navigation や
avatar の tap 中は control 内の pending state だけを示します。calendar の month
navigation は grid と month context を残したまま、操作した control を pending にします。

loading fallback には、data read や permission check の結果より前から確定している
stable な page chrome（heading や戻る affordance など）を、同じ hierarchy と destination
で残します。data-dependent な chrome を fallback で推測して追加しません。これは
transition 中の layout shift と navigation semantics の変化を防ぐための cross-screen
invariant です。どの chrome が stable かという route 単位の判断と、screen 固有の
状態や文言は current route implementation と tests が所有します。

reduced motion を尊重します。

## List row affordance

chevron は row 全体が tap 可能で destination へ遷移することを示します。static row、
information-only row、calendar cell、row 全体が navigation target ではない surface
には付けません。

## Color と Badge

neutral base と restrained cool accent の low-noise UI とします。色は意味 role に
従って使い、色だけを status の唯一の手がかりにしません。

- accent は操作可能な場所、link、current location、focus の視覚 cue に使います。
- danger は deadline、休日、irreversible action に限定します。読み込み失敗の色には
  使いません。
- terminal は中止や受付終了など、もう行動できない状態に使います。
- neutral は本文、副文、境界、canvas、control surface を階層化します。
- success / warning / info の汎用色を増やして status を色だけで表しません。

### 色の値

色の役割（意味）は上記のまま変えず、値だけを次の表のとおりにします。トークン名は
`apps/web/src/app/globals.css` の現行名で、名前は変えません。値はデザイン資料の
README「色」の表を転記したものです。

| 役割           | 値                          | トークン                                                                  | 用途                               |
| -------------- | --------------------------- | ------------------------------------------------------------------------- | ---------------------------------- |
| 地             | `#F4F5F2`                   | `--background`                                                            | 画面とシートの地                   |
| 面             | `#FFFFFF`                   | `--card`、`--popover`                                                     | AppBar、ナビ、半券、入力欄         |
| 墨             | `#1D1F1C`                   | `--foreground`                                                            | 本文、見出し、太罫                 |
| 補助文字       | `#5A5F59`                   | `--muted-foreground`                                                      | 副文、メタ情報                     |
| 第3の文字      | `#3F443E`                   | `--text-tertiary`                                                         | outline バッジの文字               |
| 萌葱           | `#2D5A43`                   | `--primary`（`--ring`、`--calendar-saturday` も追従）                     | 操作、現在地、フォーカス、土曜     |
| 萌葱（押下時） | `#234836` と `#1C3A2C`      | `--primary-hover`、`--primary-active`                                     | 主ボタンの hover と押下            |
| 萌葱 淡        | `#DDE8E0`（文字 `#1F4030`） | `--band-fill`、`--band-text`                                              | 開催期間の帯、subtle バッジ        |
| 帯の枠         | `#5E7F6C`（仮）             | `--band-outline`                                                          | 枠だけの期間帯                     |
| 紅             | `#B3261E`（文字 `#FFFFFF`） | `--destructive`、`--danger-on`、`--calendar-sunday`、`--calendar-holiday` | まだ間に合う期限、日曜・祝日、削除 |
| 鼠             | `#4E524D`（文字 `#FFFFFF`） | `--terminal`、`--terminal-on`                                             | 中止、受付終了                     |
| 罫             | `#D5D8D2`                   | `--border`                                                                | 行と枠の細罫                       |
| 入力の枠       | `#7C817A`                   | `--input`                                                                 | ボタン、入力欄、チップの枠         |
| hover の面     | `#E4E6E1`                   | `--muted`、`--secondary`、`--accent`                                      | hover、スケルトン                  |
| 押下の面       | `#DADDD7`                   | `--surface-active`                                                        | 中立的な control の押下            |
| アイコン       | `#737B75`                   | `--icon-affordance`                                                       | 行の chevron（文字には使わない）   |

- `globals.css` への反映は、色のトークンを差し替える段階（Issue #1061 の手順2）で
  行います。
- `--band-outline` の値（`#5E7F6C`）は仮です。枠だけの期間帯の見た目を実画面で
  確認して決めます。
- コントラスト比（WCAG の式で計算）は次のとおりで、どれも本文 4.5:1、非テキスト
  3:1 の基準を満たします。補助文字と地 5.97、萌葱と面 7.91、紅と面 6.54、鼠の上の白
  7.96、萌葱 淡の上の文字 9.10、入力の枠と地 3.64、chevron と面 4.36。

### Badge

> Badge の variant は current runtime の記述です。done（申し込み済み）は個人の状態の
> 撤去に伴い廃止しますが、下表の書き換えは個人の状態を撤去する段階（Issue #1061 の
> 手順7）と仕上げ（同 手順9）で行います。それまでは下表を変えません。

Badge は色の名前ではなく、次の固定した意味を持つ semantic variant です。

| variant  | 意味                                          | 例                                       |
| -------- | --------------------------------------------- | ---------------------------------------- |
| outline  | neutral な補助 metadata / 分類 / 低強調の情報 | 宝塚、月組、一般発売、不明、非blocking   |
| subtle   | active / ongoing / non-terminal の状態・文脈  | 参加する、気になる、申し込む予定、所有者 |
| done     | 自分が終えたこと                              | 申し込み済み                             |
| deadline | まだ間に合う期限                              | 残り1日                                  |
| terminal | もう行動できない終了状態                      | 中止、受付終了                           |

text label と必要な非色 cue を併用し、done は check cue と組み合わせます。
temporary な selection / focus state は classification Badge に載せず、
control の ring / border / background と必要な plain text cue で表します。

## Design token と styling boundary

implementation は primitive value と semantic role を分けて管理します。component /
feature は raw value を個別に再発明せず、current theme の semantic role と Tailwind
utility を使います。実装上の theme values は `apps/web/src/app/globals.css`、shared
component composition は `packages/ui/` が所有します。本書は role の意味と、色の role と
token 値の対応表（[色の値](#色の値)）を定めます。それ以外の CSS custom-property 名、
hex、px、class の一覧は固定しません。

dark mode は semantic role の差し替えで拡張できる構造を保ちますが、dark mode UI 自体と
theme toggle は未実装です。future value を推測して追加しません。

## Shared / feature-local component boundary

domain-independent で実際に複数の screen が使う presentation / interaction primitive
だけを shared 化します。current shared UI の ownership は `packages/ui/` です。
実際の export と rendered example は package の source / Storybook を参照し、本書に
固定 inventory を作りません。

domain semantics、feature-specific query、screen-specific layout、calendar marker、
participation / invitation / filter の state を持つものは `apps/web` の feature-local
boundary に残します。将来の feature component を先行して大量に作りません。

component API sharing と presentation value sharing は別軸です。DOM / state semantics
が異なる control を見た目だけで1つの APIへ統合しません。一方、複数 consumer が同じ
named role や semantic value を持つ場合は、API を統合せずに shared theme / primitive
へ寄せて drift を防ぎます。

同じ宣言が複数箇所にあるだけでは共通化の理由にしません。共通化するのは、意味のある
named role が共有される場合、または変更時に一つの semantic authority が必要な場合
です。未知の見た目の一致を機械的な違反として扱わず、shared boundary を増やす判断は
product quality、consumer semantics、maintenance cost で行います。

## Common states

loading / empty / error / disabled / unavailable は global visual pattern を持ちますが、
meaning と message は feature / domain 側が所有します。current shared StatePanel は
title → description → action と境界線を共有し、error のみ `alert` を使います。empty /
unavailable は現在の component API が ARIA role を固定していないため、本書では role を
追加で要求しません。

次を同じ「何もありません」にしません。

- empty result
- authentication failure
- permission denial
- permission check failure
- data load failure
- unavailable / 未提供

読み込み失敗をデータなしに潰しません。複数の独立した read がある page は block
ごとに結果を持ち、身元確認の失敗以外では成功した block を残します。

補助的な件数だけは、(1) page の主データではなく、(2) 件数が0でも導線が残り、
(3) 導線の先で通常の失敗表示とともに実値を確認できる、の3条件をすべて満たす場合に
限り読み取り失敗を0として表示できます。current 該当は My Page の招待一覧 row の
未対応件数だけです。この例外を画面本体や一覧へ広げません。

### Retry / auth copy

画面横断の再試行 guidance は、原因を確定できる範囲に限って使い分けます。

- 原因不明または一時的な失敗: 「しばらくしてから再度お試しください。」
- network 起因と確定できる失敗: 「通信状況を確認し、もう一度お試しください。」
- re-auth が必要な状態: 「サインインしてからもう一度お試しください。」

原因不明の失敗を network と推測しません。operation-specific な title、入力理由、
権限・対象なしの説明、Passkey の代替手段などは consumer 側に残します。
heading / StatePanel title / button / badge / label は原則として句点を付けず、
description / alert / sentence copy は句点を付けます。web 実装で複数画面が共有する
固定 clause は `apps/web/src/lib/user-facing-copy.ts` が所有します。

## Calendar weekday / Japanese holiday presentation

month calendar の global presentation rule です。feature-specific な event marker
semantics とは分離します。

- Saturday は `--calendar-saturday`（accent の萌葱に追従）、Sunday と日本の祝日は
  red role（紅）で示します（値は [色の値](#色の値)）。
- Saturday と祝日が重なる場合は holiday presentation を優先します。
- date number は固定段、marker row は別段とし、marker の有無で date number を動かしません。
- weekday header、列位置、accessible name を組み合わせ、`土` / `日` の per-cell
  表示に依存しません。
- per-cell の可視な `祝` glyph や `?` cue は使わず、日付の visual cue と accessible
  name、month-level notice を組み合わせます。
- 前後月の日付は subordinate に示し、色だけを唯一の意味表現にしません。
- calendar band、badge、control の shape は別の意味 role として扱います。

Holiday data の authority は内閣府「国民の祝日について」掲載データ / CSV です。
公式に公表されていない将来年を推測しません。product の日付境界は relevant
Living Spec と runtime / test の責務に従い、本書では cross-screen presentation
だけを定めます。

## Component-specific treatment

global consistency は product quality の手段です。usability、readability、native-feeling
を優先し、component role に本質的な差がある場合は local treatment を許容します。
一方、screen ごとの無秩序な別 design は避け、例外にはその理由を残します。

calendar marker の geometry、縦積みの layout、補助文の表示、list reset のように、
値が似ているだけで domain / screen semantics が異なるものは無理に一つへ統合しません。
visible focus は focus を受ける control と見える proxy の両方で利用者に確認できるように
し、DOM 形状が異なることだけを理由に keyboard access を失わせません。

## Accessibility baseline

WCAG 2.2 AA 相当を baseline とします。

- semantic HTML
- keyboard access
- visible focus
- sufficient contrast
- zoom / reflow 対応
- `prefers-reduced-motion` の尊重
- 色のみに意味を依存しないこと
- 十分に大きい touch target
- 片手利用しやすい interaction

Storybook の a11y addon や test は QA aid として使いますが、compliance 自体の証明とは
しません。失敗表示、disabled、unavailable を視覚だけで区別しないことも baseline に
含めます。

## Component catalog

Storybook は current shared UI の rendered examples / states catalog として使います。
current framework adapter は `@storybook/nextjs-vite` です。Storybook は app production
runtime と不要に coupling せず、static build と relevant a11y verification を通します。
本書が cross-screen UX rule を、current runtime が feature-local な presentation / state
を、tests が deterministic evidence を、Storybook が rendered example をそれぞれ担います。

## 本ドキュメントで固定しないもの

次の項目は実装都合で先行確定しません。関連する product task / PO checkpoint で決めます。

- `--band-outline` の最終値（現在の値は仮）
- 書体の配信方法（自前配信か、代替案 A〜D のどれか）
- feature-specific calendar marker semantics
- Event range 内で occurrence が存在しない日の表示方法
- event / occurrence / participation / invitation / personal schedule /
  TicketOpportunity planning の persistence shape / table naming
- budget 集計の期間基準
- classification taxonomy の具体形、canonical venue identity、server-side saved filter
- Search tab 化、Settings placement、future navigation item
- dark mode UI と theme toggle
- production hosting の broader scope、PWA offline、Web Push、MCP scope、broader rollout

認証の user-visible behavior は current product rule / screen decision と実装の境界で
扱い、provider protocol の詳細を本書へ増やしません。
