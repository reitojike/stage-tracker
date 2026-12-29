# Event / Occurrence ライフサイクル現行仕様

**Status**: Current behavior contract
**Scope**: shared Event catalog と、その配下の Occurrence の lifecycle / capability

## Authority Boundary

この文書は、authenticated user が利用する Event / Occurrence catalog の現行の
user-visible / domain semantics における normative authority です。

architecture document は構造、schema・RLS・migration は機械的な enforcement、
runtime と tests は supporting / regression evidence、Issue #559 はこのauthority
cutoverの変更意図をそれぞれ担います。これらの実装詳細をこの文書の仕様として
再定義しません。

## User Scenarios & Testing

### Scenario 1: 共有catalogを閲覧する

authenticated user は、他のuserが所有するものを含めて共有Event catalogと
Occurrenceを閲覧できます。anonymous userにはcatalogの閲覧・変更を提供しません。

### Scenario 2: EventとOccurrenceを区別して予定を扱う

Eventは公演・催しそのもの、OccurrenceはそのEventに属する具体的な公演回です。
Occurrenceは必ず1つのEventに属し、Eventから独立したownerを持ちません。Eventなし
では存在できませんが、Occurrence自身のidentityを持ち、単発の公演もOccurrenceが
1件のEventとして表します。

EventはOccurrenceが0件でも成立します。開催期間だけが確定していて具体的な
公演回が未発表・未登録のEventも、共有catalog上の有効なEventです。

指定したcatalog対象期間とEvent rangeが重なるEventは、Occurrenceの有無にかかわらず
その期間の共有catalog上でdiscoverableです。これは0-occurrence Eventをplanning
surface上で発見可能にするEvent rangeベースのvisibilityであり、genre、group、venue
などのclassification / filter semanticsとは独立しています。

### Scenario 3: Event rangeと公演回の時刻を整合させる

Eventは `Asia/Tokyo` のinclusiveな開始日・終了日によるEvent rangeを持ちます。
rangeはEvent自身のproduct dataであり、Occurrence集合から自動導出しません。
Occurrenceの開演日時のTokyo calendar dateは親Eventのrange内でなければなりません。
range内にOccurrenceのない日を、特別な休演日としては扱いません。

Occurrenceは開演日時を必須とし、開場日時と終演日時は未公表なら未設定のまま
扱えます。設定された値の間では、開場日時 <= 開演日時 <= 終演日時の順序を
満たします。終演日時が別の日に及んでも、Event rangeへの所属判定は開演日時の
Tokyo calendar dateだけで行います。同一Event内で同じ開始instantのOccurrenceを
複数持つことはできません。

選択したTokyo calendar dateに実在するOccurrenceは、Event単位へcollapseせず、
それぞれのOccurrenceと時刻を個別にdiscoverableとします。同日に複数のOccurrenceが
ある場合も、各Occurrenceを開始時刻順に扱い、日ごとの件数を一定とみなしません。
EventのOccurrence collectionも開始時刻順に扱います。

選択日がEvent range内で、その日に実在するOccurrenceがない場合は、Event rangeに
基づくEvent-level fallbackとしてEventをdiscoverableとします。このfallbackは架空の
Occurrenceを生成せず、同じEventに選択日の実在Occurrenceがある場合はそのEventを
fallbackとして重複表示しません。

### Scenario 4: designated catalog creatorがEventを作成する

現行MVPでは、Eventの新規作成は指定されたdesignated catalog creatorに限ります。
作成したauthenticated userがそのEventのownerになります。designationは作成能力
だけを与え、他のuserが所有するEventの管理能力やcatalog全体の権限を与えません。
Event ownerであることは管理能力の境界です。

### Scenario 5: ownerがEvent / Occurrenceを管理する

