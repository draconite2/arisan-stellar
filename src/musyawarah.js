// Musyawarah Mode — the Indonesian-community differentiator.
//
// OrbitAjo-style products solve urgent timing needs with a loan against a
// future pot. Many Indonesian arisan groups instead solve them socially:
// the group deliberates (musyawarah) and swaps turns. That creates no debt,
// no interest/fee, and no credit score — but it only works when the rules
// are written down before money moves and consent is explicit.
//
// This module makes that social rule machine-checkable:
//   1. a written charter (akad) carried in the invite, with a stable digest;
//   2. emergency turn swaps requiring requester + current recipient +
//      majority member consent, preserving "everyone receives exactly once";
//   3. a due-date/grace schedule with reminder-only late policy (no fines);
//   4. polite, paste-ready group-chat reminders naming amount, memo, dates.
import { createHash } from "node:crypto";

export const REASON_CATEGORIES = ["medical", "school", "funeral", "livelihood", "other"];

export const DEFAULT_CHARTER = Object.freeze({
  startDate: null, // ISO date of round 1 due date; null = unscheduled demo
  intervalDays: 30,
  graceDays: 3,
  latePolicy: "reminder-only",
  swapPolicy: "musyawarah-majority",
  defaultRemedy: "pause-and-mediate",
});

const LATE_POLICIES = ["reminder-only"];
const SWAP_POLICIES = ["musyawarah-majority", "no-swaps"];
const DEFAULT_REMEDIES = ["pause-and-mediate"];

function isIsoDate(s) {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) &&
    !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
}

export function validateCharter(charter) {
  if (charter == null) return { ...DEFAULT_CHARTER };
  if (typeof charter !== "object" || Array.isArray(charter)) {
    throw new Error("charter must be an object");
  }
  const c = { ...DEFAULT_CHARTER, ...charter };
  if (c.startDate !== null && !isIsoDate(c.startDate)) {
    throw new Error("charter startDate must be an ISO date (YYYY-MM-DD) or null");
  }
  if (!Number.isInteger(c.intervalDays) || c.intervalDays < 1 || c.intervalDays > 366) {
    throw new Error("charter intervalDays must be an integer in 1..366");
  }
  if (!Number.isInteger(c.graceDays) || c.graceDays < 0 || c.graceDays > 60) {
    throw new Error("charter graceDays must be an integer in 0..60");
  }
  if (!LATE_POLICIES.includes(c.latePolicy)) {
    throw new Error(`charter latePolicy must be one of: ${LATE_POLICIES.join(", ")} (no interest/fines by design)`);
  }
  if (!SWAP_POLICIES.includes(c.swapPolicy)) {
    throw new Error(`charter swapPolicy must be one of: ${SWAP_POLICIES.join(", ")}`);
  }
  if (!DEFAULT_REMEDIES.includes(c.defaultRemedy)) {
    throw new Error(`charter defaultRemedy must be one of: ${DEFAULT_REMEDIES.join(", ")}`);
  }
  return c;
}

// Canonical digest of the agreed rules + rotation. Any change to amount,
// order, dates, or policies changes the digest, so members can compare the
// akad they agreed to against the invite they were sent.
export function charterDigest(group) {
  const charter = validateCharter(group.charter);
  const canonical = JSON.stringify({
    name: group.name,
    escrow: group.escrow,
    members: group.members,
    rotation: group.rotation,
    contributionXlm: group.contributionXlm,
    threshold: group.threshold,
    charter,
  });
  return createHash("sha256").update(canonical).digest("hex");
}

export function requiredConsents(group) {
  return Math.floor(group.members.length / 2) + 1;
}

