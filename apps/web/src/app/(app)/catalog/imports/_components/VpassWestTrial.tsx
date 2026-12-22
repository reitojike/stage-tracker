import {
  ManualShadowRun,
  type ManualShadowRunProps,
} from "./KabukiManualShadowRun";

export function VpassWestTrial(
  props: ManualShadowRunProps<"ticket.vpass.takarazuka-west">,
) {
  return (
    <ManualShadowRun
      {...props}
      sourceId="ticket.vpass.takarazuka-west"
      endpoint="/api/official-import/shadow-trial"
      headingId="vpass-west-trial"
      name="Vpass 宝塚（西）影試験"
      note="試験取得のみ。候補は反映されません。"
    />
  );
}
