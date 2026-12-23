# 公式sourceのscheduled運用（Phase 1）

このrunbookでは、すでに動作しているshadow sourceをscheduled ingestionへ昇格する手順を扱います。scheduled runはreview candidateを
stageするだけであり、catalog dataを自動でapprove、apply、deleteすることはありません。Issue #634でrolloutを追跡します。
KabukiのDBガード有効化後のapplication rollbackは、末尾の専用手順で扱います。

## 現在のrollout状態

- `scheduledEnabled: true`なのはKabuki Event、Takarazuka Event、CYNHN Event（`event.cynhn.calendar`）、MEME TOKYO. Event（`event.meme-tokyo.calendar`）、さよならステイチューン Event（`event.sayostay.schedule`）、ARCANA PROJECT. Event（`event.arcana-project.calendar`）、ピューパ!! Event（`event.pupa.schedule`）、きゅるりんってしてみて Event（`event.kyurushite.schedule`）、ChumToto Event（`event.chumtoto.schedule`）、Shochiku Ticket、宝塚友の会予定表PDF（`ticket.takarazuka-friends.schedule-pdf`）、Vpass宝塚・東（`ticket.vpass.takarazuka-east`）、Vpass宝塚・西（`ticket.vpass.takarazuka-west`）です。他のsourceはすべてunscheduledです。宝塚友の会予定表PDFは、現在のPDF（12月号）で件数・内容が完全一致したことをgateとし、#1108の決定で単独で週次へ昇格しました。このPDFは半年ごとの更新で公式URLの内容が差し替わるため、新しい号で読み取りに失敗した場合は取り込みの失敗として表に出し、その時点で修正のIssueを新たに切ります。#781の運用ゲートを非公開で確認し、Kabuki EventとShochiku Ticketを同時に週次へ戻した後、別の#782 rolloutでTakarazuka Eventだけを有効にしています。MEME TOKYO. Eventは#634のsource固有gateを確認した別PRで単独で週次へ昇格しました。同じSKIYAKI calendarのARCANA PROJECT. Eventも#634のsource固有gateを確認し、別PRで単独で週次へ昇格しました。さよならステイチューン Eventは#634のsource固有gate（本番手動shadow 2回で候補12件・held 0件、変更なし再実行で新規候補0件・予定ID安定・他sourceとの重複なし）を確認した別PRで単独で週次へ昇格しました。CYNHN Eventは#634のsource固有gate（本番手動shadow 2回で1回目候補17件・held 0件、変更なし再実行で新規候補0件・held 0件・失敗なし）を確認した別PRで単独で週次へ昇格しました。ピューパ!! Eventは#634のsource固有gate（手動の試し実行で取り込み可能であること、変更なし再実行で重複0件）を確認し、2026-12-18の有効化判断を経て別PRで単独で週次へ昇格しました（あわせて`enabled: true`、`policyState: "approved"`へ移行）。#1040の決定により、既存のscheduled sourceおよび今後追加する新規sourceの既定は、全source共通で週次・土曜日07:00 JSTに統一しました。11 sourceとも既存の日次Cron（毎日22:00 UTC＝07:00 JST）のうち金曜22:00 UTC（土曜07時台JST）のslotだけがdueとなります。その後、取り込みまわりの変更（genreの反映、詳細ページからの開演時刻・会場の取り込み、絞り込みタグの重複解消）の反映確認と失敗検知を早めるため、2026-12-22の運用判断（#1182）で、`scheduledEnabled: true`の全source（当時の11 source）を安定するまでの間、一時的に日次（`fetchCadenceHint: "daily"`）へ切り替えました。Cronの登録（毎日22:00 UTC）、手動取得、当時`scheduledEnabled: false`だったsource（宝塚HTML Ticket、Vpass宝塚・東/西）はこの切り替えでは変更していません。Vpass宝塚・東/西は、2026-12-24の判断でsource固有のpolicy gateがclearとなり、東・西を同一単位として同じPRで`enabled: true`、`policyState: "approved"`、`scheduledEnabled: true`へ移しました。この一時切り替えの期間中に有効化したため、最初から`fetchCadenceHint: "daily"`です。あわせて確認画面の手動取得も他のsourceと同じ通常の手動取得（`/api/official-import/shadow`）へ切り替え、未使用となった影の試験用の入口は撤去しました。現行のVpass adapterは抽選（エントリー）形式の受付だけを取り込み、一般発売は取り込みません。この制約は有効化では解消しません。現在は毎日07:00 JSTのslotで13 source（上記11 sourceとVpass宝塚・東/西）すべてがdueとなります。次のいずれかに当たったら週次（土曜日07:00 JST）へ戻します。戻す作業は別タスクとして行います: (1) 全sourceのscheduled runで失敗がなく、想定外の候補（解析の想定と異なる大量の候補、heldの急増など）が出ない日が7日連続した、(2) 2027-01-09を過ぎた（その時点で安定していなくても、いったん週次へ戻して再判断する）。この週次への戻しはVpass宝塚・東/西を含む`scheduledEnabled: true`の全sourceが対象です。週次統一の既定（新規sourceを含む）自体は変えていません。配信の遅延や重複は引き続き観測対象です。各sourceの最初の2 slotを、coverage、held理由、候補重複、failure、request量について非公開で確認します。設定変更だけで#634を完了としません。宝塚HTML Ticketは無効のまま、Eventの初回自然週次が健全と確認された後に別PRで判断します。
- `ticket.shochiku.schedule`は週次のshadow取得です（2026-12-22からは上記の一時切り替えにより日次）。そのadapterは、まず公開されているKabuki-bitoのplay detailにあるticket開始時刻を
  general saleの暫定evidenceとして読み、その後Shochiku東西のsale rowを読みます。同じEventのgeneral saleは1つのsource/run内でreconcileします。
  Shochikuの日付が後から変われば暫定日付を置き換えますが、同じ日のShochiku date-only rowによってKabuki-bitoが明示した時刻を消すことは
  ありません。Shochikuの会員tierは別々のopportunityとして扱います。月単位の予告と、正確な開始日に続いて終了月が「未定」と明記された予告
  （例: `2027年2月1日（月）～6月（未定）`）は候補から除外します。終了日を推測したり、開始日を終了日としてEventへ紐付けたりしません。
  これは日付rangeが確定した公演のheld-page reportとは別の除外で、同じpageにある解析可能な公演の取得を継続します。他の未対応書式や不正な日付は
  引き続きrunを失敗させます。titleの異なるproductionをsubstringだけで紐付けません。Event identityを
  解決できない場合はreview-blockedのままとし、approval/applyは自動化しません。creatorの`/catalog/imports` pageには、ticket用の別個のmanual
  shadow buttonと最新のheld-page reportがあります。2026-09-25のread-only live scanでは、異なるticket draftを71件解析しました。Kabuki-bito
  detail pageから13件、Shochiku東西から58件で、held play pageは0件でした。Kabukiza #986では[official ticket section](https://www.kabuki-bito.jp/theaters/kabukiza/play/986)
  からgeneral sale 2026-10-14 10:00 JSTを取得しました。このread-only scan自体はProduction candidateをstageしていません。その後、operatorは
  Production手動取得の候補を一通り確認・整理し、変更なし再取得で追加差分が出なかったことを2026-09-27に報告しました。このevidenceを基に、
  当時は短期の日次shadow試行へ昇格しました。日次試行は#781のゲート確認をもって終了し、現在は両sourceとも週次です。[Shochiku terms](https://www1.ticket-web-shochiku.com/t/info/rules.html)はsite contentの権利を留保しています。
  2026-09-27の再確認でも`/robots.txt`は404でしたが、これは許可を示すものではありません。operatorが指定したprivate-household境界内で正規化済みfactと
  source linkだけを再利用し、pageのprose、image、raw HTMLを保持または再公開してはなりません。初回のscheduled runから、source別のcandidate、
  held、failure、request量を観測します。adapterはKabuki-bitoのindexと最大30 detail page、Shochikuの東西2 pageに範囲を制限します。
  同じCronがEventを先に取得し、そのWorkflow stepが完了してからTicketを取得するため、合計のaccess量も確認します。Eventのstepが失敗してもTicketは試行し、失敗したsourceはrun結果に残します。追加のCronやsecretは不要です。
