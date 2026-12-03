import { drawRoundWinningChoices, games, getAllowedStakes, getChoices } from '../src/games.ts';

const roundLength = 60_000;
const sharedGames = ['escape', 'guardian', 'gold'];
const requestIdPattern = /^[A-Za-z0-9._:-]{1,128}$/;

function payoutsFor(entries, winningChoices) {
  const winners = new Set(winningChoices);
  const winningEntries = entries.filter(entry => winners.has(entry.choice_id));
  if (winningEntries.length === 0) {
    return {
      refunded: entries.length > 0,
      payouts: new Map(entries.map(entry => [entry.id, entry.stake])),
    };
  }

  const winningTotal = winningEntries.reduce((total, entry) => total + BigInt(entry.stake), 0n);
  const pool = entries.reduce((total, entry) => total + BigInt(entry.stake), 0n) - winningTotal;
  const shares = winningEntries.map(entry => {
    const numerator = BigInt(entry.stake) * pool;
    return { entry, amount: numerator / winningTotal, remainder: numerator % winningTotal };
  });
  shares.sort((left, right) => {
    if (left.remainder === right.remainder) return left.entry.id - right.entry.id;
    return left.remainder > right.remainder ? -1 : 1;
  });

  // Give leftover whole gems to the largest fractional shares, breaking ties by entry order.
  const leftOver = Number(pool - shares.reduce((total, share) => total + share.amount, 0n));
  const payouts = new Map(shares.map(({ entry, amount }, index) => [
    entry.id,
    entry.stake + Number(amount) + Number(index < leftOver),
  ]));
  return { refunded: false, payouts };
}