Event ownerはEventの記述情報（title、venue、参照URL、memo）、Event range、および
配下のOccurrenceの時刻を更新できます。Occurrenceに独立したownerはなく、
Occurrenceの作成・更新・削除権限は
親Event ownerから導出されます。Event owner以外はこれらを管理できません。
owner transferやOccurrenceを別Eventへ付け替える操作は提供しません。
venueはcurrent modelではEvent-levelの情報であり、Occurrence独自のvenueは持ちません。
独立したvenue / time identityが必要な並行公演は、別Eventとして表現します。
識別子、作成日時、ownerなどのsystem-managed identityは通常の管理対象では
ありません。

Event ownerは、Event rangeと影響するOccurrenceの時刻を、最終状態が
containment invariantを満たす別期間へcoordinatedに移動できます。どちらか一方の
中間状態が一時的にinvariant違反となることだけを理由に、正当なcoordinated
rescheduleを恒久的に不可能にしてはなりません。ここではrescheduleを実現する
特定のwrite mechanismや、特定UIがこの操作全体を公開していることは定義しません。

### Scenario 6: cancellationとdeletionを区別する

Cancellationは、公演を中止扱いにする可逆な状態変更です。Event-levelと
Occurrence-levelのcancellationは独立しており、Eventがcancelされる、または
Occurrence自身がcancelされると、そのOccurrenceはeffective cancellation状態に
なります。Eventをuncancelしても、Occurrence自身のcancellationは解除しません。
ownerはcancel / uncancelを行えます。

Deletionは誤登録を除去するhard deleteです。soft delete、trash、restore、監査履歴
としてのDeletionをこのcatalog lifecycleは提供しません。Cancellationによって
既存のdownstream stateを削除・書き換えません。

### Scenario 7: 依存状態があるEvent / Occurrenceを安全に削除する

Occurrenceはownerだけが削除できます。対象Occurrenceにselected TicketOpportunity
targetが1件でも存在する場合、standaloneな削除は拒否され、その状態をcascadeで削除
しません。selected targetを削除対象から外す場合は、official target scopeを先に
reconcileします。最後のOccurrenceを削除してEventが0件の状態になることは許可されます。

Eventはownerだけが削除できます。OccurrenceがないEventは削除できます。子
Occurrenceがある場合は、Eventと子を一体として削除し、部分削除を発生させません。
selected TicketOpportunity targetの存在だけではwhole-Event削除をblockせず、
TicketOpportunityを含むEvent lifecycleのcross-domain consequenceはSpec 008が
定義します。

## Requirements

### Catalog and identity

- **EV-001**: Event catalogはauthenticated user間で共有され、anonymous userには
  catalog read/writeを提供しない。
- **EV-002**: Eventは興行そのもの、OccurrenceはEventに属する具体的な公演回として
  区別される。
- **EV-003**: Occurrenceは必ず1つのEventに属し、親Eventなしでは存在できないが、
  Occurrence自身のidentityを持ち、独立したownerは持たない。
- **EV-004**: EventはOccurrenceが0件でも有効であり、単発の公演はOccurrence 1件の
  Eventで表す。指定したcatalog対象期間とEvent rangeが重なるEventは、Occurrenceの
  有無にかかわらずその期間の共有catalog上でdiscoverableである。このvisibilityは
  genre、group、venueなどのclassification / filter semanticsとは独立する。

### Temporal invariants

- **EV-005**: Event rangeは必須のinclusiveなTokyo calendar date rangeで、開始日 <=
  終了日を満たす。
- **EV-006**: Event rangeはOccurrenceから導出せず、Occurrenceの開演日時のTokyo
  calendar dateは親Eventのrange内にある。
- **EV-007**: 開場日時と終演日時はnullableで、設定値は開場日時 <= 開演日時 <=
  終演日時を満たす。未設定値に暗黙の時刻を補わない。
- **EV-008**: 同一Event内のOccurrenceは開始instantが一意である。

### Creation, ownership, and update

- **EV-009**: Eventの新規作成はdesignated catalog creatorに限られ、作成者がownerに
  なる。
- **EV-010**: Event ownerだけがEventのtitle、venue、参照URL、memo、rangeと配下
  Occurrenceの時刻を更新・管理できる。