- Production専用machine-auth routeは正確に`/api/official-import/cron`です。proxyによりSupabase user sessionがなくてもこのpathからroute handlerへ
  到達できますが、handlerは引き続き`CRON_SECRET` bearerを要求します。この例外は`/api/official-import/shadow`や他のapplication/API pathには
  適用されません。`apps/web/vercel.json`には毎日22:00 UTC（07:00 JST）のCron callが1つ登録されています。due sourceをEvent、Ticketの順に逐次取得し、Eventの取得完了後にTicketの取得を開始します。週次運用時は土曜JSTのslotだけがdueとなり、他の曜日はdueになりません。2026-12-22からの日次への一時切り替え中は、毎日のslotで全scheduled sourceがdueとなります（復帰条件は「現在のrollout状態」を参照）。Cronは
  sourceをapproveもapplyもしません。
- このrouteには32文字以上のProduction `CRON_SECRET`とVercelの`Authorization: Bearer <secret>` headerが必要です。設定がなければfail closedと
  なります。値をrepository、PR、logに保存または表示してはなりません。
- daily Cron slotはAsia/Tokyoの日付を使います。weekly sourceのdue日はAsia/Tokyoの土曜日だけです。全source（既存のscheduled sourceおよび今後追加する新規sourceの既定）は週次・土曜日07:00 JST（`fetchCadenceHint: "weekly"`、Cron時刻22:00 UTC）に統一します（2026-12-22からの日次への一時切り替え中は`fetchCadenceHint: "daily"`で毎日due。復帰条件は「現在のrollout状態」を参照）。同じslotが重複配信されても同じdurable run
  identityを使います。databaseはsourceごとに稼働中のattempt leaseを1つだけ許可し、完了runから変化のないcandidateを抑止します。activeなWorkflow
  stepはacquiringとplanningの間、自身のleaseを更新します。candidate commit、failure、releaseの前に更新を停止して完了させ、遅れて届いた更新が
  release済みattemptを取り戻せないようにします。更新に失敗したら追加heartbeatを止め、まだ所有中のleaseを条件付きでreleaseしてからretryします。
