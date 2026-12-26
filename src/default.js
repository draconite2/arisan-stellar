// Winner-default handling: an early recipient who stops contributing
// cannot be slashed (no collateral, by design), so the honest remedy is
// machine-checkable containment: detect from the public ledger, pause
// further payouts, refund the stuck round's contributors by majority,
// record the exact shortfall as a public obligation (no interest/fee),
// and exclude the defaulter from the next cycle until cured.
import { contributionStroops, stroopsToXlm } from "./money.js";
import { planRefund } from "./rounds.js";
import { requiredConsents } from "./musyawarah.js";

export function assessDefaults(rounds, group, { currentRound } = {}) {
  const due = contributionStroops(group);
  const paidRecipients = new Set(rounds.filter(r=>r.payout).map(r=>r.payout.to));
  const defaults=[];
  for (const member of group.members) {
    if (!paidRecipients.has(member)) continue;
    const missedRounds=[]; let shortfall=0n;
    for (const r of rounds) {
      if (r.payout) continue;
      if (currentRound && r.round>currentRound) continue;
      const paid=BigInt(r.contributionStroopsBy[member]||"0");
      if (paid<due){missedRounds.push(r.round); shortfall+=due-paid;}
    }
    if (missedRounds.length) defaults.push({member, receivedPot:true, missedRounds,
      shortfallStroops:shortfall.toString(), shortfallXlm:stroopsToXlm(shortfall),
      status:"winner-default", interestXlm:0, feeXlm:0});
  }
  return defaults;
}

export function planDefaultRecovery(rounds, group, { currentRound, consents=[] }={}) {
  const defaults=assessDefaults(rounds,group,{currentRound});
  if(!defaults.length) return {action:"none",defaults,payoutPaused:false};
  const consentSet=new Set(consents.filter(k=>group.members.includes(k) && !defaults.some(d=>d.member===k)));
  const required=requiredConsents(group);
  let refundPlan=[]; try{refundPlan=planRefund(rounds,group,currentRound);}catch{}
  return {action:"pause-and-mediate", defaults, payoutPaused:true,
    refundCurrentRound:refundPlan,
    excludeFromNextCycleUntilCured:defaults.map(d=>d.member),
    cure:"pay exact shortfall with original contrib memos; no interest or fee",
    majorityConsent:{required, received:consentSet.size, approved:consentSet.size>=required},
    collateralSlashed:false};
}

export function assertNoWinnerDefault(rounds, group, opts={}) {
  const defaults=assessDefaults(rounds,group,opts);
  if(defaults.length) throw new Error(`payout paused: winner-default by ${defaults.map(d=>d.member).join(", ")}; mediate/refund stuck round first`);
  return true;
}
