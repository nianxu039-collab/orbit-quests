// On-chain side: classic Stellar operations only (no Soroban deploy needed).
//
// Escrow design (2-of-2 multisig + pre-signed timeout refund):
//  1. Poster creates a fresh escrow account funded with reward + reserve.
//  2. Escrow's master key adds poster & hunter as weight-1 signers, sets all
//     thresholds to 2 and its own master weight to 0. From here, NO single
//     party — not even the account creator — can move the funds alone.
//  3. Both parties pre-sign a refund transaction (account-merge back to the
//     poster) whose timebounds start at the deadline. The poster can submit
//     it after the deadline without the hunter's cooperation, and cannot
//     submit it early. It shares the escrow sequence number with the release
//     transaction, so whichever lands first invalidates the other.
//  4. On completion, both sign the release: pay the hunter the reward, then
//     account-merge the leftover reserve back to the poster.
import {
  Account, Asset, BASE_FEE, Horizon, Keypair, Memo, Networks, Operation, TransactionBuilder,
} from '@stellar/stellar-sdk';
import { escrowFundingStroops, stroopsToXlm } from './quest.js';

export const HORIZON_TESTNET = 'https://horizon-testnet.stellar.org';
export const server = new Horizon.Server(HORIZON_TESTNET);

// Clone the source account: TransactionBuilder.build() increments the
// account's in-memory sequence, so building the refund and then the
// release from the same loaded account object would give the release
// seq+1 and Horizon rejects it with tx_bad_seq (testnet, 2026-12-19).
// Cloning keeps both at the on-chain sequence — they must share it so
// whichever lands first invalidates the other.
const builder = (sourceAccount, opts = {}) =>
  new TransactionBuilder(
    new Account(sourceAccount.accountId(), sourceAccount.sequenceNumber()),
    { fee: BASE_FEE, networkPassphrase: Networks.TESTNET, ...opts },
  );

/** Step 1: poster creates + funds the escrow account. Returns unsigned tx. */
export function buildCreateEscrowTx(posterAccount, quest, escrowPublicKey) {
  return builder(posterAccount)
    .addOperation(Operation.createAccount({
      destination: escrowPublicKey,
      startingBalance: stroopsToXlm(escrowFundingStroops(quest)),
    }))
    .addMemo(Memo.text(`quest:${quest.id}`.slice(0, 28)))
    .setTimeout(180)
    .build();
}

/** Step 2: lock the escrow into 2-of-2 (poster + hunter), master weight 0. */
export function buildLockEscrowTx(escrowAccount, quest) {
  return builder(escrowAccount)
    .addOperation(Operation.setOptions({
      signer: { ed25519PublicKey: quest.poster, weight: 1 },
    }))
    .addOperation(Operation.setOptions({
      signer: { ed25519PublicKey: quest.hunter, weight: 1 },
      masterWeight: 0, lowThreshold: 2, medThreshold: 2, highThreshold: 2,
    }))
    .setTimeout(180)
    .build();
}

/** Step 4: co-signed release — reward to hunter, reserve merged to poster. */
export function buildReleaseTx(escrowAccount, quest) {
  return builder(escrowAccount, { timebounds: { minTime: 0, maxTime: quest.deadlineUnix } })
    .addOperation(Operation.payment({
      destination: quest.hunter,
      asset: Asset.native(),
      amount: stroopsToXlm(BigInt(quest.rewardStroops)),
    }))
    .addOperation(Operation.accountMerge({ destination: quest.poster }))
    .addMemo(Memo.text(`release:${quest.id}`.slice(0, 28)))
    .build();
}

/** Step 3: pre-signed refund, only valid at/after the deadline. */
export function buildRefundTx(escrowAccount, quest) {
  return builder(escrowAccount, {
    timebounds: { minTime: quest.deadlineUnix, maxTime: quest.deadlineUnix + 7 * 24 * 3600 },
  })
    .addOperation(Operation.accountMerge({ destination: quest.poster }))
    .addMemo(Memo.text(`refund:${quest.id}`.slice(0, 28)))
    .build();
}

// --- testnet helpers (throwaway accounts only; secrets never leave process) ---

export async function fundWithFriendbot(publicKey) {
  const res = await fetch(`https://friendbot.stellar.org?addr=${encodeURIComponent(publicKey)}`);
  if (!res.ok) throw new Error(`friendbot failed: ${res.status}`);
  return res.json();
}

export async function submit(tx) {
  try {
    const result = await server.submitTransaction(tx);
    return result.hash;
  } catch (e) {
    // Horizon puts the real reason in extras.result_codes; surface it
    // instead of a bare "400 Bad Request".
    const codes = e?.response?.data?.extras?.result_codes;
    if (codes) throw new Error(`tx failed: ${JSON.stringify(codes)}`, { cause: e });
    throw e;
  }
}

export { Account, Keypair };
