import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { ApiError, digest } from './store.mjs';

const DAY = 86_400_000;
const PET_DAYS = 30;
const MINE_DAYS = 31;
const CARD_AMOUNT = 16_800;
const DEALER_PRICE = { 1: 15_800, 2: 16_500 };
const GUILD_PLEDGE = { president: 20_000, vice: 1_000 };
const ID_PATTERN = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const REQUEST_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

export const mineTiers = Object.freeze([
  { id: 'micro', name: '微型宝石矿', stake: 10, totalRelease: 12 },
  { id: 'small', name: '小型宝石矿', stake: 100, totalRelease: 120 },
  { id: 'mediumSmall', name: '中小型宝石矿', stake: 500, totalRelease: 605 },
  { id: 'medium', name: '中型宝石矿', stake: 1000, totalRelease: 1220 },
  { id: 'mediumLarge', name: '中大型宝石矿', stake: 5000, totalRelease: 6125 },
  { id: 'large', name: '大型宝石矿', stake: 10000, totalRelease: 12300 },
  { id: 'special', name: '特大型宝石矿', stake: 50000, totalRelease: 62000 },
  { id: 'ultra', name: '超大型宝石矿', stake: 100000, totalRelease: 125000 },
].map((tier) => Object.freeze({ ...tier, days: MINE_DAYS })));

function error(status, code, message) {
  throw new ApiError(status, code, message);
}

function id(value) {
  if (typeof value !== 'string' || !ID_PATTERN.test(value)) {
    error(400, 'BUSINESS_BAD_ID', '请输入有效的试玩编号。');
  }
  return value.toLowerCase();
}

function positiveInteger(value, maximum) {
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) {
    error(400, 'BUSINESS_BAD_AMOUNT', '数量不在试玩范围内。');
  }
  return value;
}

function elapsedDays(start, at, limit) {
  return Math.max(0, Math.min(limit, Math.floor((at - start) / DAY)));
}

