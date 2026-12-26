# Arisan Stellar 🎉

**Musyawarah Mode: urgent need without debt.** Transparent rotating savings
(arisan) on Stellar, built for Stellar Hacks: Full Orbit.

### ▶ Live demo: https://draconite2.github.io/arisan-stellar/

### 🔎 Full-cycle escrow on explorer: https://stellar.expert/explorer/testnet/account/GB4NOKECGU5XTK27VSBKDSK4ZZLPQ26664N6EJZQHGZ5GADQDHBYXXVG

![Ledger and musyawarah swap simulator](docs/ledger-simulator.png)

## Proof first (Stellar testnet, already live)

| | |
|---|---|
| Full cycle | 3 members × 10 XLM × 3 rounds; each member received the 30 XLM pot exactly once |
| Escrow | `GB4NOKECGU5XTK27VSBKDSK4ZZLPQ26664N6EJZQHGZ5GADQDHBYXXVG` (3-of-4 multisig, master key weight 0) |
| Contract ID | None — classic Stellar multisig escrow account, not a Soroban contract |
| Create / lock txs | [create `4cf43afa236a3364bf6989ab50f91d31116869d5b22dad6d78ca663f50d40405`](https://stellar.expert/explorer/testnet/tx/4cf43afa236a3364bf6989ab50f91d31116869d5b22dad6d78ca663f50d40405) · [lock `923a59539f78505f137edae85e2dcfefd363a4903b2d889a97581e51fb5b1a9e`](https://stellar.expert/explorer/testnet/tx/923a59539f78505f137edae85e2dcfefd363a4903b2d889a97581e51fb5b1a9e) |
| Payout txs | [r1 `a1ee906fd324806719c0dba87fdbdc6f5d7c7a06056e0400c49988b18b17d9e7`](https://stellar.expert/explorer/testnet/tx/a1ee906fd324806719c0dba87fdbdc6f5d7c7a06056e0400c49988b18b17d9e7) · [r2 `31fd6503cc554984398c56b8f0a9e872a2a09eb5d182ab24c0924eb7b7cae4a8`](https://stellar.expert/explorer/testnet/tx/31fd6503cc554984398c56b8f0a9e872a2a09eb5d182ab24c0924eb7b7cae4a8) · [r3 `ecc3e8db4e2a04424b3de28267fe524fa2daa4e5cf752adeb321deabea88941e`](https://stellar.expert/explorer/testnet/tx/ecc3e8db4e2a04424b3de28267fe524fa2daa4e5cf752adeb321deabea88941e) |
| Guards verified live | Early payout, double payout, and out-of-cycle round all rejected before submission |
| Tests | **27 unit tests passing** (`npm test`), including Musyawarah Mode |
| Explorer | https://stellar.expert/explorer/testnet/account/GB4NOKECGU5XTK27VSBKDSK4ZZLPQ26664N6EJZQHGZ5GADQDHBYXXVG |


## Judge path (60 seconds, no wallet, no secret)

1. Open the live demo above. You should see group ArisanRT05, the written
   charter (akad) + SHA-256 digest, round 1 paid 30 XLM, rounds 2–3 open,
   and the musyawarah swap simulator.
2. In the simulator, pick the last member as requester and tick consents:
   approval requires requester + current recipient + majority. This web
   simulator is unsigned; the proof-grade path is ed25519-signed consent
   (`signSwapConsent` / `verifySwapConsents`, tested).
3. Open the full-cycle escrow on the explorer: 3 rounds, each member
   received the 30 XLM pot exactly once, master key weight 0.
4. Run `npm test` — 27 offline tests, including: unsigned payout XDR with
   unique-signer majority verification (duplicate/unknown/short signer
   sets rejected), signed-consent forgery/replay rejection, majority
   refund plan, payout-anomaly detection, Horizon pagination, and
   integer-stroop money (no float comparisons).

## How to run

Prerequisite: Node.js 18 or newer. No wallet, secret, fee, or mainnet
funds are required; the demo uses Stellar testnet and Friendbot.

Clone and run the complete judge demo with one command:

```bash
git clone https://github.com/draconite2/arisan-stellar.git && cd arisan-stellar && npm ci && npm run demo:judge
```

Expected result: 27 offline tests pass, then a fresh 3-member testnet
group completes all 3 rounds. The output prints a new escrow address,
create/lock/payout tx hashes, three guard checks rejected, and
`complete=true`. It writes local testnet keys to `.keys.json`
(gitignored) and overwrites `demo-full-cycle-state.json`.

Offline only: `npm ci && npm test`

## Try to break it

- **Pay early / pay twice / pay after a refund** — `assertCanPayout`
  refuses all three from Horizon memo state before any tx is built.
- **Drain with a minority** — invite validation rejects sub-majority
  thresholds; `verifyEscrowSignatures` rejects duplicate, unknown, or
  short signer sets on the payout/refund XDR.
- **Forge a swap consent** — signatures bind escrow, charter digest,
  round, requester, current recipient, and reason; another member's
  signature, or one for a different reason, does not count.
- **Sneak a payout to the wrong address/amount** — it still blocks a
  second payout (no "correction" double-spend) and is flagged as an
  anomaly in `summarizeRounds` and on the ledger page.
- **Hide history past 200 records** — ledger reads follow Horizon
  pagination to exhaustion for both payments and transactions.
- **Float-round a contribution** — all comparisons are integer stroops;
  sub-stroop amounts are rejected, partial top-ups are exact.
- **Win early, then disappear** — winner-default is detected from the
  public ledger (`assessDefaults`): an early recipient who stops
  contributing is recorded with the exact shortfall in stroops/XLM, no
  interest and no fee. Further payout is blocked
  (`assertNoWinnerDefault`) until the stuck round is mediated or
  majority-refunded (`planDefaultRecovery`); majority consent is counted
  without the defaulter's own vote, and the defaulter is excluded from
  the next cycle until the exact shortfall is cured with the original
  contribution memos. A late member who has not won yet is not a
  winner-default. There is no collateral to slash — this is honest
  containment, not a solved default.
- **Over-contribute to inflate the pot** — excess contribution is a
  ledger anomaly, not pot money; `assertCanPayout` refuses payout while
  any anomaly (including over-contribution) is unresolved.

## Limits (honest)

- Testnet only, seeded demo members, no real users/funds/traction claimed.
- Classic multisig, not a Soroban contract: payout/refund/swap need human
  majority signatures — slower than contract automation, and a majority
  colluding together can still move the pot (that is the trust model:
  social collateral, made explicit). No admin key exists (master weight 0).
- Swap consent is verified in-app (ed25519) and enforced by the multisig
  payout signatures; it is not an on-chain state transition, and the web
  simulator's checkboxes are unsigned simulation only.
- A member who received early and then stops contributing cannot be
  slashed — there is no collateral. The charter remedy is
  pause-and-mediate plus majority refund of the stuck round, with
  winner-default detection from the ledger (`assessDefaults` /
  `planDefaultRecovery` / `assertNoWinnerDefault`, tested): payout is
  paused/blocked while a winner-default is unmediated, the exact
  shortfall is recorded with no interest/fee, majority consent is
  counted without the defaulter's vote, and the defaulter is excluded
  from the next cycle until the shortfall is cured with the original
  contribution memos. A late member who has not received the pot yet is
  not marked a winner-default. Payout is also blocked on ledger
  anomalies, including over-contribution (excess is not pot money).
  That is a deliberate no-debt/no-collateral trade-off — containment,
  not a solved default.
- No in-browser signing, fiat on/off-ramp, KYC, notifications service,
  yield, or credit scoring. Roadmap: Soroban escrow, passkey smart
  accounts, sponsored fees, SEP-24 anchor pilot, audit before real funds.

## The differentiator: swap the turn, don't create a loan

Other ajo/arisan builds solve "I need money before my turn" with credit:
borrow against the future pot, pay a fee, build a score. That imports debt
into a savings circle — and for many Indonesian arisan groups, especially
Sharia-conscious ones, interest/fees and ambiguous contracts (*gharar*) are
exactly what members want to avoid.

Arisan Stellar solves the same moment the way Indonesian communities
already do — **musyawarah** (deliberation):

1. **Written charter (akad) before money moves.** Invite v2 carries the
   rules: amount, interval, start date, grace days, late policy, swap
   policy, default remedy. A SHA-256 charter digest changes if any rule or
   the rotation changes, so members can verify the agreement they joined.
2. **Emergency turn swap, majority-consented.** A member with a medical,
   school, funeral, or livelihood need can take the current round's turn
   only with consent from themselves, the displaced recipient, and a
   majority of members — the same majority that must co-sign payout.
   Everyone still receives exactly once. `debtCreated: false`, `feeXlm: 0`.
3. **Reminder-only late policy.** Due date + grace period are explicit;
   there are no fines or interest by design (`latePolicy` validation
   rejects anything else). The app generates a polite, paste-ready
   group-chat reminder naming amount, memo, dates, and who is missing.
4. **SEP-7 payment requests.** Contributions open in the member's own
   Stellar wallet with destination, amount, and exact memo prefilled —
   killing the wrong-memo error that breaks round accounting. The app
   never asks for a seed/private key.

### Why this matches real arisan pain

- A 2025 Indonesian case study of contemporary arisan identifies the core
  risks as early recipients stopping payments, late-turn members bearing
  imbalanced risk, and ambiguity when turn order, amounts, timing, and
  default remedies are unspecified — recommending detailed written
  agreements, upfront transparency with audit trails, and need-based
  prioritization via musyawarah. That is precisely the charter + swap +
  ledger design above.
  (https://tadayun.org/index.php/tadayun/article/download/492/68/)
- ROSCA field research links written rules and firmer, agreed sanctions to
  fewer enforcement problems, and social connectedness ("social
  collateral") to sustainability — consent-based swaps use that collateral
  instead of replacing it with a credit score.
  (https://re.public.polimi.it/bitstream/11311/1100012/1/Enforcement_Roscas_EJDR_Feb2019_pre-print.pdf)

### Vs OrbitAjo and similar builds

| | OrbitAjo (rival) | Arisan Stellar |
|---|---|---|
| Urgent need before your turn | Loan from escrow, 2% fee | Turn swap by musyawarah, 0 fee, no debt |
| Trust model | Soroban contract + collateral bond + slash | Classic multisig escrow (majority co-sign, master weight 0) |
| Reputation | Portable on-chain credit score | None — social collateral stays social; no score farming |
| Rules | In contract parameters | Written charter in invite + digest members can compare |
| Late payment | Bond slashed, score −30 | Grace period + reminder; payout blocked until fully funded |
| Urgent-need approval | Circle creator alone approves loans (their stated limitation) | Majority of members must consent + co-sign |
| Wallet UX | Contract calls | Any Stellar wallet; SEP-7 prefilled payment request |
| Honest trade-off | Automated enforcement | Payout/swap need human majority signatures — slower, but no admin, no contract risk, works with every wallet today |

OrbitAjo claims above checked against their public README on 24 Dec 2026 (2% loan fee, collateral slash, −30 score, creator-only loan approval, portable score).

We do not claim to out-automate a Soroban escrow. The claim is narrower and
specific: **for Indonesian arisan, the binding constraint is agreement
clarity and socially legitimate flexibility, not credit.** Musyawarah Mode
encodes exactly that.

## Multi-round cycle

A cycle has exactly one round per member. In round `r` (1-based) every member
contributes to the escrow (`arisan:r<r>:contrib`) and the full pot is paid to
`rotation[r-1]` (`arisan:r<r>:payout`), so each member receives the pot exactly
once, in rotation order. Round state is derived purely from Horizon: payments
to/from the escrow joined with their transaction memos (`src/rounds.js`,
`roundState()` in `src/arisan.js`).

Guards, checked against Horizon before any transaction is submitted:

- **No early payout** — `payout()` refuses while any member's contribution for
  the round is missing (with a short wait for Horizon indexing lag).
- **No double payout** — a round with an existing payout-memo payment from the
  escrow can never be paid again; rounds outside `1..members.length` are
  refused (no wrap-around into a second cycle).
- **No duplicate contribution** — `contribute()` refuses if the member already
  paid their full share for the round (partial top-ups are allowed).
- Payments from non-members, or to anywhere but the escrow, never count as
  contributions.
- **No payout after refund** — a stuck round can be majority-refunded
  (`planRefund` / `refundRound`, memo `arisan:r<round>:refund`, exactly
  each contributor's un-refunded amount); once any refund is on-chain,
  payout and further contributions for that round are refused.
- **Unsigned XDR first** — `buildUnsignedPayoutTx` / `buildUnsignedRefundTx`
  produce XDR co-signers review and sign in their own wallets;
  `verifyEscrowSignatures` requires unique known signers >= majority
  threshold with valid ed25519 signatures before submission.
- **Public keys only** — `createGroup({ organizerSigner, memberPublicKeys })`
  rejects member keypairs; the escrow key locks itself (master weight 0)
  and is discarded, never returned or stored.

## Join by invite

An invite is the group's **public** parameters as base64url JSON in the ledger
page URL hash (hashes are not sent to servers):

```
web/index.html#invite=arisan1.<base64url>
payload: { v:2, name, escrow, organizer, members[], rotation[],
           contributionXlm, threshold, charter }
charter: { startDate, intervalDays, graceDays, latePolicy: "reminder-only",
           swapPolicy: "musyawarah-majority", defaultRemedy: "pause-and-mediate" }
(v1 invites without a charter still decode, with default charter values.)
```

`src/invite.js` provides `encodeInvite` / `decodeInvite` / `inviteLink` with
strict validation (real Stellar public keys incl. checksum, unique members,
rotation = every member exactly once, positive contribution, sane threshold).
The web page parses the same format, shows the rotation and per-round ledger,
and tells a joining member exactly what to pay: the contribution amount to the
escrow address with memo `arisan:r<round>:contrib`, from their own wallet.

The invite contains **no secret keys** and grants no spending power — the pot
is multisig-locked and the ledger is public on Horizon anyway. Treat it like a
group-chat invite link, not a password. The page never asks for a seed/private
key. Members pay from their own Stellar wallet via the SEP-7 payment-request
link on the page (destination, amount, and memo prefilled), or manually using
the memo shown. The page also shows the charter + digest, per-round due/grace
dates, a copy-ready group-chat reminder, and an emergency-swap simulator that
produces the post-swap invite link once majority consent is checked.

## Why classic Stellar primitives (not Soroban)?

The escrow/multisig/memo design uses only battle-tested classic operations, so
it works today with any Stellar wallet, costs fractions of a cent per round,
and every step is verifiable on a public explorer. The majority that must
co-sign payout is the same majority that must consent to a turn swap, so the
social rule and the money rule cannot drift apart. A Soroban version (with
passkey smart accounts / sponsored fees) is roadmap, not a claim.

## Run the demo (testnet)

```bash
npm install
npm test          # 27 offline unit tests: rounds, guards, invite, Musyawarah Mode, signed consent, refund, pagination
npm run demo      # funds testnet accounts, creates a group, runs round 1
npm run demo:full # fresh group, full 3-round cycle + live guard checks
```

Demo state (escrow address + tx hashes) is written to `demo-state.json`
(round 1) / `demo-full-cycle-state.json` (full cycle). Open `web/index.html`
to see the transparent per-round ledger page; it defaults to the verified
round-1 demo group (invite v2 with charter, rounds 2–3 still open so the
musyawarah swap simulator is live) and accepts any `#invite=...` link.
The page also links the separate full-cycle escrow on the explorer.
For GitHub Pages, enable Pages from the repo root: the root `index.html`
redirects to `web/` while preserving the `#invite=...` hash.

## Status

- 19 Dec 2026: scaffold + end-to-end testnet round 1 verified on-chain
  (3 members × 10 XLM, 30 XLM payout to first in rotation; see
  `demo-state.json`).
- 19 Dec 2026: multi-round cycle logic, payout/contribution guards,
  join-by-invite codec, and per-round ledger page implemented. Verified by
  offline unit tests (`npm test`) and by running the round summariser
  against the real round-1 Horizon data (round 1 = paid 30 XLM, rounds 2–3
  collecting).
- 19 Dec 2026: **full 3-round cycle executed on testnet** (`npm run demo:full`,
  group "ArisanRT05", escrow
  `GB4NOKECGU5XTK27VSBKDSK4ZZLPQ26664N6EJZQHGZ5GADQDHBYXXVG`, 3-of-4
  multisig, master key weight 0). Each member contributed 10 XLM/round and
  received the 30 XLM pot exactly once (Sari → Budi → Rina). Payout txs:
  round 1 `a1ee906fd324806719c0dba87fdbdc6f5d7c7a06056e0400c49988b18b17d9e7`,
  round 2 `31fd6503cc554984398c56b8f0a9e872a2a09eb5d182ab24c0924eb7b7cae4a8`,
  round 3 `ecc3e8db4e2a04424b3de28267fe524fa2daa4e5cf752adeb321deabea88941e`.
  Live guard checks passed: early payout, double payout, and out-of-cycle
  round all rejected before submission. Final escrow balance 4.99992 XLM
  (seed minus fees). Full state in `demo-full-cycle-state.json`; explorer:
  https://stellar.expert/explorer/testnet/account/GB4NOKECGU5XTK27VSBKDSK4ZZLPQ26664N6EJZQHGZ5GADQDHBYXXVG
- 24 Dec 2026: **Musyawarah Mode** implemented — charter (akad) in invite
  v2 with SHA-256 digest, majority-consented emergency turn swaps (no debt,
  no fee), due-date/grace schedule with reminder-only late policy, SEP-7
  contribution payment requests, paste-ready group-chat reminders, and a
  swap simulator + charter card on the ledger page. 27 unit tests passing;
  full-cycle Horizon state re-verified live (3 rounds paid, 30 XLM each).
- 24 Dec 2026: **public repo + live demo published** —
  repo https://github.com/draconite2/arisan-stellar ·
  demo https://draconite2.github.io/arisan-stellar/ (ledger loads the
  round-1 demo group from Horizon; charter, digest, SEP-7 link, reminder,
  and swap simulator on the page). Clean package: no `.keys.json`, no
  `node_modules`, no submission draft.
- 24 Dec 2026: **P0/P1 hardening** — unsigned payout/refund XDR with
  unique-signer majority verification, createGroup public-keys-only,
  ed25519-signed musyawarah consent, majority refund for stuck cycles,
  Horizon pagination, integer-stroop money, exact contribution top-ups,
  payout-anomaly surfacing (library + web), majority-threshold invite
  validation. 27 unit tests passing.
- Next: DoraHacks submission 27–28 Dec 2026
  (deadline 30 Dec 2026 03:00 WIB). Demo video optional.

Testnet only — no real funds.
