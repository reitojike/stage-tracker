# 販売機会と受付締切のカタログ

**Feature Branch**: `008-ticket-opportunity-planning`

**Created**: 2026-09-19

**Status**: Current behavior contract

**Input**: GitHub Issues #562, #1097

## Authority Boundary

この仕様は販売機会の識別、対象範囲、出典、日程の精度、締切の表示を定める。

TicketOpportunity の timeline における relevant date、月の所有、ordering、month
label は [`003-ticket-opportunity-timeline`](../003-ticket-opportunity-timeline/spec.md)
だけが定義する。この文書ではtimelineの計算規則を再定義しない。

Event / Occurrenceのidentity、lifecycle、cancellation、deletionは
[`005-event-occurrence-lifecycle`](../005-event-occurrence-lifecycle/spec.md)が定義する。
この文書は、その仕様が確定するEvent / Occurrence側の状態をTicketOpportunityの
target scopeに従って読む方法だけを定め、Event / Occurrence lifecycle自体を再定義しない。

個人の申込状況の把握と催促は [Spec 014](../014-attendance-google-calendar-registration/spec.md) の GCR-005 に従い、Muse が担う。

architecture、schema、RLS、data-access、UI implementation、tests、CIはそれぞれの
current artifactが責務を持ち、この文書はmechanicsを複製しない。

## User Scenarios & Testing _(mandatory)_

### User Story 1 - 販売機会の意味を理解する (Priority: P1)

利用者として、同じEventに複数ある販売機会を、それぞれの対象範囲、milestone、
source provenanceとともに区別して理解したい。そうすれば、Event全体向けの機会と
特定の公演回向けの機会を取り違えない。

**Why this priority**: sharedなplanning dataのidentityと対象範囲が崩れると、
すべての利用者に誤った情報が伝わるため。

**Independent Test**: 1つのEventに複数のOpportunityを用意し、Event-wide、selected
occurrence、source固有のdisplay name、date/datetime/window milestoneを確認する。

**Acceptance Scenarios**:

1. **Given** 1つのEventに複数のOpportunityがある、**When** 利用者が表示する、
   **Then** 各Opportunityは別の販売機会として区別される。
2. **Given** target scopeが`event_wide`である、**When** 対象を解釈する、
   **Then** そのOpportunityはEvent全体を対象とし、現在存在するOccurrenceのsnapshot
   へ暗黙に変換されない。
3. **Given** target scopeが`selected_occurrences`である、**When** 対象を解釈する、
   **Then** 明示された1つ以上のOccurrenceだけが対象で、各Occurrenceは同じEventに属する。
4. **Given** sourceが時刻を示していないmilestoneである、**When** 利用者が確認する、
   **Then** productは時刻を推測して補完しない。
5. **Given** source固有のdisplay nameまたはsource provenanceがある、**When** 利用者が確認する、
   **Then** sourceの識別情報は別のOpportunityやEventのsource identityと混同されない。
6. **Given** Opportunityがcurrent `/tickets` planning projectionにrowとして現れ、利用可能なofficial source URLがある、**When** 利用者がそのrowを確認する、
   **Then** そのofficial sourceへ到達できる。選択表示ではFR-039に従い、source URLが存在しない、または利用可能なweb linkとして扱えない場合に、
   productは架空のofficial source accessを作らない。

### User Story 1a - 中止状態を販売機会の意味として読む (Priority: P1)

利用者として、Eventと対象Occurrenceの中止状態からOpportunityの中止状態を正しく読めるように
したい。そうすれば、対象の取りこぼしを「全対象が中止」と誤読せず、Event-wideの意味も
Occurrence一覧のsnapshotへ変えてしまわない。

**Independent Test**: Event-level cancellation、activeなEventのevent-wide Opportunity、
selected occurrencesの全対象中止・一部中止・未解決対象を比較し、Opportunityの中止表示と
timeline rowの保持を確認する。

**Acceptance Scenarios**:

1. **Given** 親Eventが中止である、**When** Opportunityを表示する、**Then** target scopeに
   関係なくOpportunityは中止として扱われる。
2. **Given** Eventがactiveでtarget scopeが`event_wide`である、**When** 一部のOccurrenceが
   中止になる、**Then** OpportunityはOccurrence側だけを理由に中止へ変わらない。
3. **Given** Eventがactiveでtarget scopeが`selected_occurrences`である、**When** 明示対象が
   すべて解決済みで全件中止になる、**Then** Opportunityは中止として扱われる。
