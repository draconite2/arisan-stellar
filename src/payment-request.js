// SEP-7 payment requests for contributions.
//
// The #1 avoidable arisan error is a wrong amount or memo, which breaks
// round accounting. A SEP-7 `web+stellar:pay` URI lets any compatible
// Stellar wallet prefill destination + amount + exact memo, so members
// only review and sign in their own wallet. No seed ever touches this app.
// Spec: https://developers.stellar.org/docs/build/apps/wallet/sep7
import { assertRoundInCycle } from "./rounds.js";
import { contributionStroops, stroopsToXlm } from "./money.js";

export function contributionPaymentUri(group, round) {
  assertRoundInCycle(group, round);
  const params = new URLSearchParams({
    destination: group.escrow,
    amount: stroopsToXlm(contributionStroops(group)),
    memo: `arisan:r${round}:contrib`,
    memo_type: "MEMO_TEXT",
    msg: `${group.name} putaran ${round}`,
  });
  return `web+stellar:pay?${params.toString()}`;
}
