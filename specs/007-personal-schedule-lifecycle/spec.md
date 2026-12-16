# Personal Schedule ライフサイクル現行仕様

**Status**: Current behavior contract
**Scope**: Eventから独立したPersonal Schedule entryのidentity、時間表現、blocking、owner lifecycle、段階的廃止に伴う画面からの到達可能性と Calendar / Home への非表示境界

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
各段階で本仕様を改訂します。現在は第1段階の「新規作成の停止」（Issue #1036）、第2段階の
「ICS 書き出しによる移行手段の提供」（Issue #1037）に続き、第3段階の「画面の削除」
（Issue #1038）を実施した状態です。残るのは第4段階の「テーブル・RLS・RPC の削除」です。

- 新しい entry の作成は受け付けません。作成の導線は提供せず、予定の追加を求める画面では
  「予定は Google カレンダーへ」の趣旨の案内を表示します。画面を経由しない作成要求もサーバー側で拒否します。
- 個人予定まわりの画面（予定の詳細・編集、共有相手の管理、ICS 書き出し）は削除されました。
  既存の entry は製品の画面からは閲覧、編集、削除できず、Calendar / Home にも表示されません。
- ICS 書き出しによる移行手段の提供は第2段階で終了しました。書き出し画面は削除され、
  書き出しは提供されません。
- entry のデータ自体は第4段階で削除されるまで残りますが、製品のいずれの画面からも到達できません。
- 以下の Scenario と Requirements は、entry が持つ意味（identity、時間表現、blocking）と、
  画面削除後の到達可能性を定義します。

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
- blockingがfalseのentryは、空き時間をblockする予定としては扱いません。

all-dayでもtime-boundedでも、blockingのtrue / falseを選択できます。

### Scenario 6: 既存entryは画面から管理できない

第3段階の画面削除により、ownerを含むすべての利用者は、製品の画面から既存entryを
閲覧、編集、削除できません。entryの管理画面は存在せず、Calendar / Home にも entry は
表示されません。

entryのデータは第4段階（テーブル・RLS・RPC の削除）で取り除かれるまで残りますが、
それは製品の lifecycle 操作として公開されるものではありません。

### Scenario 7: 新しいentryを作成しようとすると Google カレンダーへ案内される

利用者は新しいentryを作成できません。Calendarには予定を追加する導線を出さず、
空表示の案内として新しい予定は Google カレンダーに登録するよう案内します。予定を追加する
画面自体が削除されているため、その画面を直接開くこともできません。画面を経由しない
作成要求も、entryを作らずに拒否します。

この文書は、別の利用者にentryを見せるためのsharing、recipientのprivacy、共有相手の
操作については定義しません。現行のsharing / recipient privacy authorityは
[Personal Schedule sharing / recipient privacy Living Spec](../012-personal-schedule-sharing-privacy/spec.md)
です。

### Scenario 8: ICS 書き出しによる移行（提供終了）

第2段階では、利用者は自分が owner の既存entryをまとめて ICS 形式（RFC 5545）のファイルに
書き出し、本人の Google カレンダーへ取り込む移行手段が提供されていました。

第3段階の画面削除により書き出し画面は削除され、書き出しは提供されません。第2段階までに
書き出して取り込んだ予定は Google カレンダー側に残り、stage-tracker 側の変更の影響を
受けません。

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
- **PS-011**: 第3段階の画面削除以降、ownerを含むすべての利用者は製品の画面から既存entryを
  閲覧、編集、削除できない。新しいentryの作成はPS-018に従い受け付けない。
- **PS-012**: owner以外の利用者はentryのlifecycleを編集・削除できない。
- **PS-013**: entryの削除は不可逆な完全削除であり、復元や削除履歴をcurrent lifecycleへ
  導入しない。残存データの物理的な削除は第4段階（テーブル・RLS・RPC の削除）で行う。

### Creation stop

- **PS-018**: 新しいentryの作成は受け付けない。製品は作成の導線を提供せず、予定の追加を求める
  画面ではGoogle カレンダーへの案内を表示する。画面を経由しない作成要求もentryを作らずに拒否する。

### Migration export

ICS 書き出しによる移行手段は第2段階で提供され、第3段階の画面削除で提供を終了した。
現行の要件としては維持しない。経緯は段階的廃止の節と Scenario 8 に記録する。

## Calendar / Home Boundary

- **PS-014**: CalendarはPersonal Schedule entryを表示しない。表示するのはParticipation
  （参加する公演回）だけであり、entryをEvent / OccurrenceまたはParticipationへ変換することもない。
- **PS-015**: （廃止）Calendar上のentry表示は第3段階で終了した。
- **PS-016**: Homeの「直近の予定」はParticipationだけを合成し、Personal Schedule entryを
  表示しない。
- **PS-017**: Personal Schedule entryとEvent / Occurrenceの product concept上の独立性は
  維持される。どちらのsurfaceもEventに紐付かないentryへEvent由来の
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
- **SC-004**: 既存entryが製品の画面から閲覧・編集・削除できず、owner以外のlifecycle
  非変更も維持されることを検証できる。
- **SC-007**: 新しいentryの作成が画面とサーバー側の両方で受け付けられず、Google カレンダーへの
  案内が表示されることを検証できる。
- **SC-008**: （終了）ICS 書き出しは第2段階で提供され、第3段階で提供を終了した。
- **SC-005**: Calendar / HomeがPersonal Schedule entryを表示せず、Participationだけを
  表示することを検証できる。
- **SC-006**: sharing / recipient privacyとdata-access / transport / implementation詳細が
  この文書に混入せず、別のauthority境界へ追跡できる。

## Assumptions

- 利用者はauthenticated accountを持ち、既存entryの作成者がownerです。
- date / timeの解釈は、現行のAsia/Tokyo calendar dateとabsolute instantの境界に従います。
- schema、RLS、runtime、testsはこのcurrent behaviorを機械的にenforce / verifyする supporting
  evidenceです。
- sharing / recipient privacyの専用Living Specは、Personal Schedule lifecycleとは別の
  bounded semantics boundaryとして materializeされます。