- **EV-011**: owner transferおよびOccurrenceの別Eventへの付け替えは提供しない。
- **EV-012**: catalog creator designationは作成能力であり、他ownerのEventの更新権限
  やgenericなadmin / directory能力を意味しない。

### Cancellation and deletion

- **EV-013**: Event-level / Occurrence-level cancellationは独立して可逆であり、
  effective cancellationは両者のいずれかがcancelされた状態である。

- **EV-015**: cancellationはdeletionと異なり、既存のdownstream stateを保持し、
  cascadeで削除・書き換えない。
- **EV-016**: Event / Occurrenceのhard deletionはowner-onlyで、selected
  TicketOpportunity targetがあるOccurrenceのstandalone削除を拒否する。selected
  targetを対象範囲から外す場合は、official target scopeを先にreconcileする。
- **EV-017**: Event削除は0件のEventを許可し、子を含む場合はEventと子をatomicに
  削除する。selected TicketOpportunity targetの存在だけを理由にwhole-Event削除を
  拒否せず、そのTicketOpportunityのlifecycle consequenceは
  Spec 008に委譲する。

### Catalog read semantics

- **EV-018**: 選択したTokyo calendar dateに実在するOccurrenceは、Occurrence単位で
  個別にdiscoverableであり、その時刻を扱える。実在しないOccurrenceを生成しない。
- **EV-019**: 選択日の実在OccurrenceとEvent detailのOccurrence collectionは、
  開始時刻順に扱う。
- **EV-020**: 選択日に実在Occurrenceがなくても、選択日がEvent range内ならEventは
  Event-level fallbackとしてdiscoverableである。このfallbackは架空のOccurrenceを
  生成せず、選択日の実在OccurrenceがあるEventを重複させない。
- **EV-021**: 同日に複数のOccurrenceを持つことができ、各Occurrenceはdistinctなまま
  扱う。日ごとのOccurrence件数を一定とせず、Event単位へcollapseしない。
- **EV-022**: Event ownerであることはEvent / Occurrenceのmanagement capabilityを
  与える。
- **EV-023**: venueはEvent-level product informationであり、Occurrenceは独立した
  venueを持たない。独立したvenue / time identityが必要な並行公演は別Eventで表す。
- **EV-024**: Event ownerは、Event rangeと影響するOccurrenceの時刻を、最終状態が
  containment invariantを満たす別期間へcoordinatedに移動できる。中間状態の一時的な
  invariant違反だけを理由に、正当なcoordinated rescheduleを恒久的に拒否しない。
- **EV-025**: Event detailは、Eventの追加から14日以内なら「新着」、それより前に
  追加されたEventの主要な内容（公式取り込みの差分判定と同じ項目: title、venue、
  source URL、memo、Event range、Occurrenceの開始・終了・開場時刻）が14日以内に
  変わったなら「更新」の印を出す。両方に当たる場合は「新着」だけを出す。中止と
  分類（genre / group）の変更は「更新」に含めない。
- **EV-026**: 公式取り込みの照合結果がある場合、Event detailは出典と最終確認日を
  表示する。最終確認日は完了した取り込みが公式ページとEventを照合した日であり、
  内容に変更がなかった照合でも進む。表示の文言は、内容が変わった日と誤読させない。
  この印・表示は利用者ごとの既読状態や表示設定を持たない。

### Cross-route identity of one performance