// Propose swapping the current round's recipient with a later member who
// has an urgent need. Consent must include both affected members and reach
// a majority of all members — the same majority that must co-sign payout.
export function proposeEmergencySwap(rounds, group, { round, requester, reasonCategory, consents = [] }) {
  const charter = validateCharter(group.charter);
  if (charter.swapPolicy === "no-swaps") {
    throw new Error("this group's charter forbids turn swaps (swapPolicy: no-swaps)");
  }
  if (!REASON_CATEGORIES.includes(reasonCategory)) {
    throw new Error(`reasonCategory must be one of: ${REASON_CATEGORIES.join(", ")}`);
  }
  if (!group.members.includes(requester)) {
    throw new Error(`${requester} is not a member of this group`);
  }
  const r = rounds[round - 1];
  if (!r) throw new Error(`round ${round} is outside the cycle (1..${group.members.length})`);
  if (r.status === "paid" || r.payout) {
    throw new Error(`round ${round} already paid out; turn swaps are closed`);
  }
  const currentRecipient = group.rotation[round - 1];
  if (requester === currentRecipient) {
    throw new Error("requester already receives the pot this round");
  }
  const requesterRound = group.rotation.indexOf(requester) + 1;
  if (requesterRound < round) {
    throw new Error("requester already received the pot in an earlier round; swaps only move a later turn earlier");
  }
  const consentSet = new Set(consents.filter((k) => group.members.includes(k)));
  const required = requiredConsents(group);
  const missingConsents = group.members.filter((m) => !consentSet.has(m));
  const approved =
    consentSet.has(requester) && consentSet.has(currentRecipient) && consentSet.size >= required;
  return {
    type: "emergency-turn-swap",
    round,
    requester,
    currentRecipient,
    requesterOriginalRound: requesterRound,
    reasonCategory,
    consents: [...consentSet],
    requiredConsents: required,
    missingConsents,
    approved,
    debtCreated: false,
    feeXlm: 0,
  };
}

// Apply an approved swap: exchange the two rotation slots. Everyone still
// receives exactly once; the returned audit record is what the group shares
// alongside the new invite link (whose charter digest will differ).
export function applyEmergencySwap(group, proposal) {
  if (!proposal?.approved) {
    throw new Error(
      `emergency swap needs majority consent (${proposal?.requiredConsents ?? "?"} members, ` +
      `including requester and current recipient); not yet approved`
    );
  }
  const rotation = [...group.rotation];
  const a = proposal.round - 1;
  const b = proposal.requesterOriginalRound - 1;
  [rotation[a], rotation[b]] = [rotation[b], rotation[a]];
  const nextGroup = { ...group, rotation };
  return {
    group: nextGroup,
    audit: {
      type: "emergency-turn-swap",
      round: proposal.round,
      requester: proposal.requester,
      displacedRecipient: proposal.currentRecipient,
      displacedToRound: proposal.requesterOriginalRound,
      reasonCategory: proposal.reasonCategory,
      consents: proposal.consents,
      debtCreated: false,
      feeXlm: 0,
      charterDigestBefore: charterDigest(group),
      charterDigestAfter: charterDigest(nextGroup),
    },
  };
}

function addDays(isoDate, days) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// Due-date schedule from the charter. Status is calendar-only; combine with
// roundState() for who has actually paid. Late policy is reminder-only:
// lateFeeXlm is always 0, by design.
export function roundSchedule(group, now = new Date()) {
  const charter = validateCharter(group.charter);
  const today = (now instanceof Date ? now : new Date(now)).toISOString().slice(0, 10);
  return group.members.map((_, i) => {
    const round = i + 1;
    if (!charter.startDate) {
      return { round, recipient: group.rotation[i], dueDate: null, graceEnds: null, status: "unscheduled", lateFeeXlm: 0 };
    }
    const dueDate = addDays(charter.startDate, i * charter.intervalDays);
    const graceEnds = addDays(dueDate, charter.graceDays);
    const status = today < dueDate ? "upcoming" : today <= graceEnds ? "due" : "overdue";
    return { round, recipient: group.rotation[i], dueDate, graceEnds, status, lateFeeXlm: 0 };
  });
}

const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;

// Polite, paste-ready reminder for the group chat (WhatsApp etc.). Names
// the amount, memo, due date, grace end, and the no-fine rule — the exact
// ambiguities that turn late payment into conflict.
export function reminderText(group, roundSummary, now = new Date()) {
  const schedule = roundSchedule(group, now)[roundSummary.round - 1];
  const missing = (roundSummary.missing || []).map(short).join(", ") || "-";
  const lines = [
    `Pengingat arisan ${group.name} putaran ${roundSummary.round} 🙏`,
    `Setoran ${group.contributionXlm} XLM ke escrow dengan memo "arisan:r${roundSummary.round}:contrib".`,
  ];
  if (schedule?.dueDate) {
    lines.push(`Jatuh tempo ${schedule.dueDate}, masa tenggang sampai ${schedule.graceEnds}, tanpa denda.`);
  }
  lines.push(`Penerima pot putaran ini: ${short(roundSummary.recipient)}.`);
  lines.push(`Belum setor: ${missing}. Terima kasih sudah menjaga amanah bersama.`);
  return lines.join("\n");
}
