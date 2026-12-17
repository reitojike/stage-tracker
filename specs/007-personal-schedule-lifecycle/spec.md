# Personal Schedule ライフサイクル（廃止済み）

**Status**: 廃止済み

**Scope**: 個人予定の作成・編集・削除と表示

## Authority Boundary

個人予定を保存する機能は廃止した。Home と Calendar に個人予定を表示せず、参加予定との重複判定にも使用しない。

専用のテーブル、RLS ポリシー、トリガー、RPC は削除した。既存データは移行しない。
廃止前の仕様は Git 履歴、廃止の経緯は [#1039](https://github.com/reitojike/stage-tracker/issues/1039) を参照。
