import {
  getOfficialSource,
  OfficialSourceRegistryError,
} from "./source-registry";

const trialSources = new Set([
  "ticket.vpass.takarazuka-east",
  "ticket.vpass.takarazuka-west",
]);

export function getTrialShadowSource(id: string) {
  const source = getOfficialSource(id);
  return trialSources.has(id) &&
    source?.shadow &&
    !source.enabled &&
    !source.scheduledEnabled &&
    source.policyState === "hold"
    ? source
    : null;
}

export function requireTrialShadowSource(id: string) {
  const source = getTrialShadowSource(id);
  if (!source)
    throw new OfficialSourceRegistryError(
      "Source unavailable for shadow trial",
    );
  return source;
}
