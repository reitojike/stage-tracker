# Personal Schedule sharing / recipient privacy 現行仕様

**Status**: Current behavior contract

**Scope**: Personal Schedule entry の sharing、recipient capability、visibility と
recipient privacy boundary

## Authority Boundary

この文書は、Personal Schedule entry を owner が特定の recipient へ共有するときの
current product behavior と recipient privacy boundary の normative authority です。
sharing は entry の lifecycle や identity を置き換えず、entry 単位・recipient 単位の
visibility grant として扱います。

[Personal Schedule lifecycle Living Spec](../007-personal-schedule-lifecycle/spec.md) は、
entry identity、Event / Occurrence からの独立性、時間表現、blocking の意味、owner の
create / edit / delete、および Calendar / Home composition の authority です。この文書は
それらを再定義せず、sharing がそれらを変えない境界だけを定義します。

cross-screen UX convention は [`docs/ux-ui.md`](../../docs/ux-ui.md) が所有します。
Share Sheet、recipient list、loading / error / empty state、成功・失敗の exact presentation
と copy は current runtime と tests が所有します。runtime、schema、RLS、read / write
boundary、migration、RPC、action、component、route、tests は current behavior を裏付ける
supporting evidence であり、この文書へ mechanics として再定義しません。

## 段階的廃止の現在の段階（役割分担の見直し・Issue #1023 / #1028 / #1036 / #1037）

個人予定の共有（Personal Schedule sharing）は 2026-12-14 の決定により段階的に廃止しています。予定の共有は
Google カレンダー側で完結させる方針であり、「参加する」操作による Google カレンダーへの一度だけの登録は
[「参加する」操作による Google カレンダー登録仕様（Spec 014）](../014-attendance-google-calendar-registration/spec.md) に定めています。

廃止は、新規作成の停止、既存個人予定の ICS 書き出しによる移行手段の提供、
画面の削除、テーブル・RLS・RPC の削除という移行順序に沿って別 Issue（#1036〜#1039 等）で段階的に行い、
各段階で本仕様を改訂します。現在は第1段階の「新規作成の停止」（Issue #1036）、第2段階の
「ICS 書き出しによる移行手段の提供」（Issue #1037）に続き、第3段階の「画面の削除」
（Issue #1038）を実施した状態です。残るのは第4段階の「テーブル・RLS・RPC の削除」です。

- 新しい共有の付与は受け付けません。画面を経由しない共有要求もサーバー側で拒否します。
- 個人予定まわりの画面（予定の詳細・編集、共有相手の管理）は削除されました。既存の共有は
  製品の画面からは閲覧できず、owner による個別解除、recipient の自己離脱の操作も画面からは行えません。
  Home / Calendar にも共有された予定は表示されません。
- 個人予定の ICS 書き出しは第2段階で提供を終了しました。書き出し画面の共有切り替え案内も
  表示されません。
- 共有のデータ自体は第4段階で削除されるまで残りますが、製品のいずれの画面からも到達できません。
- 以下の Scenario と Requirements は、既存の共有が持つ意味（grant の semantics）と、
  画面削除後の到達可能性を定義します。

## User Scenarios & Testing

### 現在の共有操作と閲覧条件

新しい共有の追加は停止しています（PSH-023）。既存の共有は、停止前に owner が登録済みの相手を
選んで追加したものです。共有相手登録の申請・承認・呼び名・登録解除は
[Spec 013](../013-schedule-contact-registration/spec.md) が所有します。
旧email入力による共有へは戻しません。

共有を通じた閲覧には、予定ごとの明示共有に加え、その共有に対応する現在の有効な登録関係と、
owner・recipient 双方の有効なaccount が必要です。共有の存在だけでは閲覧できません。
第3段階の画面削除以降は、予定の画面自体が存在しないため、共有を通じた閲覧も含め、
個人予定は製品の画面から閲覧できません。既存共有から相互承認を自動生成せず、
登録解除後の再登録で過去の共有を復活させません。

### Scenario 1: private entry を特定の recipient と共有する

