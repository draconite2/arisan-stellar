import { test } from "node:test";
import assert from "node:assert/strict";
import * as StellarSdk from "@stellar/stellar-sdk";
import {
  parseArisanMemo, summarizeRounds, assertCanPayout, assertCanContribute, cycleProgress,
} from "../src/rounds.js";
import { encodeInvite, decodeInvite, inviteLink } from "../src/invite.js";

const kp = () => StellarSdk.Keypair.random().publicKey();
const group = {
  name: "ArisanRT05",
  escrow: kp(), organizer: kp(),
  members: [kp(), kp(), kp()],
  contributionXlm: 10, threshold: 3,
};
group.rotation = [...group.members];
const [sari, budi, rina] = group.members;

const contrib = (from, round, amount = "10.0000000") => ({
  from, to: group.escrow, amount, memo: `arisan:r${round}:contrib`, tx: `c${round}${from.slice(1, 5)}`, at: "t",
});
const pay = (round, to = group.rotation[round - 1]) => ({
  from: group.escrow, to, amount: "30.0000000", memo: `arisan:r${round}:payout`, tx: `p${round}`, at: "t",
});

test("memo parsing", () => {
  assert.deepEqual(parseArisanMemo("arisan:r2:contrib"), { round: 2, kind: "contrib" });
  assert.deepEqual(parseArisanMemo("arisan:r3:payout"), { round: 3, kind: "payout" });
  assert.equal(parseArisanMemo("arisan:create:X"), null);
  assert.equal(parseArisanMemo(null), null);
  assert.equal(parseArisanMemo("hello"), null);
});

test("payout blocked until all contributions in", () => {
  const rounds = summarizeRounds([contrib(sari, 1), contrib(budi, 1)], group);
  assert.equal(rounds[0].status, "collecting");
  assert.deepEqual(rounds[0].missing, [rina]);
  assert.throws(() => assertCanPayout(rounds, group, 1), /not fully funded/);
});

test("non-member / wrong-destination payments do not count as contributions", () => {
  const outsider = kp();
  const rounds = summarizeRounds([
    contrib(sari, 1), contrib(budi, 1),
    contrib(outsider, 1),
    { ...contrib(rina, 1), to: sari },
  ], group);
  assert.deepEqual(rounds[0].missing, [rina]);
});

test("full cycle: each member receives pot once, in rotation order", () => {
  const entries = [];
  for (let r = 1; r <= 3; r++) {
    entries.push(contrib(sari, r), contrib(budi, r), contrib(rina, r));
    const before = summarizeRounds(entries, group);
    assert.equal(before[r - 1].status, "ready");
    assertCanPayout(before, group, r); // must not throw
    entries.push(pay(r));
  }
  const rounds = summarizeRounds(entries, group);
  assert.deepEqual(rounds.map((r) => r.status), ["paid", "paid", "paid"]);
  assert.deepEqual(rounds.map((r) => r.payout.to), [sari, budi, rina]);
  assert.deepEqual(rounds.map((r) => r.payout.amount), [30, 30, 30]);
  const progress = cycleProgress(rounds);
  assert.equal(progress.complete, true);
  assert.deepEqual(progress.recipientsPaidInOrder, [sari, budi, rina]);
});

test("double payout and out-of-cycle rounds are refused", () => {
  const entries = [contrib(sari, 1), contrib(budi, 1), contrib(rina, 1), pay(1)];
  const rounds = summarizeRounds(entries, group);
  assert.throws(() => assertCanPayout(rounds, group, 1), /already paid out.*double payout/);
  assert.throws(() => assertCanPayout(rounds, group, 4), /outside the cycle/);
  assert.throws(() => assertCanPayout(rounds, group, 0), /outside the cycle/);
});

test("duplicate contribution refused; partial top-up allowed", () => {
  const full = summarizeRounds([contrib(sari, 1)], group);
  assert.throws(() => assertCanContribute(full, group, 1, sari), /duplicate contribution/);
  const partial = summarizeRounds([contrib(sari, 1, "4.0000000")], group);
  assertCanContribute(partial, group, 1, sari); // must not throw
  assert.deepEqual(partial[0].missing, [sari, budi, rina]);
  assert.throws(() => assertCanContribute(partial, group, 1, kp()), /not a member/);
});

test("invite roundtrip: code, URL, and hash forms", () => {
  const code = encodeInvite(group);
  const withCharter = { ...group, charter: {
    startDate: null, intervalDays: 30, graceDays: 3,
    latePolicy: "reminder-only", swapPolicy: "musyawarah-majority",
    defaultRemedy: "pause-and-mediate",
  } };
  assert.ok(code.startsWith("arisan1."));
  assert.deepEqual(decodeInvite(code), withCharter);
  assert.deepEqual(decodeInvite(inviteLink("https://example.org/web/index.html", group)), withCharter);
  assert.deepEqual(decodeInvite(`#invite=${code}`), withCharter);
});

test("invite validation rejects tampered/invalid payloads", () => {
  const bad = (mutate) => {
    const payload = { v: 1, ...group };
    mutate(payload);
    return "arisan1." + Buffer.from(JSON.stringify(payload)).toString("base64url");
  };
  assert.throws(() => decodeInvite("nonsense"), /must start with/);
  assert.throws(() => decodeInvite("arisan1.%%%"), /not valid base64url JSON|unsupported|not an object/);
  assert.throws(() => decodeInvite(bad((p) => { p.v = 3; })), /unsupported invite version/);
  assert.throws(() => decodeInvite(bad((p) => { p.escrow = "G" + "A".repeat(55); })), /not a valid Stellar public key/);
  assert.throws(() => decodeInvite(bad((p) => { p.members = [sari, sari, rina]; })), /duplicates/);
  assert.throws(() => decodeInvite(bad((p) => { p.rotation = [sari, budi, budi]; })), /rotation must list every member exactly once/);
  assert.throws(() => decodeInvite(bad((p) => { p.contributionXlm = -5; })), /positive number/);
  assert.throws(() => decodeInvite(bad((p) => { p.threshold = 99; })), /threshold/);
  assert.throws(() => decodeInvite(bad((p) => { p.escrow = sari; })), /escrow must differ/);
});
