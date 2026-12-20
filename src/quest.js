// Pure quest state machine — no network, fully unit-testable offline.
//
// Lifecycle: open -> funded -> submitted -> released
//                                  \-> (deadline passes, no release) -> refunded
// `funded` means XLM sits in a 2-of-2 multisig escrow account (poster + hunter);
// neither party can move it alone. See src/stellar.js for the on-chain side.

export const STROOPS_PER_XLM = 10_000_000n;

/** Parse a decimal XLM string ("12.5") into stroops (BigInt). Rejects junk. */
export function xlmToStroops(xlm) {
  if (typeof xlm !== 'string' || !/^\d+(\.\d{1,7})?$/.test(xlm)) {
    throw new Error(`invalid XLM amount: ${xlm}`);
  }
  const [whole, frac = ''] = xlm.split('.');
  const stroops = BigInt(whole) * STROOPS_PER_XLM + BigInt(frac.padEnd(7, '0') || '0');
  if (stroops <= 0n) throw new Error('amount must be positive');
  return stroops;
}

/** Format stroops back to a minimal decimal XLM string. */
export function stroopsToXlm(stroops) {
  const s = BigInt(stroops);
  const whole = s / STROOPS_PER_XLM;
  const frac = (s % STROOPS_PER_XLM).toString().padStart(7, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : `${whole}`;
}

const TRANSITIONS = {
  open: ['funded', 'cancelled'],
  funded: ['submitted', 'refunded'],
  submitted: ['released', 'refunded'],
  released: [],
  refunded: [],
  cancelled: [],
};

export function createQuest({ id, title, poster, hunter, rewardXlm, deadlineUnix }) {
  if (!id || !title) throw new Error('quest needs id and title');
  if (!/^G[A-Z2-7]{55}$/.test(poster ?? '')) throw new Error('poster must be a Stellar public key');
  if (!/^G[A-Z2-7]{55}$/.test(hunter ?? '')) throw new Error('hunter must be a Stellar public key');
  if (poster === hunter) throw new Error('poster and hunter must differ');
  if (!Number.isInteger(deadlineUnix) || deadlineUnix <= 0) throw new Error('deadlineUnix must be a unix timestamp');
  return Object.freeze({
    id, title, poster, hunter,
    rewardStroops: xlmToStroops(rewardXlm).toString(),
    deadlineUnix,
    status: 'open',
    escrowAccount: null,
    txHashes: {},
  });
}

function transition(quest, to, patch = {}) {
  if (!TRANSITIONS[quest.status].includes(to)) {
    throw new Error(`cannot move quest ${quest.id} from ${quest.status} to ${to}`);
  }
  return Object.freeze({ ...quest, ...patch, status: to });
}

export const markFunded = (q, escrowAccount, fundTxHash) =>
  transition(q, 'funded', { escrowAccount, txHashes: { ...q.txHashes, fund: fundTxHash } });

export const markSubmitted = (q) => transition(q, 'submitted');

export const markReleased = (q, releaseTxHash) =>
  transition(q, 'released', { txHashes: { ...q.txHashes, release: releaseTxHash } });

export function markRefunded(q, refundTxHash, nowUnix) {
  if (nowUnix < q.deadlineUnix) throw new Error('refund is only available after the deadline');
  return transition(q, 'refunded', { txHashes: { ...q.txHashes, refund: refundTxHash } });
}

export const cancelQuest = (q) => transition(q, 'cancelled');

/**
 * Escrow must hold reward + minimum balance + fee headroom.
 * Minimum balance is (2 + subentries) * 0.5 XLM; the two extra signers
 * (poster + hunter) are subentries, so the locked escrow must keep
 * (2 + 2) * 0.5 = 2 XLM until the final accountMerge. Funding only
 * reward + 1 XLM makes the release payment fail (low reserve) — seen
 * on testnet 2026-12-19.
 */
export function escrowFundingStroops(quest) {
  return BigInt(quest.rewardStroops) + 2n * STROOPS_PER_XLM + 100_000n; // +2 XLM reserve, +0.01 fees
}
