import { test } from "node:test";
import assert from "node:assert/strict";
import * as StellarSdk from "@stellar/stellar-sdk";
import {
  buildUnsignedPayoutTx, buildUnsignedRefundTx, signEscrowXdr,
  verifyEscrowSignatures, createGroup, fetchAllPages,
} from "../src/arisan.js";
import {
  summarizeRounds, assertCanPayout, assertCanContribute, planRefund,
  remainingStroopsFor, parseArisanMemo,
} from "../src/rounds.js";
import { decodeInvite, encodeInvite, majorityThreshold } from "../src/invite.js";
import {
  proposeEmergencySwap, applyEmergencySwap, signSwapConsent, verifySwapConsents,
} from "../src/musyawarah.js";
import { xlmToStroops, stroopsToXlm } from "../src/money.js";

const organizer = StellarSdk.Keypair.random();
const memberKps = [StellarSdk.Keypair.random(), StellarSdk.Keypair.random(), StellarSdk.Keypair.random()];
const members = memberKps.map((k) => k.publicKey());
const group = {
  name: "ArisanRT05", escrow: StellarSdk.Keypair.random().publicKey(),
  organizer: organizer.publicKey(), members, rotation: [...members],
  contributionXlm: 10, threshold: majorityThreshold(3),
  charter: { startDate: "2027-01-05", intervalDays: 30, graceDays: 3,
    latePolicy: "reminder-only", swapPolicy: "musyawarah-majority",
    defaultRemedy: "pause-and-mediate" },
};
const escrowAccount = () => new StellarSdk.Account(group.escrow, "12345");
const [sari, budi, rina] = members;
const contrib = (from, round, amount = "10.0000000") => ({
  from, to: group.escrow, amount, memo: `arisan:r${round}:contrib`, tx: `c${round}${from.slice(1, 5)}`, at: "t",
});

test("stroops: exact integer parsing, rejects sub-stroop and float traps", () => {
  assert.equal(xlmToStroops("10.0000000"), 100000000n);
  assert.equal(xlmToStroops(0.1) + xlmToStroops(0.2), xlmToStroops(0.3));
  assert.equal(stroopsToXlm(1n), "0.0000001");
  assert.equal(stroopsToXlm(300000000n), "30");
  assert.throws(() => xlmToStroops("0.00000001"), /invalid XLM amount/);
  assert.throws(() => xlmToStroops(0.00000001), /more than 7 decimal/);
  assert.throws(() => xlmToStroops("-5"), /invalid/);
  assert.throws(() => xlmToStroops("1e3"), /invalid/);
});

test("threshold must be a majority; organizer cannot double-count as member", () => {
  assert.equal(majorityThreshold(3), 3); // 4 signers -> 3
  assert.equal(majorityThreshold(4), 3); // 5 signers -> 3
  const bad = (mutate) => {
    const payload = { v: 2, ...group };
    mutate(payload);
    return "arisan1." + Buffer.from(JSON.stringify(payload)).toString("base64url");
  };
  assert.throws(() => decodeInvite(bad((p) => { p.threshold = 2; })), /majority/);
  assert.throws(() => decodeInvite(bad((p) => { p.threshold = 1; })), /majority/);
  assert.throws(() => decodeInvite(bad((p) => { p.members = [group.organizer, budi, rina]; p.rotation = p.members; })),
    /organizer must not also be a member/);
  assert.throws(() => decodeInvite(bad((p) => { p.contributionXlm = 0.00000001; })), /stroops|positive/);
  assert.equal(decodeInvite(encodeInvite(group)).threshold, 3);
});

test("createGroup rejects member keypairs (public keys only)", async () => {
  await assert.rejects(
    createGroup({ organizerSigner: organizer, memberPublicKeys: memberKps, contributionXlm: 10, name: "X" }),
    /memberPublicKeys/);
  await assert.rejects(
    createGroup({ organizerSigner: organizer, memberPublicKeys: [sari, sari], contributionXlm: 10, name: "X" }),
    /duplicates/);
  await assert.rejects(
    createGroup({ organizerSigner: organizer, memberPublicKeys: members, contributionXlm: 10, name: "X", threshold: 1 }),
    /majority/);
});

