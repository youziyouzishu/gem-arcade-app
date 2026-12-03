import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openBusinessStore } from './business.mjs';
import { openStore } from './store.mjs';

const DAY = 86_400_000;

function testStores(t, file = ':memory:') {
  let clock = Date.UTC(2026, 0, 1);
  let sequence = 0;
  let arcade;
  let business;
  function open() {
    arcade = openStore(file);
    business = openBusinessStore(file, {
      now: () => clock,
      ...(file === ':memory:' ? { db: arcade.database } : {}),
    });
  }
  function close() {
    business.close();
    arcade.close();
  }
  open();
  t.after(close);
  return {
    makePlayer(balance) {
      const { token } = arcade.createPlayer();
      const playerId = business.playerState(token).playerId;
      if (balance !== undefined) arcade.database.prepare('UPDATE players SET balance = ? WHERE id = ?').run(balance, playerId);
      return { token, playerId };
    },
    read(player) {
      return business.playerState(player.token);
    },
    action(player, action, extra = {}) {
      return business.playerAction(player.token, { action, requestId: String(++sequence), ...extra });
    },
    verify(player, suffix) {
      const body = { action: 'verify', phone: `TEST-${suffix}`, id: `TEST-ID-${suffix}`, code: '123456' };
      return business.playerAction(player.token, body);
    },
    admin(action, extra = {}) {
      return business.adminAction({ action, ...extra });
    },
    advance(days) {
      clock += days * DAY;
    },
    restart() {
      close();
      open();
    },
  };
}

test('settles isolated card rewards, then reverses the buyer, referral rewards and fruit on refund', (t) => {
  const demo = testStores(t);
  const grandparent = demo.makePlayer();
  const parent = demo.makePlayer();
  const children = [demo.makePlayer(), demo.makePlayer(), demo.makePlayer()];

  demo.action(parent, 'bindReferrer', { referrerId: grandparent.playerId });
  assert.throws(() => demo.action(grandparent, 'bindReferrer', { referrerId: parent.playerId }), { code: 'REFERRAL_CYCLE' });
  assert.throws(() => demo.action(children[0], 'orderCard'), { code: 'VERIFICATION_REQUIRED' });

  children.forEach((child, index) => {
    demo.action(child, 'bindReferrer', { referrerId: parent.playerId });
    demo.verify(child, `10${index}`);
    assert.equal(demo.action(child, 'orderCard').card.order.amountCents, 16800);
  });
  assert.throws(() => demo.verify(parent, '100'), { code: 'IDENTITY_TAKEN' });
  assert.equal(demo.read(parent).referral.fruitAvailable, 1);
  assert.equal(demo.action(parent, 'claimFruit').card.balanceHundredths, 1500);
  assert.throws(() => demo.action(parent, 'claimFruit'), { code: 'FRUIT_NOT_READY' });

  demo.advance(2);
  assert.equal(demo.read(parent).card.balanceHundredths, 1560);
  assert.equal(demo.read(grandparent).card.balanceHundredths, 30);
  const firstChild = demo.read(children[0]);
  assert.equal(firstChild.card.balanceHundredths, 200);
  assert.equal(firstChild.card.pet.elapsedDays, 2);

  const refund = { orderId: firstChild.card.order.orderId };
  demo.admin('refundCard', refund);
  demo.admin('refundCard', refund);
  assert.equal(demo.read(children[0]).card.balanceHundredths, 0);
  assert.equal(demo.read(parent).card.balanceHundredths, 40);
  assert.equal(demo.read(parent).referral.fruitClaimed, 0);
  assert.equal(demo.read(grandparent).card.balanceHundredths, 20);
  assert.equal(demo.read(children[0]).balance, firstChild.balance);
  assert.throws(() => demo.action(children[0], 'orderCard'), { code: 'CARD_LIMIT' });

  demo.advance(100);
  assert.equal(demo.read(children[0]).card.pet.status, 'refunded');
  assert.equal(demo.read(children[1]).card.balanceHundredths, 3000);
  assert.equal(demo.read(children[1]).card.pet.status, 'complete');
});

