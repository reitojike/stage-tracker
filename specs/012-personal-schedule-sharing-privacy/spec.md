# Personal Schedule sharing / recipient privacy （廃止済み）

**Status**: 廃止済み

**Scope**: 個人予定の共有と受取人のプライバシー

## Authority Boundary

個人予定の共有、共有解除、自己離脱を廃止した。以前の共有による閲覧権限は残らず、共有先のメールアドレスも取得できない。

専用のテーブル、RLS ポリシー、トリガー、RPC は削除した。既存データは移行しない。
廃止前の仕様は Git 履歴、廃止の経緯は [#1039](https://github.com/reitojike/stage-tracker/issues/1039) を参照。
