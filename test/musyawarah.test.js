import { test } from "node:test";
import assert from "node:assert/strict";
import * as StellarSdk from "@stellar/stellar-sdk";
import { encodeInvite, decodeInvite } from "../src/invite.js";
import {
  DEFAULT_CHARTER, validateCharter, charterDigest, proposeEmergencySwap,
  applyEmergencySwap, roundSchedule, reminderText,
} from "../src/musyawarah.js";
import { contributionPaymentUri } from "../src/payment-request.js";

const kp = () => StellarSdk.Keypair.random().publicKey();
const members = [kp(), kp(), kp(), kp()];
const group = {
  name: "ArisanRT05", escrow: kp(), organizer: kp(), members,
  rotation: [...members], contributionXlm: 10, threshold: 3,
  charter: {
    startDate: "2027-01-05", intervalDays: 30, graceDays: 3,
    latePolicy: "reminder-only", swapPolicy: "musyawarah-majority",
    defaultRemedy: "pause-and-mediate",
  },
};
const [sari, budi, rina, dodi] = members;
const collectingRound1 = [{ round: 1, recipient: sari, status: "collecting", missing: [rina, dodi] }];

test("charter is explicit, validated, and digest-stable", () => {
  assert.deepEqual(validateCharter(group.charter), group.charter);
  assert.equal(charterDigest(group), charterDigest({ ...group, charter: { ...group.charter } }));
  assert.match(charterDigest(group), /^[0-9a-f]{64}$/);
  assert.throws(() => validateCharter({ ...group.charter, graceDays: -1 }), /graceDays/);
  assert.throws(() => validateCharter({ ...group.charter, latePolicy: "interest" }), /latePolicy/);
  assert.deepEqual(DEFAULT_CHARTER.latePolicy, "reminder-only");
});

test("invite v2 carries charter; v1 invites still decode with defaults", () => {
  const decoded = decodeInvite(encodeInvite(group));
  assert.deepEqual(decoded.charter, group.charter);
  const v1 = "arisan1." + Buffer.from(JSON.stringify({
    v: 1, name: group.name, escrow: group.escrow, organizer: group.organizer,
    members, rotation: members, contributionXlm: 10, threshold: 3,
  })).toString("base64url");
  assert.equal(decodeInvite(v1).charter.swapPolicy, "musyawarah-majority");
});

test("emergency swap needs requester, current recipient, and majority consent", () => {
  const proposal = proposeEmergencySwap(collectingRound1, group, {
    round: 1, requester: rina, reasonCategory: "medical",
    consents: [rina, sari],
  });
  assert.equal(proposal.approved, false);
  assert.equal(proposal.requiredConsents, 3);
  assert.deepEqual(proposal.missingConsents, [budi, dodi]);
  assert.throws(() => applyEmergencySwap(group, proposal), /majority consent/);

  const approved = proposeEmergencySwap(collectingRound1, group, {
    round: 1, requester: rina, reasonCategory: "medical",
    consents: [rina, sari, budi],
  });
  const swapped = applyEmergencySwap(group, approved);
  assert.deepEqual(swapped.group.rotation, [rina, budi, sari, dodi]);
  assert.equal(new Set(swapped.group.rotation).size, 4);
  assert.equal(swapped.audit.type, "emergency-turn-swap");
  assert.equal(swapped.audit.debtCreated, false);
  assert.equal(swapped.audit.feeXlm, 0);
});

test("swap refuses paid rounds, non-members, and already-current recipient", () => {
  assert.throws(() => proposeEmergencySwap(
    [{ round: 1, recipient: sari, status: "paid", missing: [] }], group,
    { round: 1, requester: rina, reasonCategory: "school", consents: members },
  ), /already paid/);
  assert.throws(() => proposeEmergencySwap(collectingRound1, group,
    { round: 1, requester: kp(), reasonCategory: "school", consents: members }), /not a member/);
  assert.throws(() => proposeEmergencySwap(collectingRound1, group,
    { round: 1, requester: sari, reasonCategory: "school", consents: members }), /already receives/);
});

test("schedule exposes due, grace, and overdue states without late fees", () => {
  const schedule = roundSchedule(group, "2027-02-09T00:00:00Z");
  assert.equal(schedule[0].dueDate, "2027-01-05");
  assert.equal(schedule[0].graceEnds, "2027-01-08");
  assert.equal(schedule[1].dueDate, "2027-02-04");
  assert.equal(schedule[1].status, "overdue");
  assert.equal(schedule[1].lateFeeXlm, 0);
});

test("SEP-7 contribution URI prefills escrow, amount, and exact memo", () => {
  const uri = contributionPaymentUri(group, 2);
  const url = new URL(uri.replace("web+stellar:", "https://stellar.invalid/"));
  assert.equal(url.searchParams.get("destination"), group.escrow);
  assert.equal(url.searchParams.get("amount"), "10");
  assert.equal(url.searchParams.get("memo"), "arisan:r2:contrib");
  assert.equal(url.searchParams.get("memo_type"), "MEMO_TEXT");
  assert.match(url.searchParams.get("msg"), /ArisanRT05 putaran 2/);
});

test("reminder text is polite, specific, and ready to paste into group chat", () => {
  const text = reminderText(group, {
    round: 2, recipient: budi, missing: [rina], status: "collecting",
  }, "2027-02-03T00:00:00Z");
  assert.match(text, /Pengingat arisan ArisanRT05 putaran 2/);
  assert.match(text, /Jatuh tempo 2027-02-04/);
  assert.match(text, /masa tenggang sampai 2027-02-07/);
  assert.match(text, /tanpa denda/);
  assert.match(text, /arisan:r2:contrib/);
});