test('mine rounding, idempotency, and catch-up survive a database restart', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'gem-arcade-business-'));
  const demo = testStores(t, join(directory, 'test.sqlite'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const player = demo.makePlayer(500);
  const command = { requestId: 'test-mine-01', tier: 'small' };
  const mainRun = demo.action(player, 'startMine', command);
  assert.equal(mainRun.mines.runs.length, 1);
  assert.equal(mainRun.balance, 400);
  assert.equal(demo.action(player, 'startMine', command).balance, 400);
  assert.throws(() => demo.action(player, 'startMine', { ...command, tier: 'micro' }), { code: 'REQUEST_CONFLICT' });
  assert.equal(demo.read(player).card.balanceHundredths, 0);

  demo.advance(10);
  assert.equal(demo.read(player).balance, 438);
  demo.restart();
  assert.equal(demo.read(player).balance, 438);
  demo.advance(30);
  const finished = demo.read(player);
  assert.equal(finished.balance, 520);
  assert.equal(finished.mines.runs[0].elapsedDays, 31);
  assert.equal(finished.mines.runs[0].released, 120);
  assert.equal(finished.mines.runs[0].status, 'complete');
  assert.equal(finished.ledger.filter(({ kind }) => kind === 'mine_release').reduce((sum, { delta }) => sum + delta, 0), 120);
});

test('guild stakes, stock sourcing, refunds and the gift quote leave auditable state', (t) => {
  const demo = testStores(t);
  const president = demo.makePlayer(20000);
  const vice = demo.makePlayer(1000);
  const buyer = demo.makePlayer();

  const presidentApplication = demo.action(president, 'applyGuild').guild.application;
  assert.equal(demo.read(president).balance, 0);
  assert.throws(() => demo.action(vice, 'applyVice', { presidentId: president.playerId }), { code: 'PRESIDENT_REQUIRED' });
  demo.admin('reviewGuild', { applicationId: presidentApplication.applicationId, decision: 'approve' });
  const viceApplication = demo.action(vice, 'applyVice', { presidentId: president.playerId }).guild.application;
  demo.admin('reviewGuild', { applicationId: viceApplication.applicationId, decision: 'approve' });

  const firstOrder = demo.action(president, 'orderDealerStock', { quantity: 2 }).dealer.orders[0];
  const secondOrder = demo.action(vice, 'orderDealerStock', { quantity: 1 }).dealer.orders[0];
  assert.equal(firstOrder.amountCents, 31600);
  assert.equal(secondOrder.amountCents, 16500);
  assert.throws(() => demo.admin('reviewStock', { orderId: secondOrder.orderId, decision: 'approve' }), { code: 'DEALER_STOCK_EMPTY' });
  demo.admin('reviewStock', { orderId: firstOrder.orderId, decision: 'approve' });
  demo.admin('reviewStock', { orderId: secondOrder.orderId, decision: 'approve' });
  demo.admin('reviewStock', { orderId: secondOrder.orderId, decision: 'approve' });
  assert.equal(demo.read(president).dealer.stock, 1);
  assert.equal(demo.read(vice).dealer.stock, 1);

  const initial = demo.verify(buyer, '701');
  const quote = demo.action(buyer, 'giftQuote', { recipientId: vice.playerId, amountHundredths: 100 });
  assert.equal(quote.giftQuote.recipientHundredths, 102);
  assert.equal(quote.giftQuote.debitHundredths, 102);
  assert.equal(quote.balance, initial.balance);
  const purchase = demo.action(buyer, 'orderCard', { dealerId: vice.playerId }).card.order;
  assert.equal(demo.read(vice).dealer.stock, 0);
  demo.admin('refundCard', { orderId: purchase.orderId });
  assert.equal(demo.read(vice).dealer.stock, 1);

  const extra = Array.from({ length: 10 }, () => demo.makePlayer(1000));
  const applications = extra.slice(0, 9).map((player) => demo.action(player, 'applyVice', { presidentId: president.playerId }).guild.application);
  assert.throws(() => demo.action(extra[9], 'applyVice', { presidentId: president.playerId }), { code: 'VICE_LIMIT' });
  demo.admin('reviewGuild', { applicationId: applications[0].applicationId, decision: 'reject' });
  assert.equal(demo.read(extra[0]).balance, 1000);
  assert.equal(demo.action(extra[9], 'applyVice', { presidentId: president.playerId }).guild.status, 'pending');
});