4. **Given** selected targetの一部が未解決、または一部だけが中止である、**When** Opportunityを
   表示する、**Then** 不完全な対象集合から全件中止を推測しない。
5. **Given** Opportunityが中止として扱われる、**When** timeline projectionを表示する、
   **Then** 一覧から削除せず、受付終了より中止を優先して表示する。

### ホームで締切を確認する

同一日、同一名でも別の受付ならすべて掲載する。受付を選ぶとその受付の日程と出典を確認できる。

### Edge Cases

- `event_wide` Opportunityに、暗黙のOccurrence一覧snapshotを割り当てない。
- `selected_occurrences`で対象外のEventに属するOccurrenceを対象として扱わない。
- sourceにないresult dateやconditional phaseについて、「不明」を表す架空のmilestoneを作らない。
- date-only、exact datetime、windowを同じprecisionとして扱わず、sourceにない時刻を付けない。
- selected targetの関係が全件失われた場合、`event_wide`へ暗黙変換せず、空のtarget集合を
  有効なselected opportunityや全件中止の証拠として扱わない。current readerがinvalidとして
  扱うこの状態を、product上の別のtarget scopeで補完しない。
- selected targetになっているOccurrenceをstandaloneで削除する場合、official target scopeを
  削除の副作用でsilentに狭めない。targetを外す必要がある場合は、先にofficial target setを
  reconcileする。この制約は、selected targetの存在だけを理由にwhole-Event削除をblockする
  ことを意味しない。
- selected targetの一部が解決できない場合、解決できた対象だけを全対象とみなさず、全件中止を
  推測しない。
- window precisionのmilestoneは開始と終了を持ち、開始は終了より後にならない。
- milestoneが0件のOpportunityはshared Opportunityとして存在し得る。milestoneがない場合は
  fabricated milestoneやplaceholder rowを作らず、Homeのdeadline blockと`/tickets`のplanning
  projectionにはrowを生成しない。この不在はOpportunity identityの削除・invalid化や
  `event_wide`への再解釈を意味しない。
- `/tickets`ではOpportunityの最後のmilestoneが過ぎても、その最終日から7日目までは
  retained historyとして残し、8日目には落とす。ホームの掲載範囲はFR-035に従う。
- 中止でも履歴保持期間を短縮しない。

## Requirements _(mandatory)_

### Shared TicketOpportunity

- **FR-001**: 1つのTicketOpportunity MUST 1つのEventに属し、1つのEventは複数のOpportunityを持てる。
- **FR-002**: Opportunityのsource display name MUST source固有の表現を保ち、productが閉じた分類へ正規化してはならない。
- **FR-003**: stableなsource provenance identityは、Event自身のsource identityと区別されたOpportunity identityとして扱う。同じstable provenance identityのrefreshは同じTicketOpportunityとして扱い、source URL単体をOpportunity identityとして扱ってはならない。
- **FR-004**: target scope MUST `event_wide`または`selected_occurrences`のいずれかとして解釈される。
- **FR-005**: `event_wide` MUST Event全体を意味し、当時のOccurrence一覧のsnapshotを意味してはならない。
- **FR-006**: `selected_occurrences` MUST 明示された1つ以上のOccurrenceを対象とし、対象OccurrenceはOpportunityのEventに属さなければならない。
- **FR-007**: `selected_occurrences`の登録後に対象関係が空になった場合、current readはそれをvalidなOpportunityとして再解釈せず、`event_wide`や全件中止へfallbackしてはならない。

### Milestone and provenance

- **FR-008**: Opportunityのmilestone MUST date-only、exact datetime、windowのprecisionを区別する。windowは開始と終了を持ち、開始は終了以前でなければならない。
- **FR-009**: product MUST sourceが与えていない時刻を推測してmilestoneへ追加してはならない。
- **FR-010**: sourceに存在しないmilestone MUST 架空のrow、値、または「不明」statusによって表現してはならない。
- **FR-011**: application open、application close、result announcement、sale start、payment/settlement windowなどのmilestoneは、sourceが示す範囲で表現する。1つのOpportunityには各milestone typeを最大1件だけ持つ。

### Effective cancellation and retained history

