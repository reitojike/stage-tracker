# Personal Schedule ライフサイクル現行仕様

**Status**: Current behavior contract
**Scope**: Eventから独立したPersonal Schedule entryのidentity、時間表現、blocking、owner lifecycle、Calendar / Homeへの合成境界

## Authority Boundary

この文書は、Personal Schedule entryの現行のuser-visible / domain semanticsにおける
normative authorityです。既存のruntime、schema、RLS、testsはこの仕様を実装・検証する
supporting evidenceであり、implementation detailをこの文書で再定義しません。

Calendar / Homeは、このentryを既存の計画情報と合成して表示するcomposition surfaceです。
それらの画面構成や読み取り方法を、この文書の仕様として定義しません。

## 段階的廃止の現在の段階（役割分担の見直し・Issue #1023 / #1028 / #1036 / #1037）

個人予定（Personal Schedule）は 2026-12-14 の決定により段階的に廃止しています。予定の閲覧・管理は
Google カレンダー側へ寄せる方針であり、「参加する」操作による Google カレンダーへの一度だけの登録は
[「参加する」操作による Google カレンダー登録仕様（Spec 014）](../014-attendance-google-calendar-registration/spec.md) に定めています。

廃止は、新規作成の停止、既存個人予定の ICS 書き出しによる移行手段の提供、
画面の削除、テーブル・RLS・RPC の削除という移行順序に沿って別 Issue で段階的に行い、
各段階で本仕様を改訂します。現在は第1段階の「新規作成の停止」（Issue #1036）と、第2段階の
「ICS 書き出しによる移行手段の提供」（Issue #1037）を実施した状態です。

- 新しい entry の作成は受け付けません。作成の導線は提供せず、予定の追加を求める画面では
  「予定は Google カレンダーへ」の趣旨の案内を表示します。画面を経由しない作成要求もサーバー側で拒否します。
- 既存の entry は、この段階では従来どおり閲覧、編集、削除でき、Calendar / Home にも表示されます。
- 利用者は、自分が owner の既存 entry を ICS 形式のファイルに書き出し、本人の Google カレンダーへ
  取り込めます（Scenario 8）。同期による自動複製は行いません。
- 以下の Scenario と Requirements は、既存 entry が持つ意味と、既存 entry に対して維持される操作を定義します。

## User Scenarios & Testing

### Scenario 1: Eventから独立した個人予定を持つ

既存のPersonal Schedule entryは、EventやOccurrenceの作成・選択とは無関係に登録された
利用者自身の予定です。entryは固有のidentityを持ち、Event / Occurrenceへの従属や
自動的な紐付けを持ちません。新しいentryの登録は停止しています（Scenario 7）。

entryの作成者がそのentryのownerです。entryのlifecycle identityは、後からCalendarや
Homeに表示されたこと、または他の利用者へ共有されたことによって変わりません。

### Scenario 2: 自由な件名と予定内容を登録する

entryには、利用者が入力した空でないfree-formのtitleがあります。固定されたカテゴリや
固定された種別の語彙を持つモデルではありません。必要に応じてmemoも保持できます。

### Scenario 3: all-dayの予定を登録する

entryは、Asia/Tokyoのcalendar dateによるall-dayの時間表現を持てます。開始日と終了日
は両端を含む範囲で、開始日と終了日が同じsingle-dayと、終了日が後の日付になる
multi-dayの両方を表現できます。終了日は開始日より前にはなりません。

### Scenario 4: time-boundedの予定を登録する

entryは、開始instantを持つtime-boundedの時間表現を持てます。終了instantは未確定の
ままでもよく、その場合に暗黙の終了時刻を補いません。終了instantを持つ場合は、開始
instantと同じ時刻または後の時刻です。

all-dayとtime-boundedはentryが持つ時間表現の別々の形であり、1つのentryを両方の形で
同時に扱いません。

### Scenario 5: blockingを予定の時間表現から独立して扱う

entryは、時間表現から導出されないblocking属性を持ちます。

- blockingがtrueのentryは、その時間帯を空き時間として扱わず、event予定を入れたくない
  時間として扱います。
- blockingがfalseのentryはCalendar等に予定として表示できますが、空き時間をblockする
  予定としては扱いません。

all-dayでもtime-boundedでも、blockingのtrue / falseを選択できます。

### Scenario 6: ownerがentryを管理する

ownerは自分の既存entryを編集、削除できます。編集ではtitle、memo、blocking、時間表現
を更新できます。owner以外の利用者はentryのlifecycleを編集・削除できません。

削除はentryを完全に取り除く不可逆な操作です。削除済みのentryを復元したり、削除履歴を
Personal Scheduleの現行lifecycleとして扱ったりしません。

### Scenario 7: 新しいentryを作成しようとすると Google カレンダーへ案内される

