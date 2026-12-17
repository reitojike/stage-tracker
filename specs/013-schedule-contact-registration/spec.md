# 共有相手登録 （廃止済み）

**Status**: 廃止済み

**Scope**: 共有相手の申請・承認・呼び名・登録解除

## Authority Boundary

共有相手の登録を廃止した。申請、承認、拒否、取消、一覧取得、呼び名の設定、登録解除は提供しない。

専用のテーブル、RLS ポリシー、トリガー、RPC は削除した。既存データは移行しない。
廃止前の仕様は Git 履歴、廃止の経緯は [#1039](https://github.com/reitojike/stage-tracker/issues/1039) を参照。
