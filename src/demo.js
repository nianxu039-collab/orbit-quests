// End-to-end testnet demo. Creates throwaway poster/hunter/escrow accounts,
// funds poster+hunter via friendbot (free testnet XLM), locks the reward in
// 2-of-2 escrow, pre-signs the timeout refund, then co-signs the release.
// Prints ONLY public keys and tx hashes. Run: npm run demo
import { Keypair, server, fundWithFriendbot, submit,
  buildCreateEscrowTx, buildLockEscrowTx, buildReleaseTx, buildRefundTx } from './stellar.js';
import { createQuest, markFunded, markSubmitted, markReleased } from './quest.js';

const poster = Keypair.random();
const hunter = Keypair.random();
const escrow = Keypair.random();
console.log('poster ', poster.publicKey());
console.log('hunter ', hunter.publicKey());
console.log('escrow ', escrow.publicKey());

await fundWithFriendbot(poster.publicKey());
await fundWithFriendbot(hunter.publicKey());
console.log('friendbot funded poster + hunter (10,000 testnet XLM each)');

let quest = createQuest({
  id: 'demo-001', title: 'Design a quest-board landing page',
  poster: poster.publicKey(), hunter: hunter.publicKey(),
  rewardXlm: '25', deadlineUnix: Math.floor(Date.now() / 1000) + 24 * 3600,
});

// 1) poster creates + funds escrow
const posterAccount = await server.loadAccount(poster.publicKey());
const createTx = buildCreateEscrowTx(posterAccount, quest, escrow.publicKey());
createTx.sign(poster);
const fundHash = await submit(createTx);
quest = markFunded(quest, escrow.publicKey(), fundHash);
console.log('escrow funded        tx', fundHash);

// 2) lock into 2-of-2, master weight 0
let escrowAccount = await server.loadAccount(escrow.publicKey());
const lockTx = buildLockEscrowTx(escrowAccount, quest);
lockTx.sign(escrow);
console.log('escrow locked 2-of-2 tx', await submit(lockTx));

// 3) pre-sign timeout refund (both parties; valid only after deadline)
escrowAccount = await server.loadAccount(escrow.publicKey());
const refundTx = buildRefundTx(escrowAccount, quest);
refundTx.sign(poster, hunter);
console.log('refund pre-signed, valid from', new Date(quest.deadlineUnix * 1000).toISOString(),
  '| signatures:', refundTx.signatures.length);

// 4) hunter submits work, both co-sign release (same sequence as refund)
quest = markSubmitted(quest);
const releaseTx = buildReleaseTx(escrowAccount, quest);
releaseTx.sign(poster, hunter);
const releaseHash = await submit(releaseTx);
quest = markReleased(quest, releaseHash);
console.log('reward released      tx', releaseHash);

const hunterAfter = await server.loadAccount(hunter.publicKey());
console.log('hunter balance now:',
  hunterAfter.balances.find((b) => b.asset_type === 'native').balance, 'XLM');
console.log('quest status:', quest.status, JSON.stringify(quest.txHashes));