利用者は新しいentryを作成できません。Calendarには予定を追加する導線を出さず、
以前の導線の位置に新しい予定は Google カレンダーに登録するよう案内します。予定を追加する
画面を直接開いた場合も作成フォームは表示せず、新規作成が終了したことと Google カレンダーへの
案内を表示します。画面を経由しない作成要求も、entryを作らずに拒否します。
既存entryの閲覧、編集、削除と、Calendar / Homeでの表示はこの停止の影響を受けません。

この文書は、別の利用者にentryを見せるためのsharing、recipientのprivacy、共有相手の
操作については定義しません。現行のsharing / recipient privacy authorityは
[Personal Schedule sharing / recipient privacy Living Spec](../012-personal-schedule-sharing-privacy/spec.md)
です。

### Scenario 8: 既存の個人予定を ICS で書き出して Google カレンダーへ移す

利用者は、自分が owner の既存entryをまとめて ICS 形式（RFC 5545）のファイルに書き出せます。
書き出しは利用者が自分で Google カレンダーへ取り込む移行手段であり、stage-tracker から
Google カレンダーへ自動で複製・同期するものではありません。

- 書き出しには、利用者自身が owner の entry だけが含まれます。他の利用者の entry は、
  自分に共有されて閲覧できるものであっても含まれません。
- all-day の entry は、Asia/Tokyo の開始日から終了日までの終日予定として、取り込み先で同じ日付に
  再現されます。time-bounded の entry は、開始・終了の instant が取り込み先で同じ時刻として再現されます。
  終了が未確定の entry に暗黙の終了時刻は補いません。
- title は予定の件名として、memo は予定の説明として書き出されます。
- blocking=true の entry は取り込み先で「予定あり」、blocking=false の entry は「空き時間」として
  扱われる形で書き出されます。
- 書き出し画面には、Google カレンダーへの取り込み手順と、共有の切り替えの案内を表示します。
  共有の切り替え案内の意味は
  [Personal Schedule sharing / recipient privacy Living Spec](../012-personal-schedule-sharing-privacy/spec.md)
  が所有します。
- 書き出しは entry を変更・削除しません。取り込み後に stage-tracker 側で entry を変更しても、
  取り込み済みの予定へは反映されません。
- entry を読み取れなかった場合は、0件の書き出しと区別できない空のファイルを渡さず、失敗を表示します。

## Requirements

### Identity and independence

- **PS-001**: Personal Schedule entryはEvent / Occurrenceとは独立したidentityを持ち、
  Event / Occurrenceの存在、選択、変更に依存しない。
- **PS-002**: entryの作成者がownerであり、Calendar / Homeへの表示やsharingによって
  entryのownerまたはidentityは変化しない。ownership transferはcurrent Personal Schedule
  lifecycle operationではない。
- **PS-003**: entryは固定カテゴリや固定種別を持たず、空でないfree-form titleを持つ。
- **PS-004**: memoはentryに付随する任意の内容として扱い、entryのidentityや時間表現を
  置き換えない。

### Temporal forms

- **PS-005**: entryはall-dayまたはtime-boundedのいずれか1つの時間表現を持つ。
- **PS-006**: all-dayはAsia/Tokyoのcalendar dateによるinclusiveな開始日・終了日範囲で、
  single-dayとmulti-dayを表現できる。開始日は終了日以前である。
- **PS-007**: time-boundedは開始instantを必須とし、終了instantを未確定のまま保持できる。
  終了instantがある場合は開始instantより前にならない。
- **PS-008**: time-boundedの終了instantが未確定の場合、製品は暗黙の終了時刻を補わない。

### Blocking and ownership

- **PS-009**: blockingは時間表現から独立したentry属性であり、all-day / time-boundedの
  どちらにも設定できる。
- **PS-010**: blocking=trueはentryの時間を空き時間として扱わない意味を持ち、
  blocking=falseは表示されても空き時間をblockしない意味を持つ。
- **PS-011**: ownerは自分の既存entryを編集、削除できる。新しいentryの作成はPS-018に従い受け付けない。
- **PS-012**: owner以外の利用者はentryのlifecycleを編集・削除できない。
- **PS-013**: entryの削除は不可逆な完全削除であり、復元や削除履歴をcurrent lifecycleへ
  導入しない。

### Creation stop

- **PS-018**: 新しいentryの作成は受け付けない。製品は作成の導線を提供せず、予定の追加を求める
  画面ではGoogle カレンダーへの案内を表示する。画面を経由しない作成要求もentryを作らずに拒否する。
  この停止は既存entryの閲覧、編集、削除、Calendar / Homeでの表示を変えない。

### Migration export

- **PS-019**: 利用者は自分が owner の既存entryを ICS 形式（RFC 5545）で書き出せる。書き出しは
  利用者本人の Google カレンダーへの取り込みを前提とした移行手段であり、自動の複製・同期を行わない。
