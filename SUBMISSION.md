# DoraHacks submission draft — Arisan Stellar (DO NOT SUBMIT without Yusron approval)

Deadline: 30 Dec 2026 03:00 WIB. Target submit: 28–29 Dec 2026.
Planned URLs (NOT live yet — need Yusron approval to publish):
repo https://github.com/draconite2/arisan-stellar ·
demo https://draconite2.github.io/arisan-stellar/ · video optional (skip unless Yusron asks)

## Title
Arisan Stellar — Musyawarah Mode: urgent need without debt

## One-liner
Transparent Indonesian arisan on Stellar where an urgent need is solved by
majority-consented turn swap (musyawarah) — no loan, no interest, no credit
score — with a written charter, multisig escrow, and a public ledger.

## Problem
Arisan groups break on ambiguity and timing, not arithmetic: turn order,
amounts, due dates, and default remedies are often unwritten; early
recipients may stop paying; late-turn members bear imbalanced risk; and a
member who needs money before their turn has no legitimate path except
informal debt. Indonesian research recommends written agreements,
transparency with audit trails, and need-based prioritization via
musyawarah (Tadayun 2025 case study, linked in README).

## Solution / differentiator
- Charter (akad) in invite v2 + SHA-256 digest: amount, interval, start
  date, grace days, reminder-only late policy, swap policy, default remedy.
- Emergency turn swap: requester + displaced recipient + majority consent;
  everyone still receives exactly once; debtCreated=false, fee=0.
- Multisig escrow (majority co-sign, master weight 0): the consent majority
  and the money majority are the same people.
- Guards from Horizon memos: no early payout, no double payout, no
  duplicate contribution, non-member payments never count.
- SEP-7 payment requests prefill destination/amount/memo in the member's
  own wallet; paste-ready polite group-chat reminders with due/grace dates.

## Vs similar builds (e.g. OrbitAjo)
OrbitAjo: borrow against future pot + 2% fee + portable credit score +
collateral slash in a Soroban contract. Arisan Stellar deliberately chooses
the opposite social mechanism: swap turns by deliberation, no debt/fee/score,
classic multisig + any wallet. Trade-off stated honestly: human majority
signatures instead of contract automation.

## Proof (testnet)
- Full 3-round cycle executed: 3 × 10 XLM in, 30 XLM pot to each member
  exactly once. Escrow GB4NOKECGU5XTK27VSBKDSK4ZZLPQ26664N6EJZQHGZ5GADQDHBYXXVG.
- Payout txs: a1ee906fd324806719c0dba87fdbdc6f5d7c7a06056e0400c49988b18b17d9e7,
  31fd6503cc554984398c56b8f0a9e872a2a09eb5d182ab24c0924eb7b7cae4a8,
  ecc3e8db4e2a04424b3de28267fe524fa2daa4e5cf752adeb321deabea88941e.
- Live guard checks rejected early/double/out-of-cycle payout.
- 15 unit tests (`npm test`); Horizon state re-verified 24 Dec 2026
  (rounds 1–3 paid, 30 XLM each).

## Honesty / limitations
- Testnet only, seeded demo members, no real users/funds/traction claimed.
- Swap consent is checked in-app and enforced socially + by multisig
  payout signatures; it is not a Soroban-enforced state transition.
- No in-browser signing, no fiat on/off-ramp, no KYC, no notifications
  service (reminders are copy-paste text), no yield, no credit scoring.
- Roadmap: Soroban escrow, passkey smart accounts, sponsored fees,
  SEP-24 anchor pilot, audit before real funds.

## Links
- Repo: https://github.com/draconite2/arisan-stellar (planned; publish after approval, then verify live)
- Demo: https://draconite2.github.io/arisan-stellar/ (planned; enable Pages from repo root, root index.html redirects to web/)
- Video: optional — not included unless Yusron asks for one
- Explorer: https://stellar.expert/explorer/testnet/account/GB4NOKECGU5XTK27VSBKDSK4ZZLPQ26664N6EJZQHGZ5GADQDHBYXXVG

## Submit checklist (28–29 Dec 2026)
- [ ] Yusron approval to publish (repo public + Pages) — nothing published before this
- [ ] Create public repo `draconite2/arisan-stellar` (GitHub connector already connected as draconite2; no repo with this name exists yet — checked 24 Dec)
- [ ] Push clean package only: no `.keys.json`, no `node_modules/`, no `.env*` (gitignored; secret-pattern scan clean 24 Dec)
- [ ] Enable GitHub Pages from repo root; open demo URL, confirm ledger loads from Horizon, charter + digest show, swap simulator works, full-cycle explorer link works
- [ ] `npm test` on pushed code: expect 15/15 pass
- [ ] Re-verify Horizon proof: escrow balance/thresholds, 9×10 XLM contrib, 3×30 XLM payout hashes above
- [ ] Fill DoraHacks form with title/one-liner/problem/solution/proof/limitations from this draft; paste repo + demo + explorer URLs as separate pure values
- [ ] In the submit form itself, stop if any fee/card/KYC-to-join appears (expected: free, Indonesia eligible, testnet OK, winner-only ID + W-8BEN, paid in XLM)
- [ ] Submit 28–29 Dec, before 30 Dec 03:00 WIB; screenshot/save confirmation
- [ ] Keep repo + demo live through judging; do not rotate/delete demo escrow