- 一時的な失敗（`source_fetch`、`provider_unavailable`）はWorkflow stepの範囲でretryします（既定で計4回）。最後のattemptでも一時的な失敗のときは、
  leaseをreleaseせず`failure_classification`をその一時的な分類にしてrunを`failed`で確定します（#1136）。stepが諦めた後に、解放済みの
  `running`が残らないようにするためです。解放済み・期限切れの`running`が残るのは、Workflow自体の停止や失敗記録RPCの失敗などの異常時だけです。
- 週次sourceの翌日1回だけの再試行（#1136）: Asia/Tokyoの日曜slotでは、`fetchCadenceHint: "weekly"`のsourceについて、その前日（土曜JST）に
  開始した最新run（定期・手動を問わない）を読みます（Cron routeは特権clientを使わず、読み取りは起動したWorkflowのstepで行います）。そのrunが`failed`で分類が`source_fetch`または`provider_unavailable`のときだけ、
  日曜slotでも1回だけdueとし、通常slotとは別の再試行専用のdurable run identity（日曜の日付から導出）で実行します。構造上の失敗
  （`source_parse`、`validation`）と、step retryの対象外で既に確定扱いの`unexpected`は再試行しません。土曜のrunが完了・実行中・未実行の
  場合も再試行しません。判定は土曜のrunだけを見るため、日曜の再試行runが失敗しても月曜以降に再試行はしません。日次sourceには適用しません。
  土曜runの読み取りに失敗した場合は再試行だけを見送り、他のdue sourceは通常どおり開始します。週次sourceへのアクセス頻度は
  「週1回＋一時的な失敗のときに最大1回」を前提に確認してください。
