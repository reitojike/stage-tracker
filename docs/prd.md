# stage-tracker PRD

## Product概要

stage-tracker は、オペレーター本人と、オペレーターが明示的に事前プロビジョニングした
家族向けに、複数ジャンルの公演・イベント情報を公式情報源から集約し、一覧化する
private household application です。役割は公演情報の集約と一覧化のみであり、
個人状態（参加予定・申込状態・支出・予算）は保持しません。

## 利用者の課題

イベント参加者は、以下の情報が別々の場所に分散しがちです。

- 公演・イベント情報そのもの
- チケットの抽選・先行・販売開始などの販売機会とその締切

stage-tracker はこれらを公式情報源から集約して一つのproductの中で一覧化し、
分散した情報源を追う負担を減らすことを目的とします。自分が参加を予定しているか
どうかや参加にかかる予算・支出は本productの対象外です（後述）。

## 対象利用者 / 利用状況

現在の利用対象は、オペレーター本人と、オペレーターが明示的に事前プロビジョニングした
家族のアカウントです。友人・任意の第三者・一般ユーザーへの展開や public
event-information service は current scope に含みません。将来その範囲へ拡張するには、
別途明示的な product decision が必要です。

## 主要なdomain concept

現在採用しているtop-level domain conceptは次の2つです。各conceptの内部構造
（例: **event** と公演回（occurrence）の関係）はこの一覧では展開せず、
Event / Occurrenceの詳細は
[`Event / Occurrence Living Spec`](../specs/005-event-occurrence-lifecycle/spec.md)、
Catalog classification / filterのcurrent semanticsは
[`Catalog classification / filter Living Spec`](../specs/011-catalog-classification-filter/spec.md)、
その他の current product semantics は relevant topic の Living Spec
(`specs/**/spec.md`) を参照します。この一覧に現れないことは、実装対象から
外れることを意味しません。未実装 / future intent は本PRD、roadmap、関連 Issue
で扱い、current behaviorへ昇格させません。
TicketOpportunity planningは
[`TicketOpportunity planning Living Spec`](../specs/008-ticket-opportunity-planning/spec.md)、
timeline projectionは
[`TicketOpportunity timeline Living Spec`](../specs/003-ticket-opportunity-timeline/spec.md)を
参照します。current semantics は各 topic の relevant Living Spec を参照します。
この一覧に現れないことは、実装対象から外れることを意味しません。

- **event** — 公演・イベントそのものの情報
- **TicketOpportunity** — チケットの抽選・先行・販売開始などの共有の販売機会

**expense（支出）・budget（予算）** と **personal schedule（個人予定）** は
domain concept ではありません。支出・予算は未実装のまま対象外と確定し、
個人予定・参加状態は撤去済みです。個人ごとの申込状況の把握は Muse が担い、
「参加する」は Google Calendar への一方向登録のみとします（保持しないのは
登録結果・参加状態・登録済み予定との対応付けであり、登録先カレンダーの
設定（利用者と登録先カレンダーIDの対応）は保持します）。

このうち **event** は、current `public.events` schema / RLS baseline
としてすでに実装済みです（[`docs/roadmap.md`](./roadmap.md) の
Completed baseline参照）。これはcurrent baselineとして成立している事実で
あり、将来の専用product Taskで見直せないことを意味しません。

販売機会はカタログから参照します。個人の参加状態・招待・お知らせ・申込状態はアプリから撤去しました。詳細な申込・acquired Ticket inventory・
ownership transfer は Issue #234 で current schema / runtime から撤去しており、
現行PRDのdomainではありません。

## Shared catalog の位置づけ

- **event** は authenticated users 間で共有される catalog concept です。
  ある event の情報は、それを作成した owner が管理しますが、catalog自体は
  複数ユーザーが参照する共有情報です。
- **TicketOpportunity** の販売機会も共有情報です。現在の authenticated users は、
  この deployment のオペレーター本人と事前プロビジョニングされた家族のアカウントに
  限られます。
- 個人ごとの申込状況の把握と催促は Muse が担います。本productは個人状態を
  保持せず、支出・予算も扱いません。

この位置づけは、screen構成やDB schemaの形を固定するものではなく、conceptとして
の責務分離を表します。

## 現在承認済みのproduct-level semantics

Event / Occurrenceのnormativeなconstraintは
[`Event / Occurrence Living Spec`](../specs/005-event-occurrence-lifecycle/spec.md)を
参照します。
その他の current domain constraint も該当する Living Spec
(`specs/**/spec.md`)を参照します。
TicketOpportunity planningのbroader current semanticsは
[TicketOpportunity planning Living Spec](../specs/008-ticket-opportunity-planning/spec.md)が正本であり、
timeline projectionは[Spec 003](../specs/003-ticket-opportunity-timeline/spec.md)が正本です。
Catalog classification / filterのcurrent semanticsは
[Spec 011](../specs/011-catalog-classification-filter/spec.md)が正本です。

## 現在確定済みのscope

