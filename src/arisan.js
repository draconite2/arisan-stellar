// Arisan Stellar — transparent rotating savings (arisan) on Stellar testnet.
// Classic Stellar primitives: a multisig escrow account holds the pot,
// contributions are payments with structured memos, payout follows the
// published rotation order. Every step is a public, verifiable transaction.
//
// Key-handling rules (P0):
//   * createGroup takes member PUBLIC KEYS only — member secrets never
//     enter this process. Only the organizer signs (funding the escrow),
//     and the escrow's own key is generated, used once to lock itself
//     behind multisig (master weight 0), and never returned or stored.
//   * Payout/refund are built as UNSIGNED XDR first, so each co-signer
//     can review and sign in their own wallet. Signature sets are
//     verified (unique, known signers, >= majority threshold, valid
//     ed25519) before anything is submitted.
import * as StellarSdk from "@stellar/stellar-sdk";
import {
  summarizeRounds, assertCanPayout, assertCanContribute, recipientFor,
  planRefund, remainingStroopsFor,
} from "./rounds.js";
import { validateGroupParams, majorityThreshold } from "./invite.js";
import { validateCharter } from "./musyawarah.js";
import { xlmToStroops, stroopsToXlm, potStroops } from "./money.js";

export {
  summarizeRounds, assertCanPayout, assertCanContribute, parseArisanMemo,
  cycleProgress, planRefund, assertCanRefund, remainingStroopsFor,
} from "./rounds.js";
export { encodeInvite, decodeInvite, inviteLink, validateGroupParams, majorityThreshold } from "./invite.js";
export {
  DEFAULT_CHARTER, validateCharter, charterDigest, proposeEmergencySwap,
  applyEmergencySwap, roundSchedule, reminderText,
  swapConsentMessage, signSwapConsent, verifySwapConsents,
} from "./musyawarah.js";
export { assessDefaults, planDefaultRecovery, assertNoWinnerDefault } from "./default.js";
export { contributionPaymentUri } from "./payment-request.js";
export { xlmToStroops, stroopsToXlm } from "./money.js";

export const HORIZON = "https://horizon-testnet.stellar.org";
export const NETWORK = StellarSdk.Networks.TESTNET;
export const server = new StellarSdk.Horizon.Server(HORIZON);

export async function fundWithFriendbot(publicKey) {
  const res = await fetch(`https://friendbot.stellar.org?addr=${publicKey}`);
  if (!res.ok) throw new Error(`friendbot ${res.status} for ${publicKey}`);
  return res.json();
}

async function submit(tx) {
  const hash = Buffer.from(tx.hash()).toString("hex");
  // Native fetch: the SDK's bundled HTTP client hangs on POST via this proxy,
  // and even fetch POST responses hang here — so fire the POST with a short
  // abort, then confirm by polling the tx hash over GET.
  fetch(`${HORIZON}/transactions`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ tx: tx.toXDR() }),
    signal: AbortSignal.timeout(20000),
  }).then(async (res) => {
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      console.error(`horizon ${res.status}:`, JSON.stringify(body.extras || body));
    }
  }).catch(() => {});
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 5000));
    const res = await fetch(`${HORIZON}/transactions/${hash}`,
      { signal: AbortSignal.timeout(15000) }).catch(() => null);
    if (res && res.ok) {
      const found = await res.json();
      if (found.successful) return { hash, ledger: found.ledger };
      throw new Error(`tx ${hash} failed on-chain`);
    }
  }
  throw new Error(`tx ${hash} not seen on-chain after polling`);
}

function isKeypair(v) {
  return v && typeof v.publicKey === "function" && typeof v.sign === "function";
}

async function buildTx(sourceKp, ops, memoText) {
  const account = await server.loadAccount(sourceKp.publicKey());
  let builder = new StellarSdk.TransactionBuilder(account, {
    fee: "100000",
    networkPassphrase: NETWORK,
  });
  for (const op of ops) builder = builder.addOperation(op);
  if (memoText) builder = builder.addMemo(StellarSdk.Memo.text(memoText.slice(0, 28)));
  const tx = builder.setTimeout(900).build();
  tx.sign(sourceKp);
  return tx;
}