Personal Schedule entry は private by default です。sharing は entry 単位かつ recipient
単位の visibility grant であり、share によって entry の owner、identity、時間表現、
blocking、lifecycle は変わりません。recipient は owner にはなりません。

sharing を開始できたのは entry の owner だけで、本人が参加する有効な登録関係から相手を
選択していました。現在は新しい共有を受け付けません。メールやraw internal user UUIDを共有先キーとして入力させず、
generic directory、全利用者の一覧、partial / fuzzy lookup、generic email-to-user lookup を提供しません。
初回の登録申請にだけ使う完全一致メールと、その存在推測を抑える受付は Spec 013 の責務です。

registered account だけが recipient になれます。self-share、pending account、external
share、external email delivery は current behavior ではありません。

### Scenario 2: share は即時の visibility grant である

既存の share は、成立した時点で即時に visibility を付与したものです。
登録時の相手本人の承認と、予定ごとの明示共有は別です。予定ごとのrecipient approval、
Invitation、pending acceptance state machine はありません。登録だけでは予定を公開しません。

同じ entry と recipient の active share は一つです。duplicate grant や share-history event は
ありません。新しい共有と再共有は受け付けません（PSH-023）。

### Scenario 3: owner が recipient を確認・revoke する（画面からは行えない）

第3段階の画面削除以前は、owner は自分が管理する entry について、existing shared recipients を
bounded に確認でき、recipient を revoke できました。revoke は対象 recipient の visibility
だけを解除し、entry 本体、owner、他の recipient には影響しない操作でした。

画面削除以降、entry の画面自体が存在しないため、owner は画面から recipient を確認・
revoke できません。残存する share relation は第4段階でデータごと取り除かれます。

### Scenario 4: recipient は read と self-leave だけを行う（画面からは行えない）

第3段階の画面削除以前は、recipient は shared entry の current content を read でき、
自分自身の share relation だけを self-leave できました。entry content の edit、
entry lifecycle の変更、recipient の追加、他 recipient の revoke はできませんでした。

画面削除以降、recipient は画面から shared entry を read できず、self-leave の操作も
行えません。

### Scenario 5: recipient が読む内容と privacy boundary

recipient に見えるのは busy-only projection ではなく、entry 自身の current schedule content
です。recipient 別の field subset や permission set は current behavior ではありません。

blocking は entry 自身の既存 state をそのまま共有結果として読みます。この sharing model
は recipient 別の blocking override や recipient 独自の blocking value を導入しません。

normal detail read では、non-owner に existing but non-visible entry と nonexistent entry
を区別させません。owner は自分の entry の bounded recipient projection を読めますが、
recipient および unrelated user は他 recipient や unrelated な share relation を enumerate
できません。

owner が entry を hard-delete した場合、entry 自体が存在しなくなるため、visibility grant は
source entry より長く存続しません。recipient はその entry を見続けられません。この文書は
その sharing consequence を定義しますが、削除の FK や share-row cleanup の mechanics は
定義しません。

### Scenario 6: 新しい共有は追加できない

owner は自分の entry に新しい recipient を追加できません。予定の画面自体が削除されて
いるため共有を追加する導線は存在せず、画面を経由しない共有要求も、共有を作らずに
拒否します。予定の共有は Google カレンダー側で完結させる方針です。

### Scenario 7: 書き出しへ移行するときの共有の切り替え案内（提供終了）

第2段階では、個人予定の ICS 書き出しは share を引き継がず、書き出し画面で共有を
Google カレンダーの共有へ切り替える案内を表示していました。

第3段階の画面削除により書き出し画面は削除され、この案内も表示されません。
stage-tracker は Google カレンダーの共有を代行・自動設定しません。

## Requirements

### Visibility and targeting

- **PSH-001**: Personal Schedule entry は private by default であり、sharing は entry 単位・
  recipient 単位の visibility grant である。
- **PSH-002**: sharing によって entry の identity、owner、時間表現、blocking、lifecycle は
  変化せず、recipient は owner にならない。
- **PSH-003**: 既存の共有は owner が本人の参加する有効な登録関係から相手を選んで開始したものであり、
  owner 以外は共有を開始できない。新しい共有は PSH-023 に従い受け付けない。