export function createSharedRounds(db, { ApiError, isEnabled, recordResult, random }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS shared_rounds (
      id TEXT PRIMARY KEY,
      game_id TEXT NOT NULL REFERENCES game_settings(game_id),
      mode TEXT NOT NULL CHECK (mode IN ('normal', 'hard')),
      opens_at INTEGER NOT NULL,
      closes_at INTEGER NOT NULL CHECK (closes_at > opens_at),
      settled_at INTEGER,
      winning_choices TEXT,
      refunded INTEGER NOT NULL DEFAULT 0 CHECK (refunded IN (0, 1)),
      UNIQUE (game_id, mode, opens_at)
    ) STRICT;

    CREATE INDEX IF NOT EXISTS shared_rounds_due
    ON shared_rounds(closes_at) WHERE settled_at IS NULL;

    CREATE TABLE IF NOT EXISTS shared_entries (
      id INTEGER PRIMARY KEY,
      round_id TEXT NOT NULL REFERENCES shared_rounds(id),
      player_id TEXT NOT NULL REFERENCES players(id),
      request_id TEXT NOT NULL,
      choice_id INTEGER NOT NULL CHECK (choice_id >= 0),
      stake INTEGER NOT NULL CHECK (stake > 0),
      payout INTEGER CHECK (payout >= 0),
      UNIQUE (round_id, player_id),
      UNIQUE (player_id, request_id)
    ) STRICT;
  `);

  const insertRound = db.prepare(`
    INSERT INTO shared_rounds(id, game_id, mode, opens_at, closes_at)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING
  `);
  const findRound = db.prepare('SELECT * FROM shared_rounds WHERE id = ?');
  const findDue = db.prepare(`
    SELECT * FROM shared_rounds WHERE settled_at IS NULL AND closes_at <= ? ORDER BY closes_at, id
  `);
  const settleRound = db.prepare(`
    UPDATE shared_rounds SET settled_at = ?, winning_choices = ?, refunded = ? WHERE id = ?
  `);
  const goldHistory = db.prepare(`
    SELECT winning_choices FROM shared_rounds
    WHERE game_id = 'gold' AND mode = ? AND settled_at IS NOT NULL
    ORDER BY opens_at DESC LIMIT 100
  `);
  const findEntries = db.prepare('SELECT * FROM shared_entries WHERE round_id = ? ORDER BY id');
  const findEntry = db.prepare('SELECT * FROM shared_entries WHERE round_id = ? AND player_id = ?');
  const findRequest = db.prepare('SELECT * FROM shared_entries WHERE player_id = ? AND request_id = ?');
  const insertEntry = db.prepare(`
    INSERT INTO shared_entries(round_id, player_id, request_id, choice_id, stake) VALUES (?, ?, ?, ?, ?)
  `);
  const updatePayout = db.prepare('UPDATE shared_entries SET payout = ? WHERE id = ?');
  const totalsByChoice = db.prepare(`
    SELECT choice_id, SUM(stake) AS total FROM shared_entries WHERE round_id = ? GROUP BY choice_id
  `);
  const pendingEntry = db.prepare(`
    SELECT 1 FROM shared_entries WHERE player_id = ? AND payout IS NULL LIMIT 1
  `);
  const debit = db.prepare('UPDATE players SET balance = balance - ? WHERE id = ?');

  function settleDue(time) {
    for (const round of findDue.all(time)) {
      const entries = findEntries.all(round.id);
      const winningChoices = drawRoundWinningChoices(round.game_id, round.mode, random);
      const { refunded, payouts } = payoutsFor(entries, winningChoices);
      const winners = new Set(winningChoices);

      for (const entry of entries) {
        const payout = payouts.get(entry.id) ?? 0;
        const won = winners.has(entry.choice_id);
        const message = refunded ? '本轮无人胜出，已退回投入。'
          : won ? '本轮胜出，奖池已结算。' : '所选位置本轮未胜出。';
        recordResult(round, entry, { payout, won, refunded, winningChoices, message });
        updatePayout.run(payout, entry.id);
      }
      settleRound.run(time, JSON.stringify(winningChoices), Number(refunded), round.id);
    }
  }

  function openRound(gameId, mode, time) {
    const opensAt = Math.floor(time / roundLength) * roundLength;
    const id = `${gameId}:${mode}:${opensAt}`;
    insertRound.run(id, gameId, mode, opensAt, opensAt + roundLength);
    return id;
  }

  function tick(time) {
    settleDue(time);
    for (const gameId of sharedGames) {
      for (const mode of games[gameId].modes) openRound(gameId, mode, time);
    }
  }

  function view(round, playerId, time) {
    const choices = getChoices(round.game_id, round.mode);
    const roomTotals = Object.fromEntries(choices.map((_, id) => [id, 0]));
    for (const { choice_id, total } of totalsByChoice.all(round.id)) roomTotals[choice_id] = total;

    const entry = findEntry.get(round.id, playerId);
    const settled = round.settled_at !== null;
    let result = null;
    if (settled) {
      const winningChoices = JSON.parse(round.winning_choices);
      result = {
        winningChoices,
        payout: entry?.payout ?? 0,
        refunded: Boolean(round.refunded),
        won: Boolean(entry && winningChoices.includes(entry.choice_id)),
      };
    }

    let stats = null;
    if (round.game_id === 'gold') {
      const allWinners = goldHistory.all(round.mode).map(row => JSON.parse(row.winning_choices)[0]);
      const counts = choices.map(() => 0);
      for (const choice of allWinners) counts[choice] += 1;
      stats = { counts, recentWinners: allWinners.slice(0, 10) };
    }

    return {
      id: round.id,
      gameId: round.game_id,
      mode: round.mode,
      status: settled ? 'settled' : 'open',
      opensAt: round.opens_at,
      closesAt: round.closes_at,
      serverTime: time,
      roomTotals,
      entry: entry ? { choiceId: entry.choice_id, stake: entry.stake } : null,
      result,
      stats,
    };
  }

  function requireRound(id) {
    if (typeof id !== 'string' || id.length > 80) {
      throw new ApiError(400, 'BAD_REQUEST', '轮次编号格式有误。');
    }
    const round = findRound.get(id);
    if (!round) throw new ApiError(404, 'ROUND_NOT_FOUND', '找不到这个轮次。');
    return round;
  }

  return {
    tick,
    settleDue,
    hasPendingEntry(playerId) {
      return Boolean(pendingEntry.get(playerId));
    },
    current(gameId, mode, playerId, time) {
      if (!sharedGames.includes(gameId) || !games[gameId].modes.includes(mode)) {
        throw new ApiError(400, 'BAD_REQUEST', '这个游戏或模式没有公共轮次。');
      }
      return view(findRound.get(openRound(gameId, mode, time)), playerId, time);
    },
    enter(roundId, player, { requestId, choiceId, stake }, time) {
      const round = requireRound(roundId);
      const choiceCount = getChoices(round.game_id, round.mode).length;
      if (typeof requestId !== 'string' || !requestIdPattern.test(requestId) ||
          !Number.isSafeInteger(choiceId) || choiceId < 0 || choiceId >= choiceCount ||
          !getAllowedStakes(round.game_id).includes(stake)) {
        throw new ApiError(400, 'BAD_REQUEST', '请选择有效的位置和投入档位。');
      }

      const previous = findRequest.get(player.id, requestId);
      if (previous) {
        if (previous.round_id !== roundId || previous.choice_id !== choiceId || previous.stake !== stake) {
          throw new ApiError(409, 'REQUEST_CONFLICT', '请用新的编号提交不同的选择。');
        }
        return view(round, player.id, time);
      }
      if (round.closes_at <= time || round.settled_at !== null) {
        throw new ApiError(409, 'ROUND_CLOSED', '本轮已截止，请参加下一轮。');
      }
      if (time < round.opens_at) throw new ApiError(409, 'ROUND_NOT_OPEN', '本轮尚未开始。');
      if (!isEnabled(round.game_id)) throw new ApiError(409, 'GAME_PAUSED', '这个游戏暂时停止接受投入。');
      if (findEntry.get(roundId, player.id)) {
        throw new ApiError(409, 'ALREADY_ENTERED', '你已经参加了本轮。');
      }
      if (stake > player.balance) throw new ApiError(409, 'LOW_BALANCE', '试玩宝石不足。');

      insertEntry.run(roundId, player.id, requestId, choiceId, stake);
      debit.run(stake, player.id);
      return view(round, player.id, time);
    },
    result(roundId, playerId, time) {
      return view(requireRound(roundId), playerId, time);
    },
  };
}
