// End-to-end demo round on Stellar testnet:
// 3 members, 10 XLM each, round 1 payout to first in rotation.
// Reuses funded accounts from .keys.json when present (testnet only, gitignored).
import * as StellarSdk from "@stellar/stellar-sdk";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fundWithFriendbot, createGroup, contribute, payout, ledger, balance } from "../src/arisan.js";

const keysPath = new URL("../.keys.json", import.meta.url);
const names = ["organizer", "sari", "budi", "rina"];
let saved = existsSync(keysPath) ? JSON.parse(readFileSync(keysPath)) : {};
const people = {};
for (const n of names) {
  people[n] = saved[n] ? StellarSdk.Keypair.fromSecret(saved[n]) : StellarSdk.Keypair.random();
  saved[n] = people[n].secret();
}
const saveKeys = () => writeFileSync(keysPath, JSON.stringify(saved, null, 2));
saveKeys();

console.log("Accounts (friendbot if needed)...");
for (const n of names) {
  try { console.log(`  ${n}: ${people[n].publicKey()} (${await balance(people[n].publicKey())} XLM)`); }
  catch { await fundWithFriendbot(people[n].publicKey()); console.log(`  ${n}: funded ${people[n].publicKey()}`); }
}

console.log("\nCreating arisan group 'Arisan RT 05' (escrow + multisig lock)...");
const group = await createGroup({
  organizer: people.organizer,
  members: [people.sari, people.budi, people.rina],
  contributionXlm: 10,
  name: "ArisanRT05",
  onEscrow: (kp) => { saved.escrow = kp.secret(); saveKeys(); },
});
console.log(`  escrow: ${group.escrow}`);
console.log(`  threshold: ${group.threshold}-of-4 signers`);
console.log(`  create tx: ${group.txs.create}`);
console.log(`  lock tx:   ${group.txs.lock}`);

console.log("\nRound 1 contributions (10 XLM each)...");
const contribTxs = {};
for (const n of ["sari", "budi", "rina"]) {
  const r = await contribute({ member: people[n], group, round: 1 });
  contribTxs[n] = r.hash;
  console.log(`  ${n} -> pot: ${r.hash}`);
}
console.log(`  pot balance: ${await balance(group.escrow)} XLM`);

console.log("\nRound 1 payout (majority co-signed)...");
const pay = await payout({
  signers: [people.organizer, people.sari, people.budi, people.rina],
  group, round: 1,
});
console.log(`  winner: ${pay.winner} (sari, first in rotation)`);
console.log(`  pot paid: ${pay.pot} XLM, tx: ${pay.hash}`);
console.log(`  sari balance now: ${await balance(people.sari.publicKey())} XLM`);

console.log("\nTransparent ledger (from Horizon):");
for (const e of await ledger(group.escrow)) {
  console.log(`  ${e.at} ${e.from.slice(0, 8)}.. -> ${e.to.slice(0, 8)}.. ${e.amount} XLM tx=${e.tx.slice(0, 12)}..`);
}

writeFileSync(new URL("../demo-state.json", import.meta.url),
  JSON.stringify({ group, contribTxs, payoutTx: pay.hash }, null, 2));
console.log("\nSaved demo-state.json. Explorer: https://stellar.expert/explorer/testnet/account/" + group.escrow);