- **PSH-004**: メールやraw internal user UUIDの入力、generic directory、全利用者の一覧、partial /
  fuzzy lookup、generic email-to-user lookup を新規共有先の指定に使わない。
- **PSH-005**: registered account だけが recipient になり、self-share、pending account、
  external share、external email delivery を作成しない。
- **PSH-006**: 初回の完全一致メールによる登録申請と存在推測を抑える受付は Spec 013 に従う。
  旧email共有経路をaccount existence query や新規共有のfallback として利用できない。

### Grant and owner management

- **PSH-007**: 既存の share は予定ごとの追加承認なしの即時visibility grant である。
  登録時の相手本人の承認は必要であり、登録だけでは予定を公開しない。
- **PSH-008**: active share は entry と recipient の組ごとに一つであり、duplicate grant /
  share-history event を持たない。
- **PSH-009**: （到達可能性は第3段階で終了）owner の existing recipients の bounded な email projection
  は対象 entry の existing share relation に限られる、という境界自体は維持されるが、
  画面削除以降は製品の画面から確認できない。
- **PSH-010**: owner の revoke は対象 recipient の visibility だけを解除し、entry、owner、
  他 recipient を変更しない。画面削除以降、revoke の操作自体は画面から行えない。

### Recipient capability

- **PSH-011**: recipient の capability は shared entry の read までに限られ、entry content
  の edit や entry lifecycle の変更はできない。画面削除以降、read 自体も製品の画面からは行えない。
- **PSH-012**: recipient は recipient を追加したり、他 recipient を revoke したりできない。
- **PSH-013**: recipient は self-leave に必要な自分自身の share relation だけを resolve / read
  でき、他 recipient の relation、owner の email projection、arbitrary share relation を
  enumerate / manage できない。画面削除以降、self-leave の操作は画面から行えない。
- **PSH-014**: self-leave は自分の share relation と visibility だけを解除して登録関係を維持し、entry delete、
  owner・他 recipientへの影響、durable rejection / decline / opt-out history を導入しない。

### Shared content and read privacy

- **PSH-015**: recipient は busy-only projection ではなく current schedule content を読み、
  recipient 別 field subset や permission set は current behavior ではない。
- **PSH-016**: recipient は entry に既に存在する blocking state を読み、sharing は per-recipient
  blocking override や recipient 独自の blocking value を導入しない。
- **PSH-017**: normal detail read は existing but non-visible entry と nonexistent entry を
  non-owner に区別させない。
- **PSH-018**: owner hard-delete の後は source entry が存在しないため、share visibility grant
  が recipient に残ってその entry を見せ続けることはない。
- **PSH-019**: 共有相手登録の利用可否にかかわらず画面から新しい共有を追加しない（PSH-023）。
  新しい共有を従来の email 入力へ fallback しない。第3段階の画面削除以降は、既存共有の
  確認・個別解除・閲覧・自己離脱も画面からは行えない。
- **PSH-020**: （廃止）Home・Calendar・共有された予定の詳細は第3段階で削除され、共有予定は
  いずれの画面にも表示されない。再表示時の認証付き読取確認は、表示面の消滅により対象を失った。
- **PSH-021**: 登録解除はSpec 013 に従い二者間の両方向の既存共有を失効させる。
  予定本体と第三者共有は維持し、再登録で過去の共有を復活させない。
- **PSH-022**: すべての共有の閲覧に、当該共有と同じ現在の有効な登録関係と双方の有効なaccount を要求する。
  共有の存在だけや再登録した別の関係では閲覧を許さない。既存共有から相互承認を自動生成せず、
  移行のために未承認共有を自動失効させない。

### Share creation stop

- **PSH-023**: 新しい共有の付与（再共有を含む）は受け付けない。予定の画面自体が削除されて
  いるため共有を追加する導線は存在しない。画面を経由しない共有要求も共有を作らずに拒否する。
  登録解除による既存共有の失効（PSH-021）は変わらない。

### Migration to Google Calendar sharing

