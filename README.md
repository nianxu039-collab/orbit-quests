# Orbit Quests — Stellar quest board with trustless XLM escrow

A quest/bounty board for **Stellar Hacks: Full Orbit**. A poster locks the
reward in a **2-of-2 multisig escrow account** (poster + hunter) on Stellar
testnet. Neither side can move the funds alone. On completion both co-sign
the release; if the deadline passes, a **pre-signed, time-locked refund**
lets the poster reclaim the funds without the hunter's cooperation.

No Soroban contract deploy is required — this uses classic Stellar
operations only (`createAccount`, `setOptions`, `payment`, `accountMerge`),
so it runs anywhere the JS SDK runs.

## How the escrow works

1. **Fund** — poster creates a fresh escrow account with
   `reward + 2 XLM reserve + fee headroom` (minimum balance is
   `(2 + subentries) × 0.5 XLM`; the two extra signers make it 2 XLM).
2. **Lock** — the escrow's master key adds poster and hunter as weight-1
   signers, sets low/med/high thresholds to 2, and sets its own master
   weight to 0. From here no single party can move the money.
3. **Pre-sign refund** — both parties sign an `accountMerge` back to the
   poster whose timebounds start at the quest deadline. It cannot be
   submitted early, and needs no further cooperation later.
4. **Release** — on completion both co-sign: `payment` of the reward to the
   hunter, then `accountMerge` of the leftover reserve to the poster.
   Release and refund share the escrow sequence number, so whichever lands
   first permanently invalidates the other.

Quest lifecycle (pure state machine in `src/quest.js`):
`open → funded → submitted → released`, or `→ refunded` after the deadline.

## Run it

Requires Node 20+.

```bash
npm install
npm test        # 9 offline unit tests (state machine + tx construction)
npm run demo    # full testnet flow with throwaway friendbot accounts
```

`npm run demo` creates throwaway poster/hunter/escrow keypairs, funds
poster+hunter via [friendbot](https://friendbot.stellar.org) (free testnet
XLM), then runs fund → lock → pre-sign refund → co-signed release against
Horizon testnet (`https://horizon-testnet.stellar.org`) and prints public
keys, tx hashes, and the hunter's final balance. Secret keys never leave
the process and are never printed. Open `public/index.html` for a static
quest-board mock of the same flow.

> Verified on Stellar testnet 2026-12-19 (run on an Enzonic free Node.js
> server, Canada node). Throwaway accounts: poster
> `GCXHN2CC4YPQRGFEGRS6ICAIAPU7XS5Q5XUAR3LQIBFRBR3W7SKFUUID`, hunter
> `GC2RWOJ3V2OJLDRBDBQ6SO3EBUO6NOBZHPSYYOR5HM4CXIA2KBUSISQL`, escrow
> `GBCM5FDNFHWWUQ2A2DJ4RZ5HIRX437E376MJQL62FVW7652ZHI4CMDZR`.
> Tx hashes: escrow funded
> `8a32791bfc8140f1b6d90f36cf759b89baeb90075445441e42c56f3191dafdb0`,
> escrow locked 2-of-2
> `03b592cf5fe348ab818122b60ef7af54b1e26e44f9e256f9d7aa3ead5302d685`,
> reward released
> `7738446b098b20b1dae7a5125a0f55afbc9afc4665641f14ab5e797625a01b31`
> (hunter balance after: 10025 XLM testnet; refund was pre-signed,
> valid from 2026-12-20T06:27:11Z, 2 signatures).
> Two bugs were found and fixed by this run: escrow funding must cover
> the 2 XLM minimum balance of a 2-signer account, and transaction
> builders must clone the source account so refund/release share one
> sequence number instead of the second build getting seq+1
> (`tx_bad_seq`).

## Layout

- `src/quest.js` — pure quest state machine + exact stroop amount math
- `src/stellar.js` — transaction builders (create/lock/release/refund) + testnet helpers
- `src/demo.js` — end-to-end testnet demonstration
- `test/quest.test.js` — offline tests (`node --test`)
- `public/index.html` — demo page (verified tx hashes + live re-run button)
- `index.js` — demo server: serves the page on `PORT`, `POST /api/run-demo` re-runs the testnet flow (5-min cooldown)

## Roadmap to submission (deadline 2026-12-30 04:00 Beijing)

- [x] Re-run `npm run demo` on unrestricted network; record tx hashes above (done 2026-12-19)
- [ ] Wallet connect (Freighter) so real posters/hunters sign in-browser
- [ ] Quest list backed by Horizon (escrow accounts + memos as the index)
- [ ] Optional Soroban contract for on-chain quest registry / dispute vote
- [ ] Demo video + public repo

## Why this fits the judging rubric

- **Working product (30)** — real escrow on testnet, runnable in two commands
- **Innovation (25)** — pre-signed time-locked refund + shared-sequence
  invalidation gives trustless timeout without a smart contract
- **Market fit (25)** — bounties/quests are a proven format; XLM fees are
  fractions of a cent, viable for small rewards
- **Code quality (20)** — pure core separated from chain code, exact integer
  amount math, offline test suite
