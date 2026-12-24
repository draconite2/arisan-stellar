// Arisan Stellar — transparent rotating savings (arisan) on Stellar testnet.
// Classic Stellar primitives: a multisig escrow account holds the pot,
// contributions are payments with structured memos, payout follows the
// published rotation order. Every step is a public, verifiable transaction.
import * as StellarSdk from "@stellar/stellar-sdk";
import { summarizeRounds, assertCanPayout, assertCanContribute, recipientFor, potFor } from "./rounds.js";

export { summarizeRounds, assertCanPayout, assertCanContribute, parseArisanMemo, cycleProgress } from "./rounds.js";
export { encodeInvite, decodeInvite, inviteLink, validateGroupParams } from "./invite.js";
export {
  DEFAULT_CHARTER, validateCharter, charterDigest, proposeEmergencySwap,
  applyEmergencySwap, roundSchedule, reminderText,
} from "./musyawarah.js";
export { contributionPaymentUri } from "./payment-request.js";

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

// Create a group: escrow account funded by organizer, then locked behind
// multisig (organizer + members as signers, threshold = majority) so no
// single person can drain the pot.
export async function createGroup({ organizer, members, contributionXlm, name, onEscrow }) {
  const escrow = StellarSdk.Keypair.random();
  if (onEscrow) onEscrow(escrow);
  const createTx = await buildTx(organizer, [
    StellarSdk.Operation.createAccount({
      destination: escrow.publicKey(),
      startingBalance: "5",
    }),
  ], `arisan:create:${name}`);
  const created = await submit(createTx);

  const signers = [organizer, ...members];
  const threshold = Math.floor(signers.length / 2) + 1;
  const lockOps = signers.map((kp) =>
    StellarSdk.Operation.setOptions({
      signer: { ed25519PublicKey: kp.publicKey(), weight: 1 },
    })
  );
  lockOps.push(StellarSdk.Operation.setOptions({
    masterWeight: 0,
    lowThreshold: threshold,
    medThreshold: threshold,
    highThreshold: threshold,
  }));
  const lockTx = await buildTx(escrow, lockOps, `arisan:lock:${name}`);
  const locked = await submit(lockTx);

  return {
    name,
    escrow: escrow.publicKey(),
    organizer: organizer.publicKey(),
    members: members.map((m) => m.publicKey()),
    contributionXlm,
    threshold,
    rotation: members.map((m) => m.publicKey()),
    txs: { create: created.hash, lock: locked.hash },
  };
}

// Member contributes this round's share to the escrow pot.
// Guarded against duplicate contributions (checked against Horizon memos).
export async function contribute({ member, group, round, checkDuplicate = true }) {
  if (checkDuplicate) {
    assertCanContribute(await roundState(group), group, round, member.publicKey());
  }
  const tx = await buildTx(member, [
    StellarSdk.Operation.payment({
      destination: group.escrow,
      asset: StellarSdk.Asset.native(),
      amount: String(group.contributionXlm),
    }),
  ], `arisan:r${round}:contrib`);
  return submit(tx);
}

// Pay the full pot to this round's winner. Needs majority co-signatures
// because the escrow master key weight is 0.
// Guarded: refuses to pay before every member has contributed for the round
// (per Horizon memos) and refuses to pay any round twice. `guardWaitMs`
// tolerates Horizon indexing lag right after the last contribution lands;
// after it expires the guard error is thrown and no tx is submitted.
export async function payout({ signers, group, round, guardWaitMs = 60000 }) {
  const winner = recipientFor(group, round); // throws outside 1..members.length
  const deadline = Date.now() + guardWaitMs;
  for (;;) {
    try {
      assertCanPayout(await roundState(group), group, round);
      break;
    } catch (err) {
      const lagging = /not fully funded/.test(err.message);
      if (!lagging || Date.now() >= deadline) throw err;
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
  const pot = potFor(group);
  const account = await server.loadAccount(group.escrow);
  const tx = new StellarSdk.TransactionBuilder(account, {
    fee: "100000",
    networkPassphrase: NETWORK,
  })
    .addOperation(StellarSdk.Operation.payment({
      destination: winner,
      asset: StellarSdk.Asset.native(),
      amount: String(pot),
    }))
    .addMemo(StellarSdk.Memo.text(`arisan:r${round}:payout`))
    .setTimeout(900)
    .build();
  for (const kp of signers.slice(0, group.threshold)) tx.sign(kp);
  const res = await submit(tx);
  return { ...res, winner, pot };
}

// Transparent ledger: read the escrow account's payment history from Horizon,
// joined with each transaction's memo (payments alone don't carry memos).
export async function ledger(escrowPublicKey) {
  const get = async (path) => {
    const res = await fetch(`${HORIZON}${path}`, { signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(`horizon GET ${path} -> ${res.status}`);
    return res.json();
  };
  const [payments, txs] = await Promise.all([
    get(`/accounts/${escrowPublicKey}/payments?order=asc&limit=200`),
    get(`/accounts/${escrowPublicKey}/transactions?order=asc&limit=200`),
  ]);
  const memoByTx = new Map(
    (txs._embedded?.records || []).map((t) => [t.hash, t.memo_type === "text" ? t.memo : null])
  );
  return (payments._embedded?.records || [])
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
// missing, whether the round is ready to pay or already paid.
export async function roundState(group) {
  return summarizeRounds(await ledger(group.escrow), group);
}

export async function balance(publicKey) {
  const account = await server.loadAccount(publicKey);
  const native = account.balances.find((b) => b.asset_type === "native");
  return native ? native.balance : "0";
}
