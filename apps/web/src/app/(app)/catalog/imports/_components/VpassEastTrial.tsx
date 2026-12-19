import {
  ManualShadowRun,
  type ManualShadowRunProps,
} from "./KabukiManualShadowRun";

export function VpassEastTrial(
  props: ManualShadowRunProps<"ticket.vpass.takarazuka-east">,
) {
  return (
    <ManualShadowRun
      {...props}
      sourceId="ticket.vpass.takarazuka-east"
      endpoint="/api/official-import/shadow-trial"
      headingId="vpass-east-trial"
      name="Vpass 宝塚（東）影試験"
      note="試験取得のみ。候補は反映されません。"
    />
  );
}
