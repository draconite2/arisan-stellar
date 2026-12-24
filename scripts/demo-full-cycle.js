// Full-cycle demo on Stellar TESTNET: 3 members, 10 XLM each per round,
// 3 rounds — every member receives the 30 XLM pot exactly once, in rotation
// order. Also exercises the payout guards live (early payout and double
// payout must be rejected before any tx is submitted).
// Reuses funded accounts from .keys.json when present (testnet only, gitignored).
import * as StellarSdk from "@stellar/stellar-sdk";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import {
  fundWithFriendbot, createGroup, contribute, payout, roundState, balance,
  encodeInvite, inviteLink, cycleProgress,
} from "../src/arisan.js";

const keysPath = new URL("../.keys.json", import.meta.url);
const names = ["organizer", "sari", "budi", "rina"];
const memberNames = ["sari", "budi", "rina"];
let saved = existsSync(keysPath) ? JSON.parse(readFileSync(keysPath)) : {};
const people = {};
for (const n of names) {
  people[n] = saved[n] ? StellarSdk.Keypair.fromSecret(saved[n]) : StellarSdk.Keypair.random();
  saved[n] = people[n].secret();
}
const saveKeys = () => writeFileSync(keysPath, JSON.stringify(saved, null, 2));
saveKeys();
const nameOf = (pk) => names.find((n) => people[n].publicKey() === pk) || pk.slice(0, 8);

console.log("Accounts (friendbot if needed)...");
for (const n of names) {
  try { console.log(`  ${n}: ${people[n].publicKey()} (${await balance(people[n].publicKey())} XLM)`); }
  catch { await fundWithFriendbot(people[n].publicKey()); console.log(`  ${n}: funded ${people[n].publicKey()}`); }
}

console.log("\nCreating arisan group 'ArisanRT05' (escrow + multisig lock)...");
const group = await createGroup({
  organizer: people.organizer,
  members: memberNames.map((n) => people[n]),
  contributionXlm: 10,
  name: "ArisanRT05",
  onEscrow: (kp) => { saved.escrowFullCycle = kp.secret(); saveKeys(); },
});
console.log(`  escrow: ${group.escrow}`);
console.log(`  threshold: ${group.threshold}-of-4 signers, rotation: ${memberNames.join(" -> ")}`);
console.log(`  create tx: ${group.txs.create}`);
console.log(`  lock tx:   ${group.txs.lock}`);
const invite = encodeInvite(group);
console.log(`  invite code: ${invite}`);
console.log(`  invite link: ${inviteLink("web/index.html", group)}`);

const signers = names.map((n) => people[n]);
const guardChecks = [];
async function expectGuard(label, round) {
  try {
    await payout({ signers, group, round, guardWaitMs: 0 });
    guardChecks.push({ label, round, rejected: false });
    console.log(`  GUARD FAILED (${label}): payout round ${round} was NOT rejected`);
    process.exitCode = 1;
  } catch (err) {
    guardChecks.push({ label, round, rejected: true, reason: err.message });
    console.log(`  guard ok (${label}): ${err.message}`);
  }
}

console.log("\nGuard check: payout before any contributions must be rejected...");
await expectGuard("early payout", 1);

const roundsLog = [];
for (let round = 1; round <= memberNames.length; round++) {
  console.log(`\nRound ${round}: contributions (10 XLM each)...`);
  const contribTxs = {};
  for (const n of memberNames) {
    const r = await contribute({ member: people[n], group, round });
    contribTxs[n] = r.hash;
    console.log(`  ${n} -> pot: ${r.hash}`);
  }
  const state = (await roundState(group))[round - 1];
  console.log(`  round state from Horizon: status=${state.status}, in=${state.contributionsTotal} XLM, missing=${state.missing.length}`);

  console.log(`Round ${round}: payout (majority co-signed)...`);
  const pay = await payout({ signers, group, round });
  console.log(`  winner: ${nameOf(pay.winner)} (${pay.winner}), pot: ${pay.pot} XLM, tx: ${pay.hash}`);
  roundsLog.push({
    round, recipient: pay.winner, recipientName: nameOf(pay.winner),
    pot: pay.pot, contribTxs, payoutTx: pay.hash,
  });
}

console.log("\nGuard checks after full cycle...");
await expectGuard("double payout", 1);
await expectGuard("round outside cycle", memberNames.length + 1);

const finalRounds = await roundState(group);
const progress = cycleProgress(finalRounds);
console.log("\nFinal cycle state (from Horizon memos):");
for (const r of finalRounds) {
  console.log(`  round ${r.round}: status=${r.status}, in=${r.contributionsTotal} XLM ` +
    `(${r.contributedBy.map(nameOf).join(",")}), payout=${r.payout.amount} XLM -> ${nameOf(r.payout.to)}, tx=${r.payout.tx}`);
}
console.log(`  complete=${progress.complete}, recipients in order: ${progress.recipientsPaidInOrder.map(nameOf).join(" -> ")}`);
console.log(`  escrow balance now: ${await balance(group.escrow)} XLM (5 XLM seed minus payout fees)`);
for (const n of memberNames) console.log(`  ${n} balance: ${await balance(people[n].publicKey())} XLM`);

if (!progress.complete) { console.error("Cycle NOT complete"); process.exitCode = 1; }

writeFileSync(new URL("../demo-full-cycle-state.json", import.meta.url),
  JSON.stringify({ group, inviteCode: invite, rounds: roundsLog, guardChecks, progress }, null, 2));
console.log("\nSaved demo-full-cycle-state.json. Explorer: https://stellar.expert/explorer/testnet/account/" + group.escrow);