// Create a group from member PUBLIC KEYS. The organizer keypair only funds
// the escrow; members never share secrets. The escrow key is generated
// here, locks itself behind majority multisig (organizer + members,
// master weight 0), and is then discarded — it is never returned, and
// `onEscrow` (if given) receives only the escrow public key.
export async function createGroup({
  organizerSigner, memberPublicKeys, contributionXlm, name,
  charter, threshold, onEscrow,
}) {
  if (!isKeypair(organizerSigner)) {
    throw new Error("createGroup needs organizerSigner (the organizer's own keypair, to fund the escrow)");
  }
  if (!Array.isArray(memberPublicKeys) || memberPublicKeys.some((m) => typeof m !== "string")) {
    throw new Error(
      "createGroup takes memberPublicKeys: an array of member public-key strings. " +
      "Member keypairs/secrets must never be passed in.");
  }
  const organizer = organizerSigner.publicKey();
  const members = [...memberPublicKeys];
  const thr = threshold ?? majorityThreshold(members.length);
  // Validate everything (keys, duplicates, organizer/member overlap,
  // stroop-representable contribution, majority threshold, charter)
  // before any transaction is built, using a placeholder escrow key.
  const placeholderEscrow = StellarSdk.Keypair.random().publicKey();
  validateGroupParams({
    v: 2, name, escrow: placeholderEscrow, organizer, members,
    rotation: members, contributionXlm, threshold: thr,
    charter: validateCharter(charter),
  });

  const escrow = StellarSdk.Keypair.random();
  if (onEscrow) onEscrow(escrow.publicKey());
  const createTx = await buildTx(organizerSigner, [
    StellarSdk.Operation.createAccount({
      destination: escrow.publicKey(),
      startingBalance: "5",
    }),
  ], `arisan:create:${name}`);
  const created = await submit(createTx);

  const signerKeys = [organizer, ...members];
  const lockOps = signerKeys.map((pk) =>
    StellarSdk.Operation.setOptions({
      signer: { ed25519PublicKey: pk, weight: 1 },
    })
  );
  lockOps.push(StellarSdk.Operation.setOptions({
    masterWeight: 0,
    lowThreshold: thr,
    medThreshold: thr,
    highThreshold: thr,
  }));
  const lockTx = await buildTx(escrow, lockOps, `arisan:lock:${name}`);
  const locked = await submit(lockTx);
  // escrow secret goes out of scope here; master weight is 0 on-chain, so
  // it could not move funds even if it had been kept.

  return {
    name,
    escrow: escrow.publicKey(),
    organizer,
    members,
    contributionXlm,
    threshold: thr,
    rotation: [...members],
    charter: validateCharter(charter),
    txs: { create: created.hash, lock: locked.hash },
  };
}

// Member contributes to the escrow pot. Without `amountXlm`, pays exactly
// the remaining top-up for the round (full share, or the shortfall after a
// partial payment). An explicit amount must be positive, stroop-exact,
// and no more than the remaining share.
export async function contribute({ member, group, round, amountXlm, checkDuplicate = true }) {
  if (!isKeypair(member)) throw new Error("contribute needs the member's own keypair signer");
  const memberKey = member.publicKey();
  let amountStroops;
  if (checkDuplicate || amountXlm == null) {
    const rounds = await roundState(group);
    assertCanContribute(rounds, group, round, memberKey);
    const remaining = remainingStroopsFor(rounds, group, round, memberKey);
    amountStroops = amountXlm == null ? remaining : xlmToStroops(amountXlm);
    if (amountStroops <= 0n) throw new Error("contribution amount must be positive");
    if (amountStroops > remaining) {
      throw new Error(
        `contribution ${stroopsToXlm(amountStroops)} XLM exceeds remaining share ` +
        `${stroopsToXlm(remaining)} XLM for round ${round}; refusing overpayment`);
    }
  } else {
    amountStroops = xlmToStroops(amountXlm);
    if (amountStroops <= 0n) throw new Error("contribution amount must be positive");
  }
  const tx = await buildTx(member, [
    StellarSdk.Operation.payment({
      destination: group.escrow,
      asset: StellarSdk.Asset.native(),
      amount: stroopsToXlm(amountStroops),
    }),
  ], `arisan:r${round}:contrib`);
  const res = await submit(tx);
  return { ...res, amountXlm: stroopsToXlm(amountStroops) };
}

// --- Unsigned payout / refund XDR + signature verification ----------------

function escrowTxBuilder(escrowAccount, memoText) {
  return new StellarSdk.TransactionBuilder(escrowAccount, {
    fee: "100000",
    networkPassphrase: NETWORK,
  }).addMemo(StellarSdk.Memo.text(memoText.slice(0, 28))).setTimeout(900);
}

