// Pure round logic for Arisan Stellar — no network, unit-testable.
//
// A cycle has exactly one round per member. In round r (1-based) every
// member contributes `contributionXlm` to the escrow and the whole pot is
// paid to rotation[r - 1], so each member receives the pot exactly once.
// Contributions, payouts, and refunds are identified on-chain by memos:
//   arisan:r<round>:contrib   member -> escrow
//   arisan:r<round>:payout    escrow -> rotation[round - 1]
//   arisan:r<round>:refund    escrow -> contributing member (stuck cycle)
//
// All money comparisons use integer stroops (BigInt); XLM numbers in the
// summaries are display-only derivatives.
import { xlmToStroops, stroopsToXlm, contributionStroops, potStroops } from "./money.js";

const MEMO_RE = /^arisan:r(\d+):(contrib|payout|refund)$/;

export function parseArisanMemo(memo) {
  if (typeof memo !== "string") return null;
  const m = MEMO_RE.exec(memo.trim());
  if (!m) return null;
  return { round: Number(m[1]), kind: m[2] };
}

export function potFor(group) {
  return Number(stroopsToXlm(potStroops(group)));
}

export function recipientFor(group, round) {
  assertRoundInCycle(group, round);
  return group.rotation[round - 1];
}

export function assertRoundInCycle(group, round) {
  const n = group.members.length;
  if (!Number.isInteger(round) || round < 1 || round > n) {
    throw new Error(
      `round ${round} is outside the cycle (1..${n}); ` +
      `each member receives the pot exactly once per cycle`
    );
  }
}

export function summarizeRounds(entries, group) {
  const due = contributionStroops(group);
  const pot = potStroops(group);
  const rounds = group.members.map((_, i) => {
    const round = i + 1;
    return {
      round,
      recipient: group.rotation[i],
      pot: Number(stroopsToXlm(pot)),
      potStroops: pot.toString(),
      contributions: {},
      contributionStroopsBy: {},
      contributionTxs: {},
      contributedBy: [],
      missing: [...group.members],
      contributionsTotal: 0,
      contributionsTotalStroops: "0",
      payout: null,
      extraPayouts: [],
      refunds: [],
      refundedByMember: {},
      anomalies: [],
      status: "collecting",
    };
  });
  const contribStroops = rounds.map(() => new Map());
  const refundStroops = rounds.map(() => new Map());

  for (const e of entries) {
    const parsed = parseArisanMemo(e.memo);
    if (!parsed || parsed.round < 1 || parsed.round > rounds.length) continue;
    const r = rounds[parsed.round - 1];
    let stroops;
    try { stroops = xlmToStroops(e.amount); } catch { continue; }
    if (stroops <= 0n) continue;

    if (parsed.kind === "contrib") {
      if (e.to !== group.escrow || !group.members.includes(e.from)) continue;
      contribStroops[parsed.round - 1].set(
        e.from, (contribStroops[parsed.round - 1].get(e.from) || 0n) + stroops);
      (r.contributionTxs[e.from] ||= []).push(e.tx);
    } else if (parsed.kind === "refund") {
      if (e.from !== group.escrow) continue;
      const record = { to: e.to, amount: Number(stroopsToXlm(stroops)),
        amountStroops: stroops.toString(), tx: e.tx, at: e.at };
      r.refunds.push(record);
      if (!group.members.includes(e.to)) {
        r.anomalies.push(`refund of ${record.amount} XLM went to non-member ${e.to} (tx ${e.tx})`);
      } else {
        refundStroops[parsed.round - 1].set(
          e.to, (refundStroops[parsed.round - 1].get(e.to) || 0n) + stroops);
      }
    } else {
      // Any payout-memo payment out of the escrow counts as this round's
      // payout for guard purposes, even to the wrong address/amount, so a
      // second payout can never be justified as a "correction". The
      // mismatch is surfaced as an anomaly, not displayed as clean.
      if (e.from !== group.escrow) continue;
      const anomalies = [];
      if (e.to !== r.recipient) {
        anomalies.push(`payout went to ${e.to}, not rotation recipient ${r.recipient}`);
      }
      if (stroops !== pot) {
        anomalies.push(`payout amount ${stroopsToXlm(stroops)} XLM != pot ${stroopsToXlm(pot)} XLM`);
      }
      const record = { to: e.to, amount: Number(stroopsToXlm(stroops)),
        amountStroops: stroops.toString(), tx: e.tx, at: e.at, anomalies };
      if (r.payout) {
        r.extraPayouts.push(record);
        r.anomalies.push(`extra payout-memo payment of ${record.amount} XLM to ${e.to} (tx ${e.tx})`);
      } else {
        r.payout = record;
        r.anomalies.push(...anomalies);
      }
    }
  }

  rounds.forEach((r, i) => {
    let total = 0n;
    for (const m of group.members) {
      const s = contribStroops[i].get(m) || 0n;
      if (s > 0n) {
        r.contributions[m] = Number(stroopsToXlm(s));
        r.contributionStroopsBy[m] = s.toString();
      }
      if (s > due) r.anomalies.push(`member ${m} over-contributed ${stroopsToXlm(s-due)} XLM in round ${r.round}; excess is not pot money and must be refunded/resolved`);
      total += s;
      const refunded = refundStroops[i].get(m) || 0n;
      if (refunded > 0n) r.refundedByMember[m] = Number(stroopsToXlm(refunded));
      if (refunded > s) {
        r.anomalies.push(`member ${m} was refunded ${stroopsToXlm(refunded)} XLM but only contributed ${stroopsToXlm(s)} XLM`);
      }
    }
    r.contributionsTotalStroops = total.toString();
    r.contributionsTotal = Number(stroopsToXlm(total));
    r.contributedBy = group.members.filter((m) => (contribStroops[i].get(m) || 0n) >= due);
    r.missing = group.members.filter((m) => !r.contributedBy.includes(m));
    const refundTotal = [...refundStroops[i].values()].reduce((a, b) => a + b, 0n);
    const fullyRefunded = total > 0n && refundTotal >= total &&
      group.members.every((m) => (refundStroops[i].get(m) || 0n) >= (contribStroops[i].get(m) || 0n));
    r.status = r.payout ? "paid"
      : fullyRefunded ? "refunded"
      : r.missing.length === 0 ? "ready" : "collecting";
    if (r.payout && r.refunds.length > 0) {
      r.anomalies.push("round has both a payout and refund(s); investigate before continuing the cycle");
    }
  });
  return rounds;
}