- **PSH-024**: （提供終了）個人予定の ICS 書き出しは share を引き継がず、共有された entry を
  recipient の書き出しに含めない、という性質は第2段階の書き出しの記録として残る。第3段階の
  画面削除により書き出し画面と共有切り替え案内は表示されない。製品は Google カレンダーの
  共有を代行・自動設定しない。

## Cross-domain Boundary

- Entry identity、Event / Occurrence からの独立性、creator / owner、ownership transfer が
  current operation でないこと、title / memo、all-day / multi-day / time-bounded、blocking
  自体の意味、owner create / edit / delete、hard-delete lifecycle、Calendar / Home composition
  は [Spec 007](../007-personal-schedule-lifecycle/spec.md) が authority です。この文書は
  sharing がそれらを変えないことだけを定義します。
- 共有相手の登録・申請・承認・呼び名・登録解除とメール変更時の本人境界は
  [Spec 013](../013-schedule-contact-registration/spec.md) が authority です。
- Invitation の pending coordination、exact email targeting、invitee private state の
  opacity、Invitation row の opacity は [Spec 006](../006-invitation-coordination-opacity/spec.md)
  が authority です。共有相手登録や予定共有を公演Invitation と同じ同意関係として扱いません。
- Magic Link request の registered / unregistered、send success / failure を enumeration
  oracle にしない保証は [Spec 009](../009-authentication-account-access/spec.md) が authority
  です。共有相手登録を「authenticated ならaccount lookup 可能」という一般則にしません。
- Share Sheet、recipient list、button placement、owner / shared UI state、empty / loading /
  error / success presentation と exact copy は current runtime と tests が所有し、
  cross-screen UX convention は [`docs/ux-ui.md`](../../docs/ux-ui.md) に従います。

## Scope Boundaries

この仕様は Personal Schedule sharing / recipient privacy の finite current semantics を
扱います。次は current behavior として扱いません。

- collaborative editing、recipient edit capability、予定ごとのrecipient approval、pending share
- external share、external email delivery、generic user directory、people search、公開SNS・group
- profiles subsystem、field-level permission、per-recipient permission set、busy-only privacy
- per-recipient blocking override、permanent never-share-again、durable rejection、share / revoke /
  rejection history
- ownership transfer

table、FK、unique constraint、RLS policy、SECURITY DEFINER、RPC、Server Action、helper、SQLSTATE、
PostgREST error mapping、raw-message fallback、ON CONFLICT、query shape、generated type、branded
ID、paging、route、file path、redirect、schema、migration、UI implementation はこの仕様の
product authority ではありません。

## Success Criteria

- **SC-001**: private default、entry × recipient grant、owner / recipient の identity と
  lifecycle の分離を説明・検証できる。
- **SC-002**: 既存共有の owner-only の開始、self-share 禁止、registered-only boundary、
  generic lookup 禁止を区別できる。
- **SC-003**: 登録時の相互承認、既存共有の immediate grant と追加承認の不在、entry × recipient の
  一意性を区別して検証できる。
- **SC-004**: bounded owner recipient projection、owner revoke、recipient read-only capability、
  self-leave、現在の登録関係を要求する共有read と他 recipient privacy を検証できる。
- **SC-005**: current full content、blocking override の不在、non-visible / nonexistent の
  indistinguishable detail outcome、owner delete 後の share consequence を検証できる。
- **SC-006**: Spec 006 / 007 / 009 / 013、screens presentation、runtime / DB / RLS mechanics の
  authority boundary が混線していない。
- **SC-007**: future semantics や implementation mechanics が current product behavior として
  昇格していない。
- **SC-008**: 新しい共有の付与がサーバー側で受け付けられず、個人予定まわりの画面が存在せず、
  既存共有が Home / Calendar を含むいずれの画面にも表示されないことを検証できる。
- **SC-009**: （終了）ICS 書き出しと共有切り替え案内は第2段階で提供され、第3段階で提供を終了した。

## Assumptions

- 対象利用者は authenticated account を持ち、recipient は registered account です。
- existing share relation は予定ごとの visibility grant であり、閲覧には現在の有効な登録関係も必要です。
  pending invitation の代替ではありません。
- runtime、schema、RLS、tests はこの current behavior を機械的に enforce / verify する
  supporting evidence です。