// Build the payout transaction WITHOUT signing it. `escrowAccount` is a
// loaded Horizon account (or any { accountId(), sequenceNumber() }-shaped
// object, which keeps this unit-testable offline). Co-signers review the
// XDR and sign in their own wallets; see verifyEscrowSignatures.
export function buildUnsignedPayoutTx({ group, round, escrowAccount }) {
  const winner = recipientFor(group, round);
  const tx = escrowTxBuilder(escrowAccount, `arisan:r${round}:payout`)
    .addOperation(StellarSdk.Operation.payment({
      destination: winner,
      asset: StellarSdk.Asset.native(),
      amount: stroopsToXlm(potStroops(group)),
    }))
    .build();
  return { xdr: tx.toXDR(), winner, potXlm: stroopsToXlm(potStroops(group)), signatures: 0 };
}

// Build an unsigned majority-refund transaction for a stuck round: one
// payment op per contributor, exactly their un-refunded contribution.
export function buildUnsignedRefundTx({ group, round, rounds, escrowAccount }) {
  const plan = planRefund(rounds, group, round);
  let builder = escrowTxBuilder(escrowAccount, `arisan:r${round}:refund`);
  for (const p of plan) {
    builder = builder.addOperation(StellarSdk.Operation.payment({
      destination: p.to,
      asset: StellarSdk.Asset.native(),
      amount: p.amountXlm,
    }));
  }
  const tx = builder.build();
  return { xdr: tx.toXDR(), plan, signatures: 0 };
}

// Verify the signature set on an escrow transaction XDR: every signature
// must be a valid ed25519 signature over the tx hash by a UNIQUE known
// signer (organizer or member), and the count must reach the group's
// majority threshold. Returns { ok, signerKeys, threshold, reason? }.
export function verifyEscrowSignatures(xdr, group) {
  let tx;
  try {
    tx = StellarSdk.TransactionBuilder.fromXDR(xdr, NETWORK);
  } catch {
    return { ok: false, signerKeys: [], threshold: group.threshold, reason: "unparseable XDR" };
  }
  const known = new Map([group.organizer, ...group.members].map((pk) => [
    Buffer.from(StellarSdk.Keypair.fromPublicKey(pk).signatureHint()).toString("hex"), pk,
  ]));
  const hash = tx.hash();
  const signerKeys = [];
  const seen = new Set();
  for (const decorated of tx.signatures) {
    const hint = Buffer.from(decorated.hint?.value ?? decorated.hint()).toString("hex");
    const pk = known.get(hint);
    if (!pk) return { ok: false, signerKeys, threshold: group.threshold, reason: "signature from unknown signer" };
    if (seen.has(pk)) return { ok: false, signerKeys, threshold: group.threshold, reason: `duplicate signature from ${pk}` };
    let valid = false;
    try {
      valid = StellarSdk.Keypair.fromPublicKey(pk).verify(hash, decorated.signature?.value ?? decorated.signature());
    } catch { valid = false; }
    if (!valid) return { ok: false, signerKeys, threshold: group.threshold, reason: `invalid signature from ${pk}` };
    seen.add(pk);
    signerKeys.push(pk);
  }
  if (signerKeys.length < group.threshold) {
    return {
      ok: false, signerKeys, threshold: group.threshold,
      reason: `only ${signerKeys.length} unique signer(s), need majority threshold ${group.threshold}`,
    };
  }
  return { ok: true, signerKeys, threshold: group.threshold };
}

// Add one co-signer's signature to an XDR (their own device/wallet step).
export function signEscrowXdr(xdr, signerKeypair) {
  const tx = StellarSdk.TransactionBuilder.fromXDR(xdr, NETWORK);
  tx.sign(signerKeypair);
  return tx.toXDR();
}

