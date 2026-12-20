import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Account, Keypair } from '@stellar/stellar-sdk';
import {
  createQuest, markFunded, markSubmitted, markReleased, markRefunded,
  xlmToStroops, stroopsToXlm, escrowFundingStroops,
} from '../src/quest.js';
import {
  buildCreateEscrowTx, buildLockEscrowTx, buildReleaseTx, buildRefundTx,
} from '../src/stellar.js';

const poster = Keypair.random();
const hunter = Keypair.random();
const escrow = Keypair.random();
const DEADLINE = 1_800_000_000;

const freshQuest = () => createQuest({
  id: 'q1', title: 'Test quest', poster: poster.publicKey(),
  hunter: hunter.publicKey(), rewardXlm: '25.5', deadlineUnix: DEADLINE,
});

test('amount parsing is exact and rejects junk', () => {
  assert.equal(xlmToStroops('25.5'), 255_000_000n);
  assert.equal(xlmToStroops('0.0000001'), 1n);
  assert.equal(stroopsToXlm(255_000_000n), '25.5');
  for (const bad of ['-1', '1e3', 'abc', '1.12345678', '0', '']) {
    assert.throws(() => xlmToStroops(bad), /invalid|positive/);
  }
});

test('quest validation', () => {
  assert.throws(() => createQuest({ id: 'x', title: 't', poster: 'nope', hunter: hunter.publicKey(), rewardXlm: '1', deadlineUnix: DEADLINE }));
  assert.throws(() => createQuest({ id: 'x', title: 't', poster: poster.publicKey(), hunter: poster.publicKey(), rewardXlm: '1', deadlineUnix: DEADLINE }), /differ/);
});

test('state machine happy path + illegal jumps', () => {
  let q = freshQuest();
  assert.throws(() => markReleased(q, 'h'), /cannot move/);
  q = markFunded(q, escrow.publicKey(), 'fundhash');
  q = markSubmitted(q);
  q = markReleased(q, 'relhash');
  assert.equal(q.status, 'released');
  assert.equal(q.txHashes.release, 'relhash');
  assert.throws(() => markRefunded(q, 'r', DEADLINE + 1), /cannot move/);
});

test('refund blocked before deadline, allowed after', () => {
  const q = markFunded(freshQuest(), escrow.publicKey(), 'f');
  assert.throws(() => markRefunded(q, 'r', DEADLINE - 1), /after the deadline/);
  assert.equal(markRefunded(q, 'r', DEADLINE).status, 'refunded');
});

test('escrow funding covers reward + reserve + fees', () => {
  const q = freshQuest();
  // 2 XLM reserve: (2 + 2 signer subentries) * 0.5 XLM minimum balance
  assert.equal(escrowFundingStroops(q), 255_000_000n + 20_000_000n + 100_000n);
});

test('create-escrow tx funds the right account and amount', () => {
  const q = freshQuest();
  const tx = buildCreateEscrowTx(new Account(poster.publicKey(), '100'), q, escrow.publicKey());
  const [op] = tx.operations;
  assert.equal(op.type, 'createAccount');
  assert.equal(op.destination, escrow.publicKey());
  assert.equal(op.startingBalance, '27.5100000');
});

test('lock tx makes escrow 2-of-2 with master weight 0', () => {
  const q = freshQuest();
  const tx = buildLockEscrowTx(new Account(escrow.publicKey(), '100'), q);
  const signers = tx.operations.map((op) => op.signer?.ed25519PublicKey).filter(Boolean);
  assert.deepEqual(signers.sort(), [poster.publicKey(), hunter.publicKey()].sort());
  const lock = tx.operations.at(-1);
  assert.equal(lock.masterWeight, 0);
  assert.equal(lock.medThreshold, 2);
  assert.equal(lock.highThreshold, 2);
});

test('release pays hunter then merges reserve to poster; needs both sigs', () => {
  const q = freshQuest();
  const tx = buildReleaseTx(new Account(escrow.publicKey(), '101'), q);
  assert.equal(tx.operations[0].type, 'payment');
  assert.equal(tx.operations[0].destination, hunter.publicKey());
  assert.equal(tx.operations[0].amount, '25.5000000');
  assert.equal(tx.operations[1].type, 'accountMerge');
  assert.equal(tx.operations[1].destination, poster.publicKey());
  assert.equal(Number(tx.timeBounds.maxTime), DEADLINE);
  tx.sign(poster, hunter);
  assert.equal(tx.signatures.length, 2);
});

test('refund tx is time-locked to the deadline and shares release sequence', () => {
  const q = freshQuest();
  const acct = () => new Account(escrow.publicKey(), '101');
  const refund = buildRefundTx(acct(), q);
  const release = buildReleaseTx(acct(), q);
  // Same loaded account object reused (as demo.js does): builders must not
  // mutate its sequence, or the second tx gets seq+1 -> tx_bad_seq.
  const shared = acct();
  assert.equal(buildRefundTx(shared, q).sequence, buildReleaseTx(shared, q).sequence);
  assert.equal(Number(refund.timeBounds.minTime), DEADLINE);
  assert.equal(refund.sequence, release.sequence); // first to land invalidates the other
  assert.equal(refund.operations[0].type, 'accountMerge');
  assert.equal(refund.operations[0].destination, poster.publicKey());
});