test("unsigned payout XDR + unique-signer majority verification", () => {
  const unsigned = buildUnsignedPayoutTx({ group, round: 1, escrowAccount: escrowAccount() });
  assert.equal(unsigned.winner, sari);
  assert.equal(unsigned.potXlm, "30");
  let check = verifyEscrowSignatures(unsigned.xdr, group);
  assert.equal(check.ok, false);
  assert.match(check.reason, /need majority threshold 3/);

  // Two unique signers: still short.
  let xdr = signEscrowXdr(unsigned.xdr, organizer);
  xdr = signEscrowXdr(xdr, memberKps[0]);
  check = verifyEscrowSignatures(xdr, group);
  assert.equal(check.ok, false);
  assert.equal(check.signerKeys.length, 2);

  // Third unique signer reaches majority.
  xdr = signEscrowXdr(xdr, memberKps[1]);
  check = verifyEscrowSignatures(xdr, group);
  assert.equal(check.ok, true);
  assert.equal(new Set(check.signerKeys).size, 3);

  // Duplicate signature from same signer is rejected, not counted twice.
  const dup = signEscrowXdr(unsigned.xdr, organizer);
  const dup2 = (() => {
    const tx = StellarSdk.TransactionBuilder.fromXDR(dup, StellarSdk.Networks.TESTNET);
    tx.sign(organizer);
    return tx.toXDR();
  })();
  check = verifyEscrowSignatures(dup2, group);
  assert.equal(check.ok, false);
  assert.match(check.reason, /duplicate signature/);

  // Unknown signer rejected.
  const outsider = signEscrowXdr(unsigned.xdr, StellarSdk.Keypair.random());
  check = verifyEscrowSignatures(outsider, group);
  assert.equal(check.ok, false);
  assert.match(check.reason, /unknown signer/);
});

test("signed musyawarah consent: only real ed25519 signatures count", () => {
  const rounds = [{ round: 1, recipient: sari, status: "collecting", missing: [rina] }];
  const params = { round: 1, requester: rina, reasonCategory: "medical" };
  const signed = [
    signSwapConsent(memberKps[2], group, params), // rina (requester)
    signSwapConsent(memberKps[0], group, params), // sari (current recipient)
    signSwapConsent(memberKps[1], group, params), // budi -> majority of 3 members
  ];
  const proposal = proposeEmergencySwap(rounds, group, { ...params, signedConsents: signed });
  assert.equal(proposal.consentMode, "signed");
  assert.equal(proposal.approved, true);
  const swapped = applyEmergencySwap(group, proposal, { requireSigned: true });
  assert.deepEqual(swapped.group.rotation, [rina, budi, sari]);
  assert.equal(swapped.audit.consentMode, "signed");

  // Forged: budi's signature presented as sari's does not count, so the
  // current recipient's consent is missing and the swap is not approved.
  const forged = [signed[0], { signer: sari, signature: signed[2].signature }, signed[2]];
  assert.equal(verifySwapConsents(group, params, forged).size, 2);
  const forgedProposal = proposeEmergencySwap(rounds, group, { ...params, signedConsents: forged });
  assert.equal(forgedProposal.approved, false);

  // Signature for a different reason/round does not replay.
  const other = signSwapConsent(memberKps[1], group, { ...params, reasonCategory: "school" });
  assert.equal(verifySwapConsents(group, params, [other]).size, 0);

  // Unsigned simulation is labelled and refused when signed proof required.
  const sim = proposeEmergencySwap(rounds, group, { ...params, consents: members });
  assert.equal(sim.consentMode, "unsigned-simulation");
  assert.throws(() => applyEmergencySwap(group, sim, { requireSigned: true }), /signed consents/);
});