- **FR-012**: 親Eventが中止なら、TicketOpportunityはtarget scopeに関係なくeffectiveに中止である。
- **FR-013**: 親Eventがactiveな`event_wide` Opportunityは、Occurrence側の中止だけではeffectiveに中止にならない。
- **FR-014**: 親Eventがactiveな`selected_occurrences` Opportunityは、対象Occurrence集合が完全に解決済みで非空、かつ全対象が中止の場合だけeffectiveに中止である。未解決・空集合・部分中止は全件中止の根拠にならない。
- **FR-015**: `/tickets`におけるeffective cancellationはtimeline rowの削除を意味せず、semantic priorityの最上位である。effective cancellationでないpost-final retained-history rowでは、retained terminal meaningがpersonal planning stateより優先される。relevant date、past判定、month ownership、ordering、month labelingはSpec 003へ委譲する。Homeはretained historyをplanning preview対象に含めず、この`/tickets`のpriorityを暗黙に要求しない。
- **FR-016**: `/tickets`は1つのOpportunityにつきprimary rowを最大1件に投影する。current/next milestoneがある場合は、そのOpportunityのchronologicalな最初のnon-past rowを選び、全milestoneがpastの場合だけ最終milestoneをpost-final retained historyとして最終日から7日目まで表示対象に残し、8日目以降は表示対象から外す。Homeの申込期限表示はFR-035に従い、保持履歴を含めない。effective cancellationであっても`/tickets`のretentionは短縮しない。milestoneのrelevant date、past判定、ordering、month ownership、month labelingの定義はSpec 003へ委譲する。

### カタログの読み取り

- **FR-020**: `TicketOpportunity`、target scope、milestoneはauthenticated userがreadできるshared catalog dataであり、ordinary authenticated userはshared dataを直接mutationできない。shared writeのoperator procedureはこの文書で定義しない。
- **FR-021**: 出典の識別子が同一の受付は更新後も同じ販売機会として扱う。

### 表示と境界

- **FR-025**: `/tickets`とHomeのdeadline blockはこのTicketOpportunity planning modelを利用するが、各surfaceのretention/cancellation/presentation差異を新しい意味へ拡張しない。timelineのrelevant date、month ownership、ordering、month labelingはSpec 003へ委譲する。
- **FR-026**: Event / OccurrenceのライフサイクルはSpec 005が定義する。
- **FR-027**: Homeとチケット一覧は全受付のうち、中止・過去・保持履歴を除く `application_close` だけを期限強調の対象とする。Spec 003 の東京暦日で当日、1〜3日後、4〜13日後を区別し、14日以上先は強調しない。
- **FR-028**: カタログの読み取り失敗と該当受付がない状態を区別する。
- **FR-030**: Eventの削除時はその販売機会も消える。販売機会や対象の存在だけを理由にEvent全体の削除を阻止しない。

- **FR-031**: TicketOpportunityはmilestone 0件でもshared Opportunityとして存在し得る。milestoneが0件の場合、fabricated milestoneやplaceholder rowを作らず、Homeと`/tickets`のplanning projectionにはrowを出さない。このprojection上の不在はOpportunity identityの削除・invalid化・`event_wide`への再解釈を意味しない。
- **FR-032**: 一覧は保持履歴の終了表示より中止を優先する。
- **FR-033**: Opportunityがcurrent `/tickets` planning projectionにrowとして現れ、利用可能なofficial source URLがある場合、その`/tickets` rowは利用者がofficial sourceへ到達できるaccess pathを提供する。zero-milestoneまたはretention外などcurrent projectionにrowを生成しないOpportunityについて、選択表示ではFR-039に従う。source URLはOpportunity identityそのものではなく、URLが存在しない、または利用可能なweb linkとして扱えない場合に架空のlinkやsource accessを補完してはならない。exact copy、link component、styling、browser遷移mechanicsはこの文書で定義しない。
- **FR-034**: `selected_occurrences`のofficial target setは、Occurrenceのstandalone deletionによってsilentに狭められてはならない。selected targetを外す場合は、official target scopeを先にreconcileする。target integrityのためのこの境界は、Event-wide lifecycleのconsequenceやimport mechanicsをこの文書で定義するものではない。
- **FR-041**: `/tickets`の一覧と選択表示は、Spec 005のEV-025・EV-026と同じ判定で、受付に「新着」「更新」の印と出典・最終確認日を出す。受付の主要な内容は公式取り込みの差分判定と同じ項目（表示名、target scope、source URL、memo、親Event、対象Occurrenceの集合、milestone）とする。

### Home の申込期限表示