- **EV-027**: 複数の公式経路（グループごとのお知らせ、スケジュール等）が同じ公演を
  掲載する場合、公演は1つのEventとして扱い、出演するすべてのgroupをそのEventに
  紐付ける（Issue #1166）。
  - 照合は、公演名の核（先頭の日付・曜日、『』「」の外側の告知文、「＠会場」以降、
    「出演決定」等の定型句を除いた部分）、開始日、会場で行う。照合専用であり、保存
    するtitleは変えない。会場や開始時刻が片側に無いことは不一致ではなく情報なしと
    して扱う。
  - 自動で同一と確定するのは、公式IDの一致（統合済みの別経路の公式IDを含む）と、
    会場が一致し開始時刻を共有する一意の既存Eventに限る。公演名の核・開始日・会場
    の一致や意味的照合の一致は統合先の候補として示し、確認者が統合先を確定する
    まで反映しない。同日・同じ公演名の核でも、双方に示された開始時刻が1つも重なら
    ない場合、会場が明確に異なる場合、一致する候補が複数ある場合、手動登録Event
    が候補に含まれる場合は、自動で統合しない。
  - 統合先に別経路の内容を反映するとき、titleはスケジュール系経路（公演名そのもの）
    の表記を優先し、お知らせ系経路の告知文titleは採用しない。同格なら統合先の
    titleを保つ。venueは値のある側を採用し、両方にある場合は統合先を保つ。
    Occurrenceは開始時刻の完全一致で重複を除いた和集合、Event rangeは両方を含む
    範囲とする。genreは統合先を保つ。groupは和集合とし、統合先に付いていたgroupを
    別経路の反映で外さない。代表の出典（source URL / memo）は統合先のものだけを
    保つ。
  - 統合済みの別名を持つEventでは、代表経路自身の更新でもgroupは和集合とし、他経路の
    groupを暗黙に外さない。スケジュール系の別名があるとき、お知らせ系の代表経路の
    更新で現在の公演名titleを告知文へ戻さない。代表経路自身の日時・会場・出典等の
    通常更新は従来どおりとする。別名を持たない同じ経路の更新ではgroupを新しい内容で
    置き換える。
  - 既存のEvent同士を統合した場合、統合元は統合先を示す印（`merged_into_event_id`）
    を持つ。統合元は公演の中止ではないため、利用者に「中止」として見せない。印の
    あるEventは、カタログの一覧・グループや会場の絞り込みの選択肢・詳細・
    `catalog_api` のいずれにも出さず、詳細URLに直接来た場合は「見つからない」表示
    とする。印のない通常の取消Eventは、従来どおり「中止」として表示する。印は
    運用者専用の手段だけが設定し、利用者（Eventのownerを含む）は設定も解除も
    できない。
  - 既存のEvent同士の統合は、運用者専用の手段で1つの統合先に寄せる。統合元は
    取消され、統合先を示す印を持ち、自身の公式IDは統合先の別名になる。取消された
    統合元はその公式IDで解決されないため、以後の取り込みでは統合元の公式IDが
    別名経由で統合先に解決され、経路をまたいだ反映（上記の規則）として計画される。
    groupは統合元のものを足した和集合とする。Occurrenceは別Eventへ付け替えない
    （EV-011）。統合先に無い開始時刻の統合元Occurrenceだけを統合先に新しい
    Occurrenceとしてコピーし、統合先のEvent rangeをそれを含むよう広げる。統合元の
    Occurrence・group・公式IDは取消された統合元にそのまま残る（EV-015）。
  - 統合は、事前に確認した各Eventの内容（公式ID、title、Event range、group、
    取消されていないOccurrenceの開始時刻）が現在の内容と一致する場合だけ適用する。
    手動登録Event、取消済みまたは統合済みの統合先、ownerの異なるEvent、別のEventの
    別名になっている公式ID、統合元に付いたチケット等の下流状態がある場合は適用
    しない。同じ統合の再適用は何も変えず、途中まで統合された状態は自動で補修しない。

### 公式情報の確認

確認者は取り込み元・実行・状態で候補を絞り込み、日時・会場・販売締切の現状と提案を一覧で比較できる。
同じ実行で人が個別に選んだ候補だけを、確認ダイアログの承認後に順に承認・反映開始する。
初期選択は空とし、終演時刻の追加・注記付き時刻・再確認対象・同一性未解決の候補は個別に扱う。
各反映は最新のカタログと照合し、失敗は候補別に表示する。再読み込み後も反映処理中の候補の結果を確認できる。
受付の紐づけ待ちでは取得元を問わず、公演年・会場・公演名から最大5件の候補を提示し、人が確定する。