現在current repositoryでschema/RLS/permission実装として成立している主な
scopeは、shared Event catalog と owner semantics（owner限定更新・owner
transfer不可・owner spoofing防止）、Event/Occurrenceのtemporal model、
owner-only hard deletion、および Event/Occurrence cancellation です。

Catalog classification / filter も Gate-A の current capability です。genre / group /
venue facet、filter composition、catalog-wide option universe、browser-local filter
persistence の product semantics は [Spec 011](../specs/011-catalog-classification-filter/spec.md)
を参照し、classification の import / schema / RLS mechanics は実装側のauthorityを
参照します。

event-independent Personal Schedule は撤去済みであり、個人予定は対象外です。
ホームは全受付を対象に直近の締切を表示します。販売機会の識別、対象範囲、日程の詳細は
[TicketOpportunity planning Living Spec](../specs/008-ticket-opportunity-planning/spec.md)
に集約します。`/tickets`とHomeのdeadline blockはこのcurrent capabilityを利用します。

上記の各domainには、generated `Database` typesをinfrastructure層だけで
consumeするtyped feature-level read/write boundaryがあります。
app UIからのdirect Supabase table/RPC accessはlint guardrailで抑止します。

従来の詳細なticket acquisition / inventory / assignment / ownership transfer
modelは、Issue #234でcurrent schema・runtime・専用テストから撤去しました。
このPRDはその旧modelのpersistence shapeやlifecycleをcurrent scopeとして扱い
ません。将来そのneedが生じた場合は、TicketOpportunityを前提に新しいbounded
product Taskで再設計します。

詳細なcurrent product semanticsは、Event / Occurrenceについては
[Living Spec](../specs/005-event-occurrence-lifecycle/spec.md)を
参照します。その他の current semantics も各 topic の Living Spec を参照し、
schema / RLS / runtime / test の mechanics はそれぞれの実装側 authority に残します。
TicketOpportunity planningについては
[TicketOpportunity planning Living Spec](../specs/008-ticket-opportunity-planning/spec.md)、
timeline projectionについては[Spec 003](../specs/003-ticket-opportunity-timeline/spec.md)、
その他の current semantics は各 topic の relevant Living Spec を参照します。
calendar presentationは[`docs/ux-ui.md`](./ux-ui.md)を参照してください。

## 保留中の決定

以下は、関連する専用product Taskが起票されるまで未決定（deferred /
uncommitted）です。current committed scopeには含みません。

- Event/公演回の cancellation（中止）の exact UI workflow（semanticsは
  Issue #123で決定済み、実装はIssue #125）
- 各domain concept（classification / venue）の将来拡張に関する exact
  persistence・mechanism詳細。current Catalog classification / filter baseline は
  [Spec 011](../specs/011-catalog-classification-filter/spec.md)で定義し、schema / RLS /
  importのmechanicsは実装側のauthorityに残します。将来の追加UI、canonical venue
  identity、alias normalization、visual cue、追加facet、multi-genre、
  occurrence-level classificationはcurrent baselineへ昇格しません。designated catalog creator（Administrator）の
  permission mechanismも、UUID hard-codeでもgenericなadmin/role
  frameworkでもないmembership allowlistとして確定済みのため対象外です。
  未決定なのは、Administrator以外へのEvent create権限拡大に伴う
  verification / moderationのexact workflow（Post-MVP）です
  （未決定項目は本PRD、roadmap、関連 Issue で管理し、本PRDでは
  implementation-level detailを複製しません）
- MCP product scope
- production hosting provider（Gate A dogfood限定でVercel Hobbyを
  bounded operational choiceとして採用済み。broader/general production
  hosting platformの恒久決定は引き続きuncommitted。詳細は Issue #61 と
  roadmapで扱います）
- PWAのoffline capability（offline read / offline write / cache戦略）と
  Web Push notificationのproduct scope。installabilityとstandalone起動は
  Issue #304で確定済みで、canonicalな記述は
  [`Installable standalone Web App Living Spec`](../specs/010-installable-standalone-web-app/spec.md)
  です

友人・任意の第三者・一般ユーザーへの将来の展開は current scope 外であり、
検討する場合は別途明示的な product decision を必要とします。

sign-in provider（具体的な認証方式）は、account bootstrap / recovery用の
Email magic link + Supabase Auth cookie-based session（Issue #11）に加え、
日常sign-inのprimary pathとしてPasskey（Supabase Auth WebAuthn, Beta）を
追加した構成として決定済みです（Issue #106）。Passkeyは Magic Linkを
置換するものではなく、既存 provisioned accountへ追加するoptional
credentialです。現時点でdeferredなのはproduction hosting providerと
PWAのoffline / Web Push scopeのみで、sign-in providerをこれらと同一の
deferred項目として扱いません。

## 正本となる制約

実装agentが従うべきnormativeなproduct/domain constraint（permission /
invariant / default / 禁止事項等）は、該当する domain の Living Spec
(`specs/**/spec.md`) が所有します。schema / RLS / runtime / test の mechanics は
それぞれの実装側 authority が所有します。
本PRDと矛盾する記述がある場合は、該当domainのcurrent authorityを優先します。
