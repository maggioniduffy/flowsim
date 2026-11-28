import { buildReach, type ChannelCase } from "./case";
import { solveMixedProfile, type MixedProfileResult } from "./jump";
import { solveProfile, type ProfileBranch, type ProfileResult } from "./profile";

export type ChannelCaseResult = { readonly discharge: number } & (
  | { readonly regime: ProfileBranch; readonly profile: ProfileResult }
  | { readonly regime: "mixed"; readonly profile: MixedProfileResult }
);

/**
 * Solve each discharge in input order. Mixed results retain the solver's
 * jump, interior critical control or unresolved sweeps and their row flags.
 */
export function runChannelCase(channelCase: ChannelCase): ChannelCaseResult[] {
  const reach = buildReach(channelCase);
  const { regime, boundaries, solver } = channelCase;
  return channelCase.discharges.map((discharge) => {
    const options = { ...solver, discharge };
    if (regime === "mixed") {
      const profile = solveMixedProfile(reach, {
        ...options, upstreamBoundary: boundaries.upstream, downstreamBoundary: boundaries.downstream,
      });
      return { discharge, regime, profile };
    }
    const profile = solveProfile(reach, regime === "subcritical" ? {
      ...options, regime, boundary: boundaries.downstream, secondBoundary: boundaries.upstream,
    } : {
      ...options, regime, boundary: boundaries.upstream, secondBoundary: boundaries.downstream,
    });
    return { discharge, regime, profile };
  });
}
