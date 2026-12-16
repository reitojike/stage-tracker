/**
 * 個人予定の書き出し画面の固定文言（Spec 007 の移行手段、Spec 012 の共有の切り替え案内）。
 * 画面とテストで同じ文言を参照する。
 */
export const SCHEDULE_EXPORT_PATH = "/mypage/schedule-export";
export const SCHEDULE_EXPORT_DOWNLOAD_PATH = "/mypage/schedule-export/download";
export const SCHEDULE_EXPORT_FAILED_QUERY = "error=read-failed";

export const SCHEDULE_EXPORT_TITLE_JA = "個人予定の書き出し";
export const SCHEDULE_EXPORT_INTRO_JA =
  "登録済みの個人予定を ICS 形式のファイルに書き出して、Google カレンダーへ取り込めます。書き出されるのはあなたが登録した予定だけで、他の人から共有された予定は含まれません。";
export const SCHEDULE_EXPORT_DOWNLOAD_LABEL_JA = "ICS ファイルを書き出す";

export const SCHEDULE_EXPORT_IMPORT_HEADING_JA =
  "Google カレンダーへの取り込み手順";
export const SCHEDULE_EXPORT_IMPORT_STEPS_JA = [
  "「ICS ファイルを書き出す」を押して、ファイルを保存します。",
  "パソコンのブラウザで Google カレンダーを開きます（スマートフォンのアプリからは取り込めません）。",
  "右上の設定（歯車）から「設定」を開き、左側の「インポート / エクスポート」を選びます。",
  "「パソコンからファイルを選択」で保存したファイルを選び、追加先のカレンダーを選んで「インポート」を押します。",
] as const;
export const SCHEDULE_EXPORT_IMPORT_NOTE_JA =
  "取り込んだ予定は Google カレンダーの予定になります。取り込んだ後にこちらで予定を変更しても、Google カレンダーには反映されません。";

export const SCHEDULE_EXPORT_SHARING_HEADING_JA = "共有の切り替えのお願い";
export const SCHEDULE_EXPORT_SHARING_OWNER_JA =
  "予定を共有していた相手がいる場合: 書き出したファイルを取り込んでも、相手には共有されません。共有を続けるときは、取り込み先のカレンダーを Google カレンダーの共有機能（カレンダーの「設定と共有」）で相手と共有してください。";
export const SCHEDULE_EXPORT_SHARING_RECIPIENT_JA =
  "予定の共有を受けていた場合: 共有された予定はこの書き出しに含まれません。引き続き見たいときは、その予定を登録した人に、Google カレンダーの共有へ切り替えてもらうよう頼んでください。";

export const SCHEDULE_EXPORT_FAILED_TITLE_JA = "予定を書き出せませんでした";