export function openBusinessStore(databasePath, { now = Date.now, db: injectedDatabase } = {}) {
  const db = injectedDatabase ?? new DatabaseSync(databasePath);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS business_identities (
      player_id TEXT PRIMARY KEY REFERENCES players(id),
      phone TEXT NOT NULL UNIQUE,
      identity_id TEXT NOT NULL UNIQUE,
      verified_at INTEGER NOT NULL
    ) STRICT;

    CREATE TABLE IF NOT EXISTS business_referrals (
      player_id TEXT PRIMARY KEY REFERENCES players(id),
      parent_id TEXT NOT NULL REFERENCES players(id),
      bound_at INTEGER NOT NULL,
      CHECK (player_id <> parent_id)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS business_referrals_by_parent ON business_referrals(parent_id);

    CREATE TABLE IF NOT EXISTS business_guild (
      application_id TEXT PRIMARY KEY,
      player_id TEXT NOT NULL REFERENCES players(id),
      role TEXT NOT NULL CHECK (role IN ('president', 'vice')),
      president_id TEXT REFERENCES players(id),
      pledge INTEGER NOT NULL CHECK (pledge > 0),
      status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
      created_at INTEGER NOT NULL,
      reviewed_at INTEGER,
      CHECK ((role = 'vice') = (president_id IS NOT NULL))
    ) STRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS business_active_guild ON business_guild(player_id) WHERE status <> 'rejected';

    CREATE TABLE IF NOT EXISTS business_dealers (
      player_id TEXT PRIMARY KEY REFERENCES players(id),
      level INTEGER NOT NULL CHECK (level IN (1, 2)),
      president_id TEXT REFERENCES business_dealers(player_id),
      stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0)
    ) STRICT;

    CREATE TABLE IF NOT EXISTS business_stock_orders (
      order_id TEXT PRIMARY KEY,
      player_id TEXT NOT NULL REFERENCES business_dealers(player_id),
      supplier_id TEXT REFERENCES business_dealers(player_id),
      level INTEGER NOT NULL CHECK (level IN (1, 2)),
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents > 0),
      status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
      created_at INTEGER NOT NULL,
      reviewed_at INTEGER
    ) STRICT;

    CREATE TABLE IF NOT EXISTS business_cards (
      order_id TEXT PRIMARY KEY,
      player_id TEXT NOT NULL UNIQUE REFERENCES players(id),
      dealer_id TEXT REFERENCES business_dealers(player_id),
      direct_referrer_id TEXT REFERENCES players(id),
      indirect_referrer_id TEXT REFERENCES players(id),
      amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
      created_at INTEGER NOT NULL,
      refunded_at INTEGER,
      pet_days INTEGER NOT NULL DEFAULT 0 CHECK (pet_days BETWEEN 0 AND 30)
    ) STRICT;

    CREATE TABLE IF NOT EXISTS business_fruits (
      claim_id TEXT PRIMARY KEY,
      player_id TEXT NOT NULL REFERENCES players(id),
      created_at INTEGER NOT NULL,
      reversed_at INTEGER
    ) STRICT;

    CREATE TABLE IF NOT EXISTS business_mines (
      run_id TEXT PRIMARY KEY,
      player_id TEXT NOT NULL REFERENCES players(id),
      tier TEXT NOT NULL,
      stake INTEGER NOT NULL CHECK (stake > 0),
      total_release INTEGER NOT NULL CHECK (total_release > stake),
      started_at INTEGER NOT NULL,
      elapsed_days INTEGER NOT NULL DEFAULT 0 CHECK (elapsed_days BETWEEN 0 AND 31),
      released INTEGER NOT NULL DEFAULT 0 CHECK (released BETWEEN 0 AND total_release)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS business_mines_by_player ON business_mines(player_id);

    CREATE TABLE IF NOT EXISTS business_ledger (
      id INTEGER PRIMARY KEY,
      player_id TEXT NOT NULL REFERENCES players(id),
      unit TEXT NOT NULL CHECK (unit IN ('demoGems', 'cardHundredths')),
      delta INTEGER NOT NULL CHECK (delta <> 0),
      kind TEXT NOT NULL,
      reference_id TEXT NOT NULL,
      created_at INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS business_ledger_by_player ON business_ledger(player_id, unit);
    CREATE INDEX IF NOT EXISTS business_ledger_by_reference ON business_ledger(reference_id);

    CREATE TABLE IF NOT EXISTS business_commands (
      player_id TEXT NOT NULL REFERENCES players(id),
      request_id TEXT NOT NULL,
      command TEXT NOT NULL,
      PRIMARY KEY (player_id, request_id)
    ) STRICT;
  `);

  const players = db.prepare('SELECT id, balance FROM players WHERE token_digest = ?');
  const playerExists = db.prepare('SELECT 1 FROM players WHERE id = ?');
  const getIdentity = db.prepare('SELECT phone, verified_at AS verifiedAt FROM business_identities WHERE player_id = ?');
  const getParent = db.prepare('SELECT parent_id FROM business_referrals WHERE player_id = ?');
  const getCard = db.prepare('SELECT * FROM business_cards WHERE player_id = ?');
  const getGuild = db.prepare('SELECT * FROM business_guild WHERE player_id = ? ORDER BY rowid DESC LIMIT 1');
  const getDealer = db.prepare('SELECT * FROM business_dealers WHERE player_id = ?');
  const ledgerInsert = db.prepare(`
    INSERT INTO business_ledger(player_id, unit, delta, kind, reference_id, created_at) VALUES (?, ?, ?, ?, ?, ?)
  `);
  const currentCardBalance = db.prepare(`
    SELECT COALESCE(SUM(delta), 0) AS balance FROM business_ledger WHERE player_id = ? AND unit = 'cardHundredths'
  `);
  const qualified = db.prepare(`
    SELECT COUNT(*) AS count FROM business_referrals AS referral
    JOIN business_identities AS identity ON identity.player_id = referral.player_id
    JOIN business_cards AS card ON card.player_id = referral.player_id AND card.refunded_at IS NULL
    WHERE parent_id = ?
  `);
  const activeFruits = db.prepare(`
    SELECT claim_id FROM business_fruits WHERE player_id = ? AND reversed_at IS NULL ORDER BY rowid DESC
  `);
  const getMines = db.prepare('SELECT * FROM business_mines WHERE player_id = ? ORDER BY rowid DESC');
  const activeMines = db.prepare('SELECT * FROM business_mines WHERE player_id = ? AND elapsed_days < 31');
  const referralPets = db.prepare(`
    SELECT * FROM business_cards WHERE refunded_at IS NULL AND pet_days < 30
      AND (player_id = ? OR direct_referrer_id = ? OR indirect_referrer_id = ?)
  `);
  const playerLedger = db.prepare('SELECT * FROM business_ledger WHERE player_id = ? ORDER BY id DESC LIMIT 50');
  const cardLedger = db.prepare(`
    SELECT * FROM business_ledger WHERE player_id = ? AND unit = 'cardHundredths' ORDER BY id DESC LIMIT 50
  `);
  const adminLedger = db.prepare('SELECT * FROM business_ledger ORDER BY id DESC LIMIT 100');
  const changeDemoBalance = db.prepare(`
    UPDATE players SET balance = balance + ? WHERE id = ? AND balance + ? BETWEEN 0 AND ?
  `);

  function transaction(operation) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = operation(now());
      db.exec('COMMIT');
      return result;
    } catch (failure) {
      db.exec('ROLLBACK');
      throw failure;
    }
  }

  function requirePlayer(token) {
    const player = typeof token === 'string' && players.get(digest(token));
    if (!player) error(401, 'SESSION_INVALID', '试玩会话已失效。');
    return player;
  }

  function addLedger(playerId, unit, delta, kind, referenceId, at) {
    if (delta !== 0) ledgerInsert.run(playerId, unit, delta, kind, referenceId, at);
  }

  function changeGems(playerId, delta, kind, referenceId, at) {
    if (delta === 0) return;
    const change = changeDemoBalance.run(delta, playerId, delta, Number.MAX_SAFE_INTEGER);
    if (!change.changes) {
      error(409, delta < 0 ? 'LOW_BALANCE' : 'LIMIT_REACHED', delta < 0 ? '试玩宝石不足。' : '已达到试玩宝石上限。');
    }
    addLedger(playerId, 'demoGems', delta, kind, referenceId, at);
  }

  function settlePet(card, at) {
    const elapsed = Math.max(card.pet_days, elapsedDays(card.created_at, at, PET_DAYS));
    const days = elapsed - card.pet_days;
    if (!days) return;
    db.prepare('UPDATE business_cards SET pet_days = ? WHERE order_id = ?').run(elapsed, card.order_id);
    addLedger(card.player_id, 'cardHundredths', days * 100, 'pet_reward', card.order_id, at);
    if (card.direct_referrer_id) {
      addLedger(card.direct_referrer_id, 'cardHundredths', days * 10, 'referral_direct', card.order_id, at);
    }
    if (card.indirect_referrer_id) {
      addLedger(card.indirect_referrer_id, 'cardHundredths', days * 5, 'referral_indirect', card.order_id, at);
    }
  }

  function settleMine(mine, at) {
    const elapsed = Math.max(mine.elapsed_days, elapsedDays(mine.started_at, at, MINE_DAYS));
    if (elapsed === mine.elapsed_days) return;
    const released = Math.floor(mine.total_release * elapsed / MINE_DAYS);
    changeGems(mine.player_id, released - mine.released, 'mine_release', mine.run_id, at);
    db.prepare('UPDATE business_mines SET elapsed_days = ?, released = ? WHERE run_id = ?').run(elapsed, released, mine.run_id);
  }

  function settlePlayer(playerId, at) {
    for (const card of referralPets.all(playerId, playerId, playerId)) settlePet(card, at);
    for (const mine of activeMines.all(playerId)) settleMine(mine, at);
  }

  function settleAll(at) {
    for (const card of db.prepare('SELECT * FROM business_cards WHERE refunded_at IS NULL AND pet_days < 30').all()) {
      settlePet(card, at);
    }
    for (const mine of db.prepare('SELECT * FROM business_mines WHERE elapsed_days < 31').all()) settleMine(mine, at);
  }

  function ledgerRow(row) {
    return {
      id: row.id, playerId: row.player_id, unit: row.unit, delta: row.delta, kind: row.kind,
      referenceId: row.reference_id, createdAt: row.created_at,
    };
  }

  function cardRow(row) {
    return {
      orderId: row.order_id, playerId: row.player_id, dealerId: row.dealer_id, amountCents: row.amount_cents,
      status: row.refunded_at === null ? 'paid' : 'refunded', createdAt: row.created_at, refundedAt: row.refunded_at,
    };
  }

  function mineRow(row) {
    const status = row.elapsed_days === MINE_DAYS ? 'complete' : 'running';
    return {
      runId: row.run_id, playerId: row.player_id, tier: row.tier, stake: row.stake, totalRelease: row.total_release,
      startedAt: row.started_at, elapsedDays: row.elapsed_days, released: row.released, status,
      nextReleaseAt: status === 'running' ? row.started_at + (row.elapsed_days + 1) * DAY : null,
    };
  }

  function guildRow(row) {
    return {
      applicationId: row.application_id, playerId: row.player_id, role: row.role, presidentId: row.president_id,
      pledge: row.pledge, status: row.status, createdAt: row.created_at, reviewedAt: row.reviewed_at,
    };
  }

  function dealerRow(row) {
    return { playerId: row.player_id, level: row.level, stock: row.stock, presidentId: row.president_id };
  }

  function stockRow(row) {
    return {
      orderId: row.order_id, playerId: row.player_id, supplierId: row.supplier_id, level: row.level,
      quantity: row.quantity, unitPriceCents: row.unit_price_cents, amountCents: row.quantity * row.unit_price_cents,
      status: row.status, createdAt: row.created_at, reviewedAt: row.reviewed_at,
    };
  }

  function viceCount(presidentId) {
    return db.prepare(`
      SELECT COUNT(*) AS count FROM business_guild WHERE president_id = ? AND status <> 'rejected'
    `).get(presidentId).count;
  }

  function playerState(player) {
    const playerId = player.id;
    const identity = getIdentity.get(playerId);
    const card = getCard.get(playerId);
    const guild = getGuild.get(playerId);
    const dealer = getDealer.get(playerId);
    const directQualified = qualified.get(playerId).count;
    const fruitClaimed = activeFruits.all(playerId).length;
    const stockOrders = db.prepare('SELECT * FROM business_stock_orders WHERE player_id = ? ORDER BY rowid DESC').all(playerId);
    return {
      playerId,
      balance: player.balance,
      identity: { verified: Boolean(identity), phone: identity?.phone ?? null, verifiedAt: identity?.verifiedAt ?? null },
      referral: {
        parentId: getParent.get(playerId)?.parent_id ?? null,
        directQualified,
        fruitAvailable: Math.max(0, Math.floor(directQualified / 3) - fruitClaimed),
        fruitClaimed,
      },
      card: {
        amountCents: CARD_AMOUNT,
        balanceHundredths: currentCardBalance.get(playerId).balance,
        order: card ? cardRow(card) : null,
        pet: card ? {
          name: '饕餮', elapsedDays: card.pet_days, totalDays: PET_DAYS,
          status: card.refunded_at !== null ? 'refunded' : card.pet_days === PET_DAYS ? 'complete' : 'active',
        } : null,
        ledger: cardLedger.all(playerId).map(ledgerRow),
      },
      mines: { tiers: mineTiers, runs: getMines.all(playerId).map(mineRow) },
      guild: {
        membership: guild?.status === 'approved' ? guild.role : null,
        status: guild?.status ?? 'none',
        application: guild ? guildRow(guild) : null,
        viceCount: guild?.role === 'president' ? viceCount(playerId) : 0,
      },
      dealer: {
        level: dealer?.level ?? null,
        stock: dealer?.stock ?? 0,
        unitPriceCents: dealer ? DEALER_PRICE[dealer.level] : null,
        orders: stockOrders.map(stockRow),
      },
      ledger: playerLedger.all(playerId).map(ledgerRow),
    };
  }

  function verify(playerId, { name = '测试玩家', phone, id: identityId, code }, at) {
    const match = typeof phone === 'string' && /^TEST-([0-9]{3,8})$/.exec(phone);
    if (name !== '测试玩家' || !match || identityId !== `TEST-ID-${match[1]}` || code !== '123456') {
      error(400, 'TEST_IDENTITY_REQUIRED', '请使用 TEST-001、TEST-ID-001 等成对测试编号，验证码为 123456。');
    }
    const identity = getIdentity.get(playerId);
    if (identity?.phone === phone) return;
    if (identity) error(409, 'IDENTITY_LOCKED', '此试玩账号已绑定测试身份。');
    const exists = db.prepare('SELECT 1 FROM business_identities WHERE phone = ? OR identity_id = ?').get(phone, identityId);
    if (exists) error(409, 'IDENTITY_TAKEN', '这组测试身份已被使用。');
    db.prepare('INSERT INTO business_identities VALUES (?, ?, ?, ?)').run(playerId, phone, identityId, at);
  }

  function bindReferrer(playerId, value, at) {
    const parentId = id(value);
    const currentParent = getParent.get(playerId)?.parent_id;
    if (currentParent === parentId) return;
    if (currentParent || getCard.get(playerId)) error(409, 'REFERRAL_LOCKED', '已有推荐关系或购卡记录，不能重新绑定。');
    if (!playerExists.get(parentId)) error(404, 'PLAYER_NOT_FOUND', '未找到这个试玩账号。');

    const cycle = db.prepare(`
      WITH RECURSIVE ancestors(id) AS (
        VALUES (?)
        UNION
        SELECT referral.parent_id FROM business_referrals AS referral JOIN ancestors ON referral.player_id = ancestors.id
      )
      SELECT 1 FROM ancestors WHERE id = ?
    `).get(parentId, playerId);
    if (cycle) error(409, 'REFERRAL_CYCLE', '推荐关系不能形成闭环。');
    db.prepare('INSERT INTO business_referrals VALUES (?, ?, ?)').run(playerId, parentId, at);
  }

  function orderCard(playerId, value, at) {
    if (!getIdentity.get(playerId)) error(409, 'VERIFICATION_REQUIRED', '请先完成测试身份验证。');
    if (getCard.get(playerId)) error(409, 'CARD_LIMIT', '每个试玩账号只能购买一次闪卡。');
    const dealerId = value === undefined || value === null || value === '' ? null : id(value);
    if (dealerId === playerId) error(409, 'SELF_DEALER_ORDER', '不能向自己的试玩卡商账户购卡。');
    if (dealerId && !db.prepare('UPDATE business_dealers SET stock = stock - 1 WHERE player_id = ? AND stock > 0').run(dealerId).changes) {
      error(409, 'DEALER_STOCK_EMPTY', '该试玩卡商没有可售闪卡。');
    }
    const directReferrerId = getParent.get(playerId)?.parent_id ?? null;
    const indirectReferrerId = directReferrerId ? getParent.get(directReferrerId)?.parent_id ?? null : null;
    db.prepare(`
      INSERT INTO business_cards(order_id, player_id, dealer_id, direct_referrer_id, indirect_referrer_id, amount_cents, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(randomUUID(), playerId, dealerId, directReferrerId, indirectReferrerId, CARD_AMOUNT, at);
  }

  function claimFruit(playerId, at) {
    if (Math.floor(qualified.get(playerId).count / 3) <= activeFruits.all(playerId).length) {
      error(409, 'FRUIT_NOT_READY', '每邀请三名完成测试验证并购卡的直推用户可领取一次。');
    }
    const claimId = randomUUID();
    db.prepare('INSERT INTO business_fruits(claim_id, player_id, created_at) VALUES (?, ?, ?)').run(claimId, playerId, at);
    addLedger(playerId, 'cardHundredths', 1500, 'fruit_claim', claimId, at);
  }

  function startMine(playerId, tierId, at) {
    const tier = mineTiers.find(({ id: value }) => value === tierId);
    if (!tier) error(400, 'MINE_TIER_INVALID', '请选择有效的试玩矿机档位。');
    const runId = randomUUID();
    changeGems(playerId, -tier.stake, 'mine_stake', runId, at);
    db.prepare(`
      INSERT INTO business_mines(run_id, player_id, tier, stake, total_release, started_at) VALUES (?, ?, ?, ?, ?, ?)
    `).run(runId, playerId, tier.id, tier.stake, tier.totalRelease, at);
  }

  function applyGuild(playerId, role, presidentId, at) {
    const priorApplication = getGuild.get(playerId);
    if (priorApplication && priorApplication.status !== 'rejected') {
      error(409, 'GUILD_APPLICATION_EXISTS', '该账号已有待审申请或工会成员资格。');
    }
    if (role === 'vice') {
      const president = getGuild.get(presidentId);
      if (president?.role !== 'president' || president.status !== 'approved') {
        error(409, 'PRESIDENT_REQUIRED', '请填写已通过审核的试玩会长编号。');
      }
      if (viceCount(presidentId) >= 10) error(409, 'VICE_LIMIT', '该会长的十个副会长名额已占满。');
    }
    const applicationId = randomUUID();
    const pledge = GUILD_PLEDGE[role];
    changeGems(playerId, -pledge, 'guild_pledge', applicationId, at);
    db.prepare(`
      INSERT INTO business_guild(application_id, player_id, role, president_id, pledge, status, created_at)
      VALUES (?, ?, ?, ?, ?, 'pending', ?)
    `).run(applicationId, playerId, role, presidentId, pledge, at);
  }

  function orderStock(playerId, quantity, at) {
    const dealer = getDealer.get(playerId);
    if (!dealer) error(403, 'DEALER_REQUIRED', '通过工会审核后才能申请试玩卡商进货。');
    const count = positiveInteger(quantity, 1000);
    db.prepare(`
      INSERT INTO business_stock_orders(order_id, player_id, supplier_id, level, quantity, unit_price_cents, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)
    `).run(randomUUID(), playerId, dealer.president_id, dealer.level, count, DEALER_PRICE[dealer.level], at);
  }

  function giftQuote(playerId, { recipientId, amountHundredths }) {
    const recipient = id(recipientId);
    if (recipient === playerId || !playerExists.get(recipient)) error(404, 'RECIPIENT_INVALID', '请选择另一个有效的试玩账号。');
    const amount = positiveInteger(amountHundredths, 10_000_000);
    const guild = getGuild.get(recipient);
    const recipientRole = guild?.status === 'approved' ? guild.role : 'member';
    const rate = recipientRole === 'vice' ? 2 : 5;
    const fee = Math.ceil(amount * rate / 100);
    const recipientAmount = recipientRole === 'member' ? amount : amount + fee;
    return {
      recipientId: recipient,
      recipientRole,
      amountHundredths: amount,
      debitHundredths: amount + fee,
      recipientHundredths: recipientAmount,
      feeHundredths: fee,
    };
  }

  const playerCommands = {
    orderCard: { field: 'dealerId', run: orderCard },
    claimFruit: { run: (playerId, _value, at) => claimFruit(playerId, at) },
    startMine: { field: 'tier', run: startMine },
    applyGuild: { run: (playerId, _value, at) => applyGuild(playerId, 'president', null, at) },
    applyVice: { field: 'presidentId', run: (playerId, presidentId, at) => applyGuild(playerId, 'vice', id(presidentId), at) },
    orderDealerStock: { field: 'quantity', run: orderStock },
  };

  function executeOnce(playerId, body, at) {
    if (!Object.hasOwn(playerCommands, body.action)) error(400, 'BUSINESS_BAD_ACTION', '请选择有效的试玩操作。');
    if (typeof body.requestId !== 'string' || !REQUEST_PATTERN.test(body.requestId)) {
      error(400, 'BUSINESS_BAD_REQUEST_ID', '请提供有效的操作编号。');
    }
    const { field, run } = playerCommands[body.action];
    const value = field ? body[field] : null;
    const command = JSON.stringify([body.action, value]);
    const prior = db.prepare('SELECT command FROM business_commands WHERE player_id = ? AND request_id = ?')
      .get(playerId, body.requestId);
    if (prior) {
      if (prior.command !== command) error(409, 'REQUEST_CONFLICT', '请用新的编号提交不同的操作。');
      return;
    }
    run(playerId, value, at);
    db.prepare('INSERT INTO business_commands VALUES (?, ?, ?)').run(playerId, body.requestId, command);
  }

  function refundCard(orderId, at) {
    const card = db.prepare('SELECT * FROM business_cards WHERE order_id = ?').get(id(orderId));
    if (!card) error(404, 'CARD_NOT_FOUND', '未找到这个试玩卡单。');
    if (card.refunded_at !== null) return;
    db.prepare('UPDATE business_cards SET refunded_at = ? WHERE order_id = ?').run(at, card.order_id);
    if (card.dealer_id) db.prepare('UPDATE business_dealers SET stock = stock + 1 WHERE player_id = ?').run(card.dealer_id);

    const credits = db.prepare(`
      SELECT player_id, SUM(delta) AS delta FROM business_ledger
      WHERE reference_id = ? AND kind IN ('pet_reward', 'referral_direct', 'referral_indirect')
      GROUP BY player_id
    `).all(card.order_id);
    for (const credit of credits) addLedger(credit.player_id, 'cardHundredths', -credit.delta, 'card_refund', card.order_id, at);

    const parentId = card.direct_referrer_id;
    if (!parentId) return;
    const claims = activeFruits.all(parentId);
    const allowed = Math.floor(qualified.get(parentId).count / 3);
    for (const claim of claims.slice(0, Math.max(0, claims.length - allowed))) {
      db.prepare('UPDATE business_fruits SET reversed_at = ? WHERE claim_id = ?').run(at, claim.claim_id);
      addLedger(parentId, 'cardHundredths', -1500, 'fruit_reversal', claim.claim_id, at);
    }
  }

  function reviewDecision(value) {
    if (value === 'approve') return 'approved';
    if (value === 'reject') return 'rejected';
    return error(400, 'REVIEW_BAD_DECISION', '请选择通过或驳回。');
  }

  function reviewGuild(applicationId, decision, at) {
    const status = reviewDecision(decision);
    const guild = db.prepare('SELECT * FROM business_guild WHERE application_id = ?').get(id(applicationId));
    if (!guild) error(404, 'GUILD_APPLICATION_NOT_FOUND', '未找到这个工会申请。');
    if (guild.status === status) return;
    if (guild.status !== 'pending') error(409, 'ALREADY_REVIEWED', '这个申请已经审核。');
    db.prepare('UPDATE business_guild SET status = ?, reviewed_at = ? WHERE application_id = ?').run(status, at, guild.application_id);
    if (status === 'approved') {
      db.prepare('INSERT INTO business_dealers(player_id, level, president_id) VALUES (?, ?, ?)')
        .run(guild.player_id, guild.role === 'president' ? 1 : 2, guild.president_id);
    } else {
      changeGems(guild.player_id, guild.pledge, 'guild_release', guild.application_id, at);
    }
  }

  function reviewStock(orderId, decision, at) {
    const status = reviewDecision(decision);
    const order = db.prepare('SELECT * FROM business_stock_orders WHERE order_id = ?').get(id(orderId));
    if (!order) error(404, 'STOCK_ORDER_NOT_FOUND', '未找到这个进货单。');
    if (order.status === status) return;
    if (order.status !== 'pending') error(409, 'ALREADY_REVIEWED', '这个订单已经审核。');
    if (status === 'approved') {
      if (order.supplier_id && !db.prepare(`
        UPDATE business_dealers SET stock = stock - ? WHERE player_id = ? AND stock >= ?
      `).run(order.quantity, order.supplier_id, order.quantity).changes) {
        error(409, 'DEALER_STOCK_EMPTY', '上级卡商库存不足，可补货后再次审核。');
      }
      db.prepare('UPDATE business_dealers SET stock = stock + ? WHERE player_id = ?').run(order.quantity, order.player_id);
    }
    db.prepare('UPDATE business_stock_orders SET status = ?, reviewed_at = ? WHERE order_id = ?').run(status, at, order.order_id);
  }

  function adminState() {
    const statistics = db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM business_identities) AS verifiedPlayers,
        (SELECT COUNT(*) FROM business_cards WHERE refunded_at IS NULL) AS paidOrders,
        (SELECT COUNT(*) FROM business_cards WHERE refunded_at IS NOT NULL) AS refundedOrders,
        (SELECT COUNT(*) FROM business_mines WHERE elapsed_days < 31) AS activeMines,
        (SELECT COUNT(*) FROM business_guild WHERE status = 'pending') AS pendingGuild,
        (SELECT COUNT(*) FROM business_stock_orders WHERE status = 'pending') AS pendingStock
    `).get();
    const adminPlayers = db.prepare(`
      SELECT player.id AS playerId, player.balance, identity.player_id IS NOT NULL AS verified, referral.parent_id AS referrerId
      FROM players AS player LEFT JOIN business_identities AS identity ON identity.player_id = player.id
      LEFT JOIN business_referrals AS referral ON referral.player_id = player.id ORDER BY player.rowid DESC LIMIT 100
    `).all();
    return {
      stats: statistics,
      players: adminPlayers.map((row) => ({ ...row, verified: Boolean(row.verified) })),
      orders: db.prepare('SELECT * FROM business_cards ORDER BY rowid DESC LIMIT 100').all().map(cardRow),
      mines: db.prepare('SELECT * FROM business_mines ORDER BY rowid DESC LIMIT 100').all().map(mineRow),
      guildApplications: db.prepare('SELECT * FROM business_guild ORDER BY rowid DESC LIMIT 100').all().map(guildRow),
      stockOrders: db.prepare('SELECT * FROM business_stock_orders ORDER BY rowid DESC LIMIT 100').all().map(stockRow),
      dealers: db.prepare('SELECT * FROM business_dealers ORDER BY rowid DESC LIMIT 100').all().map(dealerRow),
      ledger: adminLedger.all().map(ledgerRow),
    };
  }

  return {
    playerState(token) {
      return transaction((at) => {
        const player = requirePlayer(token);
        settlePlayer(player.id, at);
        return playerState(requirePlayer(token));
      });
    },
    playerAction(token, body) {
      return transaction((at) => {
        const player = requirePlayer(token);
        settlePlayer(player.id, at);
        if (body.action === 'verify') verify(player.id, body, at);
        else if (body.action === 'bindReferrer') bindReferrer(player.id, body.referrerId, at);
        else if (body.action === 'giftQuote') return { ...playerState(requirePlayer(token)), giftQuote: giftQuote(player.id, body) };
        else executeOnce(player.id, body, at);
        return playerState(requirePlayer(token));
      });
    },
    adminState() {
      return transaction((at) => {
        settleAll(at);
        return adminState();
      });
    },
    adminAction(body) {
      return transaction((at) => {
        settleAll(at);
        if (body.action === 'refundCard') refundCard(body.orderId, at);
        else if (body.action === 'reviewGuild') reviewGuild(body.applicationId, body.decision, at);
        else if (body.action === 'reviewStock') reviewStock(body.orderId, body.decision, at);
        else error(400, 'BUSINESS_BAD_ACTION', '请选择有效的后台操作。');
        return adminState();
      });
    },
    close() {
      if (!injectedDatabase) db.close();
    },
  };
}