- **PS-020**: 書き出しには利用者自身が owner の entry だけを含め、自分に共有された entry を含む
  他の利用者の entry を含めない。書き出しの対象者は認証済みの利用者本人であり、他の利用者を指定して
  書き出す手段を提供しない。
- **PS-021**: 書き出しは all-day の開始日・終了日（inclusive）、time-bounded の開始・終了 instant、
  title、memo を取り込み先で再現できる形で表し、終了未確定の time-bounded entry に暗黙の終了時刻を
  補わない。blocking は取り込み先の「予定あり／空き時間」の区別として表す。
- **PS-022**: 書き出し画面は Google カレンダーへの取り込み手順と共有の切り替えの案内を表示する。
  読取に失敗した場合は空の書き出しを成功として渡さない。書き出しは entry の lifecycle を変えない。

## Calendar / Home Boundary

- **PS-014**: CalendarはParticipationとPersonal Scheduleを同じ予定表示面へ合成するが、
  Personal Schedule entryをEvent / OccurrenceまたはParticipationへ変換しない。
- **PS-015**: Calendar上のentry表示は、entry自身のall-day / multi-day / time-boundedの
  時間表現とblockingを反映する。Calendarへの表示はentryのlifecycle操作権限を拡張しない。
- **PS-016**: Homeは、Personal ScheduleとParticipationを「直近の予定」として合成できるが、
  その合成はentryのidentity、owner、時間表現、blockingを変更しない。
- **PS-017**: Calendar / Homeの合成は、Personal Schedule entryとEvent / Occurrenceの
  product concept上の独立性を保つ。どちらのsurfaceもEventに紐付かないentryへEvent由来の
  lifecycle意味を付与しない。

## Cross-domain Boundary

Personal Scheduleのsharing、recipient privacy、共有相手のcapabilityは、この文書の
scope外です。現行semanticsは
[Personal Schedule sharing / recipient privacy Living Spec](../012-personal-schedule-sharing-privacy/spec.md)
がauthorityです。この文書は、sharingの有無がentryのidentity、owner、時間表現、blocking、
Calendar / Homeでの合成境界を変えないことだけを前提とします。

ParticipationのstatusやvisibilityはParticipationのLiving Specが定義します。Event /
Occurrenceのlifecycleは[Event / Occurrence Living Spec](../../specs/005-event-occurrence-lifecycle/spec.md)
がauthorityです。この文書は、Personal Schedule entryをそれらのdomainのstateとして再定義
しません。

## Scope Boundaries

この仕様は、Event-independent Personal Schedule entryのcurrent lifecycle semanticsを
扱います。entry identity、free-form title、memo、all-day / multi-day all-day /
time-bounded、blocking、owner capability、Calendar / Homeとの意味上のboundaryを対象と
します。

sharing / recipient privacy、data read strategy、paging、entryLookup、RPC、SQLSTATE、
RLS、schema、form / UI implementation、route、file pathはこの文書の仕様として扱いません。

## Success Criteria

- **SC-001**: Event / Occurrenceに依存しないentry identityとowner境界を、Calendar / Home
  への表示有無と混同せず説明・検証できる。
- **SC-002**: free-form title、all-dayのsingle-day / multi-day、time-boundedの未確定終了を
  含む全てのcurrent temporal formを、暗黙の固定種別や終了時刻なしに検証できる。
- **SC-003**: blockingのtrue / falseが時間表現から独立し、空き時間の扱いの違いとして検証
  できる。
- **SC-004**: ownerの既存entryのedit / deleteと、owner以外のlifecycle非変更を検証できる。
- **SC-007**: 新しいentryの作成が画面とサーバー側の両方で受け付けられず、Google カレンダーへの
  案内が表示され、既存entryの閲覧・編集・削除が維持されることを検証できる。
- **SC-008**: 書き出した ICS が all-day / time-bounded の日時、title、blocking を再現し、
  他の利用者の entry を含まず、取り込み手順と共有の切り替え案内が表示されることを検証できる。
- **SC-005**: Calendar / HomeがPersonal Scheduleを他の予定情報と合成して表示しても、
  entryのidentity、ownership、時間表現、blockingを変更しないことを検証できる。
- **SC-006**: sharing / recipient privacyとdata-access / transport / implementation詳細が
  この文書に混入せず、別のauthority境界へ追跡できる。

## Assumptions

- 利用者はauthenticated accountを持ち、既存entryの作成者がownerです。
- date / timeの解釈は、現行のAsia/Tokyo calendar dateとabsolute instantの境界に従います。
- schema、RLS、runtime、testsはこのcurrent behaviorを機械的にenforce / verifyする supporting
  evidenceです。
- sharing / recipient privacyの専用Living Specは、Personal Schedule lifecycleとは別の
  bounded semantics boundaryとして materializeされます。
