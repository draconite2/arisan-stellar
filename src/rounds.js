// Pure round logic for Arisan Stellar — no network, unit-testable.
//
// A cycle has exactly one round per member. In round r (1-based) every
// member contributes `contributionXlm` to the escrow and the whole pot is
// paid to rotation[r - 1], so each member receives the pot exactly once.
// Contributions and payouts are identified on-chain by structured memos:
//   arisan:r<round>:contrib   member -> escrow
//   arisan:r<round>:payout    escrow -> rotation[round - 1]

const MEMO_RE = /^arisan:r(\d+):(contrib|payout)$/;

export function parseArisanMemo(memo) {
  if (typeof memo !== "string") return null;
  const m = MEMO_RE.exec(memo.trim());
  if (!m) return null;
  return { round: Number(m[1]), kind: m[2] };
}

export function potFor(group) {
  return group.contributionXlm * group.members.length;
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

// entries: ledger rows { from, to, amount, memo, tx, at } (amount in XLM,
// string or number). Returns one summary object per round in the cycle.
export function summarizeRounds(entries, group) {
  const rounds = group.members.map((_, i) => {
    const round = i + 1;
    return {
      round,
      recipient: group.rotation[i],
      pot: potFor(group),
      contributions: {}, // member -> total XLM contributed this round
      contributionTxs: {}, // member -> [tx hashes]
      contributedBy: [],
      missing: [...group.members],
      contributionsTotal: 0,
      payout: null, // { to, amount, tx, at } — first payout seen for the round
      extraPayouts: [], // any further payout-memo payments (should never exist)
      status: "collecting", // collecting | ready | paid
    };
  });

  for (const e of entries) {
    const parsed = parseArisanMemo(e.memo);
    if (!parsed || parsed.round < 1 || parsed.round > rounds.length) continue;
    const r = rounds[parsed.round - 1];
    const amount = Number(e.amount);
    if (!Number.isFinite(amount)) continue;

    if (parsed.kind === "contrib") {
      // Only count real contributions: member -> escrow.
      if (e.to !== group.escrow || !group.members.includes(e.from)) continue;
      r.contributions[e.from] = (r.contributions[e.from] || 0) + amount;
      (r.contributionTxs[e.from] ||= []).push(e.tx);
    } else {
      // Any payout-memo payment out of the escrow counts as this round's
      // payout for guard purposes, even if it went to the wrong address —
      // that way a second payout can never be justified as a "correction".
      if (e.from !== group.escrow) continue;
      const record = { to: e.to, amount, tx: e.tx, at: e.at };
      if (r.payout) r.extraPayouts.push(record);
      else r.payout = record;
    }
  }

  for (const r of rounds) {
    r.contributedBy = group.members.filter(
      (m) => (r.contributions[m] || 0) >= group.contributionXlm
    );
    r.missing = group.members.filter((m) => !r.contributedBy.includes(m));
    r.contributionsTotal = Object.values(r.contributions)
      .reduce((sum, v) => sum + v, 0);
    r.status = r.payout ? "paid" : r.missing.length === 0 ? "ready" : "collecting";
  }
  return rounds;
}

// Guard: refuse to pay a round before every member has contributed, and
// refuse to pay any round twice. Throws with a human-readable reason.
export function assertCanPayout(rounds, group, round) {
  assertRoundInCycle(group, round);
  const r = rounds[round - 1];
  if (r.payout) {
    throw new Error(
      `round ${round} already paid out (${r.payout.amount} XLM to ` +
      `${r.payout.to}, tx ${r.payout.tx}); refusing double payout`
    );
  }
  if (r.missing.length > 0) {
    throw new Error(
      `round ${round} is not fully funded: missing contributions from ` +
      `${r.missing.join(", ")} (${r.contributedBy.length}/${group.members.length} in)`
    );
  }
  return r;
}

// Guard: refuse a duplicate contribution from a member who already paid
// their full share for the round.
export function assertCanContribute(rounds, group, round, memberPublicKey) {
  assertRoundInCycle(group, round);
  if (!group.members.includes(memberPublicKey)) {
    throw new Error(`${memberPublicKey} is not a member of this group`);
  }
  const r = rounds[round - 1];
  if (r.payout) {
    throw new Error(`round ${round} already paid out; contributions are closed`);
  }
  if ((r.contributions[memberPublicKey] || 0) >= group.contributionXlm) {
    throw new Error(
      `${memberPublicKey} already contributed ${r.contributions[memberPublicKey]} XLM ` +
      `for round ${round}; refusing duplicate contribution`
    );
  }
  return r;
}

export function cycleProgress(rounds) {
  const paid = rounds.filter((r) => r.status === "paid");
  return {
    roundsTotal: rounds.length,
    roundsPaid: paid.length,
    recipientsPaidInOrder: paid.map((r) => r.payout.to),
    complete: paid.length === rounds.length,
  };
}
