// Integer-stroop money handling. 1 XLM = 10,000,000 stroops.
// All comparisons in round logic use BigInt stroops so float rounding
// (0.1 + 0.2 !== 0.3) can never mark a member paid/unpaid incorrectly.

export const STROOPS_PER_XLM = 10_000_000n;

// Parse an XLM amount (decimal string from Horizon, or a JS number from
// group params) into integer stroops. Rejects >7 decimal places,
// exponent notation, negatives, and non-finite values.
export function xlmToStroops(amount) {
  let s;
  if (typeof amount === "bigint") return amount * STROOPS_PER_XLM;
  if (typeof amount === "number") {
    if (!Number.isFinite(amount)) throw new Error(`invalid XLM amount: ${amount}`);
    s = amount.toFixed(7);
    // toFixed rounds; verify round-trip so 0.00000001 is rejected, not
    // silently rounded to 0 or 1 stroop.
    if (Math.abs(Number(s) - amount) > 1e-12) {
      throw new Error(`XLM amount ${amount} has more than 7 decimal places (below 1 stroop)`);
    }
  } else if (typeof amount === "string") {
    s = amount.trim();
  } else {
    throw new Error(`invalid XLM amount: ${amount}`);
  }
  const m = /^(\d+)(?:\.(\d{1,7}))?$/.exec(s);
  if (!m) throw new Error(`invalid XLM amount: ${amount}`);
  const whole = BigInt(m[1]) * STROOPS_PER_XLM;
  const frac = BigInt((m[2] || "").padEnd(7, "0") || "0");
  return whole + frac;
}

// Format stroops as a canonical decimal XLM string for Stellar operations
// (e.g. 300000000n -> "30", 1n -> "0.0000001", 15000000n -> "1.5").
export function stroopsToXlm(stroops) {
  const v = BigInt(stroops);
  if (v < 0n) throw new Error("stroops cannot be negative");
  const whole = v / STROOPS_PER_XLM;
  const frac = (v % STROOPS_PER_XLM).toString().padStart(7, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : `${whole}`;
}

export function contributionStroops(group) {
  const s = xlmToStroops(group.contributionXlm);
  if (s <= 0n) throw new Error("contribution must be at least 1 stroop");
  return s;
}

export function potStroops(group) {
  return contributionStroops(group) * BigInt(group.members.length);
}