test("refund plan returns exact contributions; payout blocked after refund", () => {
  const entries = [contrib(sari, 1), contrib(budi, 1, "4.0000000")];
  const rounds = summarizeRounds(entries, group);
  const plan = planRefund(rounds, group, 1);
  assert.deepEqual(plan.map((p) => [p.to, p.amountXlm]), [[sari, "10"], [budi, "4"]]);

  const unsigned = buildUnsignedRefundTx({ group, round: 1, rounds, escrowAccount: escrowAccount() });
  let xdr = unsigned.xdr;
  for (const kp of [organizer, memberKps[0], memberKps[1]]) xdr = signEscrowXdr(xdr, kp);
  assert.equal(verifyEscrowSignatures(xdr, group).ok, true);

  const refunded = summarizeRounds([...entries,
    { from: group.escrow, to: sari, amount: "10.0000000", memo: "arisan:r1:refund", tx: "rf1", at: "t" },
    { from: group.escrow, to: budi, amount: "4.0000000", memo: "arisan:r1:refund", tx: "rf2", at: "t" },
  ], group);
  assert.equal(refunded[0].status, "refunded");
  assert.throws(() => assertCanPayout(refunded, group, 1), /refund/);
  assert.throws(() => assertCanContribute(refunded, group, 1, rina), /refunded|closed/);
  assert.throws(() => planRefund(refunded, group, 1), /nothing to refund/);
  assert.deepEqual(parseArisanMemo("arisan:r1:refund"), { round: 1, kind: "refund" });
});

test("contribute top-up: remaining stroops exact after partial payment", () => {
  const rounds = summarizeRounds([contrib(sari, 1, "3.3333333")], group);
  assert.equal(remainingStroopsFor(rounds, group, 1, sari), 66666667n);
  assertCanContribute(rounds, group, 1, sari);
  const topped = summarizeRounds(
    [contrib(sari, 1, "3.3333333"), contrib(sari, 1, "6.6666667")], group);
  assert.equal(remainingStroopsFor(topped, group, 1, sari), 0n);
  assert.deepEqual(topped[0].contributedBy, [sari]);
});

test("payout anomalies: wrong recipient / wrong amount / extra payout surfaced", () => {
  const entries = [contrib(sari, 1), contrib(budi, 1), contrib(rina, 1),
    { from: group.escrow, to: budi, amount: "25.0000000", memo: "arisan:r1:payout", tx: "bad1", at: "t" },
    { from: group.escrow, to: sari, amount: "30.0000000", memo: "arisan:r1:payout", tx: "bad2", at: "t" }];
  const rounds = summarizeRounds(entries, group);
  assert.equal(rounds[0].status, "paid"); // guard still blocks a second payout
  assert.equal(rounds[0].extraPayouts.length, 1);
  assert.ok(rounds[0].anomalies.some((a) => /not rotation recipient/.test(a)));
  assert.ok(rounds[0].anomalies.some((a) => /!= pot/.test(a)));
  assert.ok(rounds[0].anomalies.some((a) => /extra payout/.test(a)));
  assert.throws(() => assertCanPayout(rounds, group, 1), /already paid/);
});

test("ledger pagination follows next links until empty page", async () => {
  const pages = {
    "u1": { _embedded: { records: [{ id: 1 }, { id: 2 }] }, _links: { next: { href: "u2" } } },
    "u2": { _embedded: { records: [{ id: 3 }] }, _links: { next: { href: "u3" } } },
    "u3": { _embedded: { records: [] }, _links: { next: { href: "u3" } } },
  };
  const fetchFn = async (url) => ({ ok: true, json: async () => pages[url] });
  const records = await fetchAllPages("u1", fetchFn);
  assert.deepEqual(records.map((r) => r.id), [1, 2, 3]);
});
