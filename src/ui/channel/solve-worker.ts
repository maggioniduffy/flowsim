import { runChannelCase, type ChannelCase } from "../../channel";
import { channelIssue, type ChannelSolveOutcome } from "../../results/channel-controller";

self.onmessage = ({ data }: MessageEvent<ChannelCase>) => {
  let outcome: ChannelSolveOutcome;
  try {
    outcome = runChannelCase(data);
  } catch (error) {
    outcome = { issue: channelIssue(error) };
  }
  postMessage(outcome);
};