- **FR-035**: Home の「申し込み期限」にはカタログの全受付から、中止でも期限切れでもない `application_close` を東京暦日の今日から14日後まで両端を含め、件数制限なく締切順に掲載する。期間指定は終了日時を期限とし、元の日程の精度を保つ。
- **FR-036**: 同名・同日でも受付を統合しない。各行から該当受付の選択表示と公演情報へ別々に移動できる。
- **FR-037**: `/tickets` の `view` は現在・次回の `upcoming` と7日間の保持履歴を示す `past` のみ。未指定・不正値は `upcoming` とする。
- **FR-038**: Ticket rowはmilestone typeとsource precisionに沿う日時を同時に示す。post-final rowはeffective cancellationを最優先し、それ以外では`application_close` milestoneとその他のpast milestoneを区別する。前者は申込受付が締め切られたことを、後者はmilestoneの日付が過去であることだけを伝える。具体的な表示文言は本Specで規定しない。renderable official URLがある場合、推測したprovider名ではなくURL hostnameをsourceの比較手掛かりとして示し、既存の公式情報linkを保つ。
- **FR-039**: 選択した受付表示は、公開Opportunity identityで受付を1件選び、受付名・公演・source precisionを保った全milestone・対象を示す。利用可能なHTTP(S)のofficial source URLへの主導線と、別の公演情報・受付一覧導線を提供する。source URLは出典ページであり、販売専用ページであると推測してはならない。URL不在・利用不可時は架空のリンクを作らない。timeline retention外およびzero-milestoneの公開Opportunityも選択表示では読めるが、FR-016/FR-031の一覧投影と保持期間は変えない。存在しない受付とread failureを区別する。
- **FR-040**: 選択表示は単一の有効な公開UUIDを指定し、不正値・重複を推測しない。指定があれば一覧より優先する。URLに個人情報を含めず、共有先でも認証・認可を確認する。

## Key Entities

- **TicketOpportunity**: 1つのEventに属するsharedな販売機会。source固有のdisplay name、target scope、source provenance、milestoneを持つ。
- **Target scope**: Event全体（`event_wide`）または明示したOccurrence集合（`selected_occurrences`）を示すplanning上の対象範囲。
- **Milestone**: 販売機会に関するdate-only、exact datetime、またはwindowの時点・期間。sourceが提供したprecisionを保つ。

- **Effective cancellation**: Eventと対象Occurrenceのcurrent cancellation stateを、target scopeに応じてOpportunityへ集約した表示上の状態。

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: Event-wide、selected-occurrence、source provenance、date-only、exact datetime、windowの各current caseについて、利用者がshared Opportunityの意味を一意に判定できる。
- **SC-003**: Home と一覧で受付の識別と期限強調が一致し、個人の操作履歴に依存しない。

- **SC-005**: timelineの日付・月・orderingの検証はSpec 003で完結し、この文書との重複するtimeline ruleが0件である。
- **SC-006**: 一般利用者はカタログを直接変更できない。
- **SC-007**: Event cancellation、event-wide、全対象中止、部分・未解決対象のcurrent casesを区別し、取りこぼしから全件中止を推測するケースが0件である。
- **SC-008**: post-final retentionは7日目を含めて維持し、8日目に落ちる。cancellationによってこのretentionが短縮されるケースが0件である。
- **SC-009**: Event deletion consequence、zero-milestone projection、`/tickets`のeffective cancellation > retained historyのpriorityが、mechanicsやexact presentation detailに依存せず一意に解釈できる。
- **SC-010**: current `/tickets` planning projectionにrowとして現れ、official source URLが利用可能なOpportunityでは、そのrowからofficial sourceへ到達できる。選択表示のsource accessはFR-039に従い、source URLの有無・利用可否とOpportunity identityを混同せず、架空のsource accessを生成しないことを検証できる。
- **SC-011**: selected targetのofficial scopeがstandalone Occurrence deletionでsilentに狭まらず、target reconciliationを先に行う必要があること、およびselected targetの存在だけではwhole-Event deletionをblockしないことを検証できる。

## Assumptions

- 利用者は既存のauthenticated accountを持ち、EventとOpportunityはcurrent catalogに存在する。
- 利用者向けの日付・時刻の解釈は、timeline authorityであるSpec 003の既存のAsia/Tokyo conventionに従う。
- 販売機会は実際の申込・当落・チケット所持を示さない。