- 初期rolloutの優先順（2026-09-23）はKabuki Eventを最初に週次運用することです。adapterはscan対象をplay page 30件に制限し、batch間に
  pauseを入れながら一度に最大2件取得します。indexが上限を超えた場合、黙って切り詰めずfail closedとします。
  2026-09-24のread-only canaryではteaserの重複、月だけ示された将来listing、detailごとに異なるscheduleが見つかりました。日付ごとの明示的な
  headline時刻は、showを推測で作らず、掲載range内の全日付が網羅される場合に限り解析できます。daily calendarのないpageでは、明示的な上演期間と
  標準の部別時刻（または単独の無label時刻）を展開できるのは、全休演日と部別のprivate例外を完全に解析できた場合だけです。学校団体観劇に関する
  正確なnoteは案内情報であると検証済みであり、公開Occurrenceを除外しません。不明なnoteと日付固有の変更はfail closedです。完全に検証済みの
  おおよその終演時刻noteは、暫定Occurrence終了時刻とsource確認memoを提供します。noteがない場合や形式不正の場合に終了時刻を作ることはありません。
  各幕の`上演時間` sectionを優先しますが、終演時刻を提供できるのは観測済みの公式timetable構造を満たす場合に限られます。各部名または明示的な
  開演時刻headerが検証済みheadline開演時刻と一致し、各幕に読み取り可能な時間rangeがあり、footerを認識できる必要があります。検証済みdaily
  calendarでこれらの終了時刻を使えるのは、上演されるすべてのcellが該当部のheadline時刻を明示的に繰り返す場合に限られます。演目markerや日ごとに
  異なる開演時刻には一律の終了時刻を付与しません。`上演時間` sectionが存在するのに読み取れない場合は、human reviewのためpageをholdします。sectionが
  なければ検証済みのおおよその終了時刻を維持します。
  既存Occurrenceに終了時刻があり、最新proposalを解析しても同じ開演時刻について検証済み終了時刻が得られない場合、そのplayの更新をstageしません。
  pageを`published_end_missing`として報告し、人が確認するまでcatalogの終了時刻を維持します。このreportは過去のcandidateを自動で取り消しません。
  approvalとcatalog applyは人が別々に行います。古いcandidateに対処する前に最新のofficial pageとheld reportを確認します。
  stageされた終了時刻にもhuman reviewが必要です。単月のdaily calendarを読み取るのは、許可されたheadline note全体とPC/mobile両方のtable viewが、
  各日・各部について一致する場合だけです。A/B演目および丸印markerはその部の明示的な基準時刻を使い、数値cellはそれぞれの正確な時刻を維持します。
  calendarに併記された概算終演は、`終演予定時間：`から固定の変更可能性注意まで一件のblockとして検証します。部名・順序・全時刻と開演後の終演を
  既存の検証器で確認し、休演・貸切を除いた各部に対応付けます。A/B・丸印は検証済みの部の基準時刻を使いますが、異なる数値開演時刻には概算終演を
  投影せずholdします。後続の学校団体・既知の案内noteも従来どおり全体を検証し、終演blockの重複・欠落した境界・未知の説明を無視しません。
  不明なtable記号、note、または既知のnote形式同士の未知の組み合わせは、別途検証されるまでholdします。
  数値時刻についた単独の`★`は、同じ日付/部markerが両calendar viewに現れ、headline noteとcalendar footerが対象を示す内容で一致し、noteにschedule変更を
  示す文言がない場合に限り、その正確な時刻を維持してよいものとします。この場合candidateにはreview/apply前にofficial pageを確認する固定reminderを
  含めますが、note本文自体はcandidateに複製しません。noteがない、一致しない、または時刻変更を示す場合は引き続きholdします。これは観測された
  Asakusa #1000の注記に対応するもので、将来の注記もすべて問題ないと仮定するものではありません。
  Kabukiza #986とMinamiza #965で観測された非schedule本文は、正規化後の完全一致fingerprintでのみ受け入れます。tableが変わっていなくても、これらの
  noteに変更があればpageをhuman reviewのためholdします。
  tableの時刻をheadlineから推測してはなりません。正確な日付があり公開された開演時刻もcalendarもないpageが、Occurrence 0件のEvent-only
  candidateを生成できるのは、timetableが空、休演日listが検証済み、またはKabukiza #997で観測された非schedule noteのfingerprintが正確に一致する場合に
  限られます。部だけを記載したnoteを含む他のnoticeはholdのままにし、月だけ示されたteaserはskipします。開演時刻が公開済みの場合やscheduleを解決
  できない場合、Event-onlyへ格下げしてはなりません。
  厳格なschedule解析に失敗したdetail pageは、検証済みの関連pageがreview candidateをstageする一方でheld pageとして報告できます。
  詳細ページの期間を検証してindexと一致した後は、timetableの欠落・重複・構造不適合も既存の`source_parse`保留として扱います。期間の欠落・不正・曜日矛盾・
  indexとの不一致はrun全体の失敗のままです。既存のOccurrence／終演時刻解析の保留境界は維持し、取得上限エラーを保留へ変換しません。
  held recordに含めるのはofficial URL、id、title、日付range、範囲を限定したreason codeだけであり、raw pageやerror本文は含みません。index、fetch/provider、ownershipのfailureは
  引き続きrun全体を失敗させます。partial runが完了しただけではclean promotion canaryとは**みなせません**。正確な日付を持つindex rowすべてについて
  stage済みまたはheldのidentityと照合し、主要theaterのcoverageとhold理由を調べ、除外内容をoperatorが受け入れたことを記録してからscheduleします。
  月だけ示すteaserは引き続き除外します。2026-09-25のread-only full-index auditでは、重複しないplay linkが26件見つかりました。正確な日付のrowは21件で、
  時刻付きproposalが15件、Event-only proposalが5件、London現地時刻のheld page（#1006）が1件でした。Kabukiza、Minamiza、Misonoza、Hakatazaにある正確な
  日付付きpageは全14件を、時刻付きまたはEvent-onlyとして説明できました。operatorは#1006をholdのままにすることを受け入れ、その後の変更なしmanual
  Production runで新しいcandidateが作られなかったことを確認しました。30-linkのindex上限はfail-closedの運用監視点として維持します。
  Takarazuka Eventは#781の週次復旧・本番反映確認後、#782のsource固有gateを確認した別PRで週次scheduleへ昇格しています。private-householdのproduct境界は[#681](https://github.com/reitojike/stage-tracker/issues/681)
  で確定し、Cron machine-authの正確なpathは[#682](https://github.com/reitojike/stage-tracker/issues/682)で実装されています。
  [Issue #677](https://github.com/reitojike/stage-tracker/issues/677#issuecomment-5796382733)では、後日行う範囲限定のprivate-household・facts-only rolloutは
  妥当と判断されましたが、自動的に許可されたわけではありません。今回の条件付きrollout承認と既存のprivate-household判断の範囲で、[official site policy](https://kageki.hankyu.co.jp/rules.html)を再確認しています。サイト規約の残余不確実性に関する運用判断は法的許可の判断と区別し、正規化済み事実/canonical linkのみ、raw content非保持、人によるreview/applyを維持します。
  2026-10-17の公開読み取り専用canaryは7作品・14会場（日別表9会場386回、Event-only 5会場）、17 request/上限30、最大並行数1、identity重複0でした。メモリ内再解析でidentity/hash/proposalが安定し、HTML/DOMは保存していません。robots.txtは404であり、許可の証明とは扱いません。Production shadow・catalog照合・手動review/apply・変更なし再実行の証拠は非公開で確認し、公開parser検証と区別します。次は最初の自然週次slotを観測し、completed-with-heldはpartialのまま扱います。
  2026-09-27の読み取り専用監査では、7作品・14会場をEvent 14件（公開済み日別表からOccurrenceを得られる9件、
  日別表リンク未掲載でEvent-onlyの5件）として説明できました。Event adapterは1 run最大30 requestに制限し、この監査で17 requestを使用しました。
  日別表リンク先に日付見出し付きの表がない場合、時刻セルが非空で読めない場合、中止・変更等の未対応表記が混在する場合は、
  Event adapterがsource全体を`SourceParseFailure`で停止します。空セル、休演日、貸切公演（脚注番号付きも含む）、
  ★付き時刻と新人公演の既知表記は維持します。リンク先の解析失敗をEvent-onlyへ降格させず、
  日別表リンク未掲載を公演詳細で検証できた経路だけがEvent-onlyです。
  日程ページは`#contents`内の「公演日程」見出しと、`#contents > article > section.article02 > div.table03`の
  一意な日程領域を必須とします。領域内の表は日付の読解成否や見出しセルの有無で選別せず、すべて検証し、領域外の料金表等は除外します。
  領域の欠落・重複、表なし、入れ子の表、領域内の判別不能な表は停止し、ページ全体の表を探すフォールバックは行いません。
  日付は全文・暦・公演期間を検証してから空セルや休演・貸切を除外します。継続行は同じ行グループの既知rowspan内に限定し、休演との矛盾・同日時重複は停止します。
  日付付き貸切脚注は番号・日付・時刻を表の対応枠と照合し、脚注/枠の欠落、休演日、公開回や別脚注との同日時衝突を保留します。
  照合できた一般前売の可能性がある共同開催回は、[`catalog-import.md`](./catalog-import.md)の既存例外に従って明示時刻で取り込み、時刻不明の通常貸切は除外します。
  共同開催脚注の曜日には既知の`・祝`併記を受け入れ、曜日・日付・時刻の照合を維持します。アルテミスで確認した退団公演後のサヨナラショー案内は、全文定型と明示された2回の日時・表の脚注番号がすべて一致する場合だけ受け入れます。案内から別のOccurrenceや終演時刻を生成しません。
  時刻・既知注記・領域内の注意書きを全文で検証し、取り消し線・画像等の意味を落とすmarkupや未知の告知は保留します。
  配役交代の`●`は、その日程ページの役替わり凡例で確認できた色の印だけを受け入れます。凡例不明・未知色・未知の記号を一律に削除しません。
  同じ公式一覧に明記された会場別の一般前売日は14件をdate-onlyのTicketOpportunity候補として解析でき、14件すべてがEvent source keyに対応しました。
  このHTML ticket sourceは管理者の手動shadow取得に限り`enabled: true`/`scheduledEnabled: false`とします。公演別ticket pageへの公開済みlinkがある場合、
  宝塚友の会の第1〜第3抽選と宝塚歌劇共通ID＋の抽選について、明記された申込開始・締切・結果照会を時刻付きで別候補にします。link未掲載の先行販売は
  推測せず、読み取れない時刻はfail closedにします。2026-09-27の読み取り専用canaryでは14 requestで一般前売14件と、公開済みの先行抽選15件
  （友の会第1〜第3抽選が各4件、共通ID＋抽選が3件）を解析しました。これはProduction candidateのstageや正確性gateの完了を意味しません。
  PDF sourceの抽出精度gateは、現在のPDF（12月号）で件数・内容が完全一致したことをもって通過し、#1108で週次へ昇格しました（新しい号での失敗時は、その時点で修正のIssueを切ります）。初期のmanual gateではEvent取得・候補確認/反映・変更なし再取得を先に行い、その後にHTML TicketのEvent紐づけ/候補内容と変更なし再取得を個別に確認します。この手順は追加取得の許可ではありません。現在のHTML TicketはscheduledEnabled=falseを維持し、Eventの初回自然週次が健全と確認された後、Ticket固有の新鮮なgateと別PRで昇格を判断します。手動取得の有効化は定期取得の許可や正確性の証明を意味しません。
  Londonの共通ID＋で確認した、先行販売の詳細を後日掲載する定型案内は、全文と既知のsection構造が一致する場合だけ未公表として候補を作りません。友の会の公開済み抽選と一般前売は通常どおり解析し、未知の案内・日時・markupや同sectionの重複は停止します。後日、完全な抽選日時が公開された場合は通常の安定したidentityで解析します。
  HTML候補が別のsource identityの既存Ticketと重なる場合、既存ID・source key・memoを保持し、自動統合・改名は行いません。後の人による候補確認で同一抽選と確認できた場合に限り、重複候補を「取り込み不要として却下」します。この手順自体は候補操作や本番取込の実行許可ではなく、Eventへの紐づけ操作もTicket同士の統合ではありません。

## sourceごとの昇格gate

`scheduledEnabled` flagを変更する前に、そのsourceのrollout PRまたはIssue commentへevidenceを記録します。次のすべてが必須です。

1. operatorがsource固有のterms、robots指示、対象の公開page/APIへのaccess許可、適切なrequest cadence/rate limitを確認済みであること。
   技術的に到達可能であることはpolicy上の許可を意味しません。
2. adapterが現行official contentに対するcleanで上限付きのshadow canaryを実施済みであること: 物理eventとの関連性、Event/Occurrence/ticketの
   精度、paginationまたはpage coverageの完全性、時刻を推測で作らないこと、曖昧または形式不正なdataでfail closedとなること。page単位のhold reportを
   行うsourceでは、正確な日付のindex rowすべてを、検証済みcandidateまたは明示的なheld pageとして説明できなければなりません。正常終了を完全な
   coverageの証明とせず、計測された欠落を確認します。
3. 安定したsource identityとcontent-hash behaviorが実証されていること。変化のない2回目のrunでは重複review candidateを0件stageし、contentまたは
   planに変更があれば引き続きreview可能であること。該当する場合はretry、provider failure、sourceをまたぐ同一Eventのevidenceも含めます。
4. sourceがすでに`enabled: true`、`shadow: true`、`policyState: "approved"`であること。`planned`または`hold`のsourceを`scheduledEnabled`だけの
   変更で昇格することはできません。
5. raw HTML、PDF byte、provider responseをdurable candidateとして保持しないこと。reviewとapplyは引き続き人のgateを必要とします。

一度に昇格するsourceは1つだけにします。ただしVpass宝塚・東/西は同じsite templateとadapterを共有するため、2026-12-24の判断で
東・西を同一単位として同時に昇格しました（片方だけの有効化はしません）。終日calendar recordだけでは、正確な開演時刻も物理eventとの関連性も確定しません。

Kabukiをmanual Production shadow checkする場合、designated catalog creatorは`/catalog/imports`の**取得の状況**タブを開き、**歌舞伎 公演情報**の行の**いま取得**を1回選択できます。
これは`event.kabuki-bito.schedule`だけを開始し、candidateをapproveまたはapplyしません。Workflowの完了を待ち、次のrunの前に
candidate queueと最新held-page reportの両方を確認してください。このbuttonはsourceごとの別個のscheduling gateの代わりにはなりません。
手動取得のある14 source（`event.kabuki-bito.schedule`、`ticket.shochiku.schedule`、`event.takarazuka.revue`、
`ticket.takarazuka.revue-general-sale`、`ticket.takarazuka-friends.schedule-pdf`、`event.meme-tokyo.calendar`、`event.arcana-project.calendar`、`event.sayostay.schedule`、`event.cynhn.calendar`、`event.pupa.schedule`、`event.kyurushite.schedule`、`event.chumtoto.schedule`、`ticket.vpass.takarazuka-east`、`ticket.vpass.takarazuka-west`）は、**取得の状況**タブの各取得元の行に直近の実行結果（手動・定期を問わず最新run）を表示します。実行日時、状態（実行中／完了／失敗）、
週次sourceの翌日の再試行runであれば状態の後ろに「（再試行）」、完了時はそのrunの候補件数と保留ページ件数、失敗時は`failure_phase`・`failure_reason`・`failure_classification`を読める文言で示します。完了かつ候補0件は
「変更なし」として失敗と区別されます。開始後または実行中は約5秒ごとに最新runを読み直し、終了を検知するとcandidate queueと保留ページ表示も
自動更新します。直近のrunが失敗した取得元の数は**取得の状況**タブ名に「失敗 N」として示します。歌舞伎とチケット販売情報の保留ページreportは、それぞれの取得元の行の中に表示します。約15分で自動確認を止めるため、その場合はpageをrefreshしてください。この表示は読み取り専用で、runの開始・retry・取消はしません。
MEME TOKYO.とARCANA PROJECT（SKIYAKI calendar）の行は表示されますが、Source Registryで`enabled`かつ`policyState: "approved"`になるまで
shadow routeは開始を拒否し、行には「取得を開始できませんでした」と表示されます。行の追加はsourceの有効化や定期取得の許可を意味しません。

確認待ち一覧では取り込み元・実行・状態を絞り、差分と元ページを照合してから同じ実行の候補を1件ずつ選びます。
**選択して承認して反映**で件数と対象を確認します。絞り込み変更・詳細を開く操作で選択は解除されます。
終演時刻を含む提案、注記・確認指示、復旧時の再確認、同一性が未解決のものは個別確認します。
宝塚の時刻は保存時に★の区別が残らないため、公演回を含む宝塚公演も個別確認します。
反映開始後は画面を更新し、反映処理中の**反映結果を確認**で状態を照会します。失敗は各行で確認します。

Event identityがblockedされたTicketOpportunityについて、sourceがその情報を提供する場合、`/catalog/imports`は同じvenue・yearの候補Eventを最大5件
表示します。これはsuggestionであり、自動matchではありません。選択前にofficial pageのtitleと期間をEventと比較します。適切な候補がなければ、既存の
catalog Event URLまたはUUIDを貼り付け、previewを確認してから**このEventに紐づけて承認**を選びます。これは同じticket source identityの後続scanに
使う確認済みbindingを記録しますが、ticketをapplyするものではありません。**カタログへ反映**は別の手順です（確認待ちの候補シートの**承認して反映**は承認に続けてapplyを開始しますが、bindingによる承認はapplyを開始しません）。`source_key`のないactiveな手動登録Eventも
bindingでき、確認済みEvent IDを保持します。cancelled/deletedされたEvent、またはidentityが変わったEventは、黙って別のEventへredirectせず、再びholdします。
sourceが実際には別performanceを示す場合、似ているだけのEventを選択しないでください。
manual binding済みcandidateが既存TicketOpportunityを更新する場合、未解決candidateにはその更新内容がreview用に表示されていなかったため、applyは
`source_changed`で停止します。ticket scanを再実行し、新たに解決された変更を確認してからapproveしてください。
approved candidateのapplyが失敗し、operatorが追加対応は不要と確認した場合（例: より正確なTicketOpportunityがすでにcatalogにある場合）、
**対応不要として閉じる**を選択します。これによりactive review queueから取り除かれるのは失敗candidateだけです。approval、failure、closeしたactor、close時刻は
databaseに残ります。close操作でcatalog dataを削除したり、失敗したapplyをretryしたりすることはできません。新たなreviewが必要な変更には使用しないでください。

## 有効化と観測

1. [#682](https://github.com/reitojike/stage-tracker/issues/682)の、pathを限定したCron machine-auth/proxy実装を検証します。sessionless Cron requestは
   routeへ到達し、その他のprotected routeは引き続きdefault-denyでなければなりません。Vercel projectのProduction environment variableとして
   `CRON_SECRET`を登録します。これはingestion用Supabase secret keyとは別です。値ではなくvariable名と存在だけを確認してください。
2. source固有PRで、clear済みsourceの`scheduledEnabled`だけを`true`にします。新規追加・昇格するsourceの既定スケジュールは週次・土曜日07:00 JST
   （`fetchCadenceHint: "weekly"`）です。`apps/web/vercel.json`には`/api/official-import/cron`の毎日22:00 UTC（07:00 JST）の日次UTC Cron登録が
   1つあり、後続sourceも同じrouteとcodeで管理される日次/週次cadenceを使います。overlap/rate
   evidenceを再確認せず、sourceごとに別jobを登録してはなりません。
   新しい取得元の定期取り込みを有効にする際は、同じPRで「公式情報の確認」（`/catalog/imports`）の「取得の状況」タブに、その取得元の「いま取得」ボタンと直近の実行結果を表示します。
3. repositoryのpre-PR gateとpost-PR convergenceを実行します。merge後、Cronを有効と扱う前にProduction deploymentの成功を確認します。
4. 最初のdue slotを2回以上観測します: `official_import_runs`の件数とstatus、candidate/review/applyの結果、変更なしrunでcandidateが0件となるbehavior、
   failure分類、request量、provider costの概算。同じEventを扱う別々のofficial sourceがcatalog Eventを重複作成していないことを確認します。evidenceを#634に
   記録します。Productionのrun ID、snapshot、世帯データは公開Issueではなく非公開の親レポートに残します。Kabuki EventとShochiku Ticketは週次復旧後の最初の2 slotについて、各sourceのrunごとにindex/detail coverage、held pageと理由、意図しない候補の増加、候補重複、重複起動、fetch failure、request量を確認します。heldを含む完了はpartialのまま評価し、回帰があれば該当sourceを停止するか修正します。週次への切替だけで#781や#634を完了としません。
   `source_parse`が発生した場合は、保留ページのreportと実行ログの`Official source page has unsupported format`を確認し、`sourceId`と`canonicalUrl`を記録します。取得上限は別の`Official source request limit reached`として扱います。runの失敗区分だけでは対象ページを特定できないため、ログが残っている間に確認してください。
5. acquisitionまたはpolicyのevidenceが後退した場合、rollback PRで`scheduledEnabled`を`false`に戻します。candidate approvalとcatalog applyは別操作の
   ままとし、rollback手段として使わないでください。

Vercel Cron deliveryは重複または遅延する場合があり、自動retryはありません。routeのsame-slot identityとdatabase lease guardで重複workを制限しますが、
exactly-once deliveryを前提とせず、operatorは失敗runや欠落runを確認してください。あるsourceのfailureによって、routeが他のdue sourceを試す処理を
停止してはなりません。

## Kabuki application rollback

DBガード有効化後は、[互換性境界](../architecture/kabuki-compat-expand.md#cutover-and-rollback-boundary)を維持し、次の順で行います。

1. 適用済みmigration、publication ordinal、held/recovery evidence、DBガードを保持します。application rollbackはDB状態を戻しません。
   過去の権限のbackfill、ガード解除、split-write経路の復活は行いません。
2. 適用済みschemaと互換性がある、成功確認済みのruntimeを選びます。publication-run FKの明示reader、candidate-aware atomic apply、
   正確なfreshness-marker consumer、recovery-marker loader/UI、Workflow予約pathのproxy境界を備えることを確認します。
   旧automated経路はガードを迂回できず、確認済みapplied replayは無変更のまま、不適合callerはfail closedです。不適合runtimeを復旧先にしません。
3. scheduled開始と新しい手動start/applyがない、範囲を限定した運用窓をoperatorと確保します。切替前に、旧queued/waiting/retrying Workflowと、
   切替前からのDB transactionが自然に終了したことを別々に確認します。idle-in-transactionとprepared transactionも含みます。
   lease期限切れ、応答消失、application rollbackだけをdrainの証拠にしません。
4. 互換runtimeを通常のmain/deployment経路でリリースします。意図したProduction commitのREADY、repositoryとmigration履歴の一致、
   必要なRPC/guardの残存を確認してから運用窓を終えます。実取込や過去source evidenceのreplayをdeploy確認の代わりにしません。
   互換性またはdrainが不明なら保留し、ガードを維持した互換修正を用意します。

[#806](https://github.com/reitojike/stage-tracker/pull/806)の有効化・drain観測は当時の切替の証拠であり、後のrollback窓に流用しません。
これはdeployment rollbackの順序定義です。実地のdeployment rollback演習は未実施であり、SQL transaction rollbackとapplied replayの
テスト結果を演習済みの証拠として扱いません。