## Cross-domain Boundary

- 参加・招待機能は廃止済みで、関連するテーブルは Issue #1146 で削除した。
  参加・招待による削除制約は存在しない。

- Event rangeとcatalog対象期間のoverlapによるEvent visibilityはこの文書が定義する。
  genre、group、venueのclassification、facet / filter composition、option universe、
  filter persistenceは [`Catalog classification / filter Living Spec`](../011-catalog-classification-filter/spec.md)
  が定義する。Event-level venue value と owner write は引き続きこの文書の責務である。
- Personal Schedule、Calendar / Homeの各domain lifecycleはこの文書に含めない。
  TicketOpportunityについては、selected targetによるstandalone Occurrence削除の
  safety boundaryだけを定義し、official target integrityとEvent deletion consequence
  はSpec 008に委譲する。各domainのauthorityと合成ルールを横断的に再定義しない。

## Scope Boundaries

この仕様は、共有Event catalogにおけるEvent / Occurrenceのidentity、temporal
invariant、creation / ownership / update capability、selected-date / Event-detail catalog
read semantics、cancellation、Event rangeによるcatalog
visibility、deletion safety
の現行semanticsを扱います。

route、file、SQL、RPC、RLS、Supabase client、UI layout、data-access architecture、
migration history、classification/filter、Participation lifecycleの実装詳細は
扱いません。

## Success Criteria

- **SC-001**: EventとOccurrenceのidentity / temporal / ownership boundaryが、0件の
  Occurrence、nullableな時刻、Tokyo date rangeを含めて一意に説明できる。
- **SC-002**: designated creatorによる作成、ownerによる更新、owner以外の非管理という
  capability結果が、EventとOccurrenceの両方で検証可能である。
- **SC-003**: cancellationとhard deletionが、可逆性・依存stateの保持・削除拒否の
  観点で混同なく検証可能である。
- **SC-004**: selected TicketOpportunity targetが
  ある場合のstandalone Occurrence削除安全性が、部分削除やdownstream cascadeを許さない
  結果として検証可能である。
- **SC-005**: Catalog classification/filterとParticipation lifecycleをこの文書へ
  重複して取り込まず、各authorityへの境界参照だけで現行責務を追跡できる。Catalog
  classification/filterは [Spec 011](../011-catalog-classification-filter/spec.md) が
  authorityである。

- **SC-007**: Event rangeとcatalog対象期間が重なるEventが、Occurrence 0件を含めて
  discoverableであり、classification / filter semanticsとは別のauthorityであることを
  検証可能である。
- **SC-008**: 選択日の実在Occurrenceが個別・開始時刻順にdiscoverableであり、複数件を
  collapseせず、実在しない日はEvent-level fallbackだけを表示して架空Occurrenceを
  生成しないことを検証可能である。
- **SC-009**: Event detailのOccurrence collectionも開始時刻順であり、Event ownerの
  management capability、および
  Event-level venueとOccurrence-level identityの境界を混同しないことを検証可能である。
- **SC-010**: Event rangeと影響するOccurrenceの時刻を同時に別期間へ移す正当な
  coordinated rescheduleが、最終状態のcontainment invariantを満たす限り、中間状態の
  一時的な違反だけを理由に恒久的に不可能とされないことを検証可能である。
- **SC-011**: selected TicketOpportunity targetがstandalone Occurrence削除を阻止し、
  target scopeのreconciliation後に削除可能となる一方、selected targetの存在だけでは
  whole-Event削除を阻止しないことを検証可能である。

## Assumptions

- 利用者はauthenticated accountを持ち、Eventは共有catalogに属する。
- date/timeの表示・解釈はrepositoryのAsia/Tokyoの現行挙動に従う。
- Event / Occurrenceの機械的なenforcementは、現行schema・RLS・runtime・testsが担う。
- ownership transfer、Occurrence-levelの別Event移動、削除履歴は現行scopeに含まない。