async function guardedRounds(group, round, guard, guardWaitMs) {
  const deadline = Date.now() + guardWaitMs;
  for (;;) {
    try {
      const rounds = await roundState(group);
      guard(rounds);
      return rounds;
    } catch (err) {
      const lagging = /not fully funded/.test(err.message);
      if (!lagging || Date.now() >= deadline) throw err;
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

function signWithVerifiedSet(unsigned, signers, group) {
  if (!Array.isArray(signers) || signers.some((s) => !isKeypair(s))) {
    throw new Error("signers must be keypairs of the co-signers themselves");
  }
  const keys = signers.map((s) => s.publicKey());
  if (new Set(keys).size !== keys.length) throw new Error("duplicate signer in signer set");
  const known = new Set([group.organizer, ...group.members]);
  for (const k of keys) {
    if (!known.has(k)) throw new Error(`signer ${k} is not the organizer or a member`);
  }
  if (keys.length < group.threshold) {
    throw new Error(
      `only ${keys.length} signer(s) supplied, need majority threshold ${group.threshold}; ` +
      `collect signatures on the unsigned XDR instead of submitting short`);
  }
  let xdr = unsigned.xdr;
  for (const kp of signers) xdr = signEscrowXdr(xdr, kp);
  const check = verifyEscrowSignatures(xdr, group);
  if (!check.ok) throw new Error(`signature verification failed: ${check.reason}`);
  return StellarSdk.TransactionBuilder.fromXDR(xdr, NETWORK);
}

// Pay the full pot to this round's winner. Guarded against early/double
// payout and payout-after-refund. Prefer buildUnsignedPayoutTx +
// signEscrowXdr per co-signer; this convenience path takes the co-signer
// keypairs directly (demo/local use) and verifies the set before submit.
export async function payout({ signers, group, round, guardWaitMs = 60000 }) {
  const winner = recipientFor(group, round);
  await guardedRounds(group, round,
    (rounds) => assertCanPayout(rounds, group, round), guardWaitMs);
  const account = await server.loadAccount(group.escrow);
  const unsigned = buildUnsignedPayoutTx({ group, round, escrowAccount: account });
  const tx = signWithVerifiedSet(unsigned, signers, group);
  const res = await submit(tx);
  return { ...res, winner, pot: Number(unsigned.potXlm) };
}

// Majority refund for a stuck cycle: return every contributor's
// un-refunded contribution for the round. Same signature rules as payout.
export async function refundRound({ signers, group, round }) {
  const rounds = await roundState(group);
  const plan = planRefund(rounds, group, round); // throws if paid/nothing owed
  const account = await server.loadAccount(group.escrow);
  const unsigned = buildUnsignedRefundTx({ group, round, rounds, escrowAccount: account });
  const tx = signWithVerifiedSet(unsigned, signers, group);
  const res = await submit(tx);
  return { ...res, plan };
}

// --- Ledger with full pagination -------------------------------------------
// Horizon pages at 200 records; a long-lived group easily exceeds that.
// Follow _links.next until exhausted (capped), for both payments and
// transactions, so round state never silently truncates.
export async function fetchAllPages(firstUrl, fetchFn = fetch, maxPages = 100) {
  const records = [];
  let url = firstUrl;
  for (let page = 0; page < maxPages && url; page++) {
    const res = await fetchFn(url, { signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(`horizon GET ${url} -> ${res.status}`);
    const body = await res.json();
    const pageRecords = body._embedded?.records || [];
    records.push(...pageRecords);
    const next = body._links?.next?.href;
    // Horizon always returns a next link; an empty page means we are done.
    url = pageRecords.length > 0 && next && next !== url ? next : null;
  }
  return records;
}

export async function ledger(escrowPublicKey, { fetchFn = fetch } = {}) {
  const [payments, txs] = await Promise.all([
    fetchAllPages(`${HORIZON}/accounts/${escrowPublicKey}/payments?order=asc&limit=200`, fetchFn),
    fetchAllPages(`${HORIZON}/accounts/${escrowPublicKey}/transactions?order=asc&limit=200`, fetchFn),
  ]);
  const memoByTx = new Map(
    txs.map((t) => [t.hash, t.memo_type === "text" ? t.memo : null])
  );
  return payments
    .filter((r) => r.type === "payment" || r.type === "create_account")
    .map((r) => ({
      tx: r.transaction_hash,
      from: r.from || r.funder,
      to: r.to || r.account,
      amount: r.amount || r.starting_balance,
      memo: memoByTx.get(r.transaction_hash) ?? null,
      at: r.created_at,
    }));
}

// Per-round state derived purely from Horizon: who has contributed, who is
// missing, whether the round is ready to pay, paid, or refunded.
export async function roundState(group) {
  return summarizeRounds(await ledger(group.escrow), group);
}

export async function balance(publicKey) {
  const account = await server.loadAccount(publicKey);
  const native = account.balances.find((b) => b.asset_type === "native");
  return native ? native.balance : "0";
}