export function assertCanPayout(rounds, group, round) {
  assertRoundInCycle(group, round);
  const r = rounds[round - 1];
  if (r.payout) {
    throw new Error(
      `round ${round} already paid out (${r.payout.amount} XLM to ` +
      `${r.payout.to}, tx ${r.payout.tx}); refusing double payout`
    );
  }
  if (r.refunds.length > 0) {
    throw new Error(
      `round ${round} has refund(s) on-chain; refusing payout until the group ` +
      `resolves the stuck cycle (a payout after a refund would double-spend contributions)`
    );
  }
  if (r.anomalies.length > 0) throw new Error(`round ${round} has anomalies; refusing payout until resolved: ${r.anomalies.join("; ")}`);
  if (r.missing.length > 0) {
    throw new Error(
      `round ${round} is not fully funded: missing contributions from ` +
      `${r.missing.join(", ")} (${r.contributedBy.length}/${group.members.length} in)`
    );
  }
  return r;
}

export function assertCanContribute(rounds, group, round, memberPublicKey) {
  assertRoundInCycle(group, round);
  if (!group.members.includes(memberPublicKey)) {
    throw new Error(`${memberPublicKey} is not a member of this group`);
  }
  const r = rounds[round - 1];
  if (r.payout) {
    throw new Error(`round ${round} already paid out; contributions are closed`);
  }
  if (r.status === "refunded" || r.refunds.length > 0) {
    throw new Error(`round ${round} is being refunded; contributions are closed`);
  }
  if (remainingStroopsFor(rounds, group, round, memberPublicKey) <= 0n) {
    throw new Error(
      `${memberPublicKey} already contributed ${r.contributions[memberPublicKey]} XLM ` +
      `for round ${round}; refusing duplicate contribution`
    );
  }
  return r;
}

export function remainingStroopsFor(rounds, group, round, memberPublicKey) {
  assertRoundInCycle(group, round);
  const paid = BigInt(rounds[round - 1].contributionStroopsBy[memberPublicKey] || "0");
  const due = contributionStroops(group);
  return paid >= due ? 0n : due - paid;
}

// Refund plan for a stuck cycle: every contributor gets back exactly what
// they put in for the round, minus any refund already received.
export function planRefund(rounds, group, round) {
  assertRoundInCycle(group, round);
  const r = rounds[round - 1];
  if (r.payout) {
    throw new Error(`round ${round} already paid out; nothing to refund`);
  }
  const plan = [];
  for (const m of group.members) {
    const contributed = BigInt(r.contributionStroopsBy[m] || "0");
    const already = xlmToStroops(r.refundedByMember[m] || 0);
    const owed = contributed - already;
    if (owed > 0n) {
      plan.push({ to: m, stroops: owed.toString(), amountXlm: stroopsToXlm(owed) });
    }
  }
  if (plan.length === 0) {
    throw new Error(`round ${round} has no un-refunded contributions; nothing to refund`);
  }
  return plan;
}

export function assertCanRefund(rounds, group, round) {
  return planRefund(rounds, group, round);
}

export function cycleProgress(rounds) {
  const paid = rounds.filter((r) => r.status === "paid");
  return {
    roundsTotal: rounds.length,
    roundsPaid: paid.length,
    roundsRefunded: rounds.filter((r) => r.status === "refunded").length,
    recipientsPaidInOrder: paid.map((r) => r.payout.to),
    anomalies: rounds.flatMap((r) => r.anomalies.map((a) => `round ${r.round}: ${a}`)),
    complete: paid.length === rounds.length,
  };
}
