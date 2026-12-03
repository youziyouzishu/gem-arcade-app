import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { games, settleRound, startingBalance } from '../src/games.ts';
import { createSharedRounds } from './shared-rounds.mjs';

const historyLimit = 50;
const randomRange = 2 ** 32;
const secureRandom = () => randomInt(randomRange) / randomRange;

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}

export function isGameId(value) {
  return typeof value === 'string' && Object.hasOwn(games, value);
}

function roundSummary(row) {
  return {
    id: row.id,
    playedAt: row.played_at,
    gameId: row.game_id,
    mode: row.mode,
    stake: row.stake,
    payout: row.payout,
    won: Boolean(row.won),
  };
}

function validateRound({ requestId, gameId, mode, choices, stake }) {
  if (
    typeof requestId !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(requestId)
    || !isGameId(gameId) || !games[gameId].modes.includes(mode)
    || !Array.isArray(choices) || choices.length > 30 || !choices.every(Number.isSafeInteger)
    || !Number.isSafeInteger(stake) || stake < 1
  ) {
    throw new ApiError(400, 'BAD_REQUEST', '对局请求格式有误。');
  }
  return { requestId, gameId, mode, choices: [...choices].sort((left, right) => left - right), stake };
}

export function openStore(databasePath, { clock = Date.now, random = secureRandom } = {}) {
  if (databasePath !== ':memory:') mkdirSync(dirname(databasePath), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(databasePath);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;

    CREATE TABLE IF NOT EXISTS players (
      id TEXT PRIMARY KEY,
      token_digest TEXT NOT NULL UNIQUE,
      balance INTEGER NOT NULL CHECK (balance >= 0),
      next_round_id INTEGER NOT NULL DEFAULT 1 CHECK (next_round_id > 0)
    ) STRICT;

    CREATE TABLE IF NOT EXISTS game_settings (
      game_id TEXT PRIMARY KEY,
      enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1))
    ) STRICT;

    CREATE TABLE IF NOT EXISTS rounds (
      id INTEGER PRIMARY KEY,
      player_id TEXT NOT NULL REFERENCES players(id),
      player_round_id INTEGER NOT NULL,
      request_id TEXT NOT NULL,
      command TEXT NOT NULL,
      game_id TEXT NOT NULL REFERENCES game_settings(game_id),
      mode TEXT NOT NULL,
      played_at INTEGER NOT NULL,
      stake INTEGER NOT NULL CHECK (stake > 0),
      payout INTEGER NOT NULL CHECK (payout >= 0),
      won INTEGER NOT NULL CHECK (won IN (0, 1)),
      result TEXT NOT NULL,
      UNIQUE (player_id, player_round_id),
      UNIQUE (player_id, request_id)
    ) STRICT;
  `);

  const seedGame = db.prepare('INSERT OR IGNORE INTO game_settings(game_id) VALUES (?)');
  for (const gameId of Object.keys(games)) seedGame.run(gameId);

  const insertPlayer = db.prepare('INSERT INTO players(id, token_digest, balance) VALUES (?, ?, ?)');
  const findPlayer = db.prepare('SELECT id, balance, next_round_id FROM players WHERE token_digest = ?');
  const findPlayerById = db.prepare('SELECT id, balance, next_round_id FROM players WHERE id = ?');
  const refillPlayer = db.prepare('UPDATE players SET balance = ? WHERE id = ? AND balance = 0');
  const updateBalance = db.prepare('UPDATE players SET balance = ?, next_round_id = ? WHERE id = ?');
  const findReplay = db.prepare('SELECT command, result FROM rounds WHERE player_id = ? AND request_id = ?');
  const getSettings = db.prepare('SELECT game_id, enabled FROM game_settings');
  const getGame = db.prepare('SELECT enabled FROM game_settings WHERE game_id = ?');
  const setGame = db.prepare('UPDATE game_settings SET enabled = ? WHERE game_id = ?');
  const addRound = db.prepare(`
    INSERT INTO rounds(player_id, player_round_id, request_id, command, game_id, mode, played_at, stake, payout, won, result)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const playerHistory = db.prepare(`
    SELECT player_round_id AS id, played_at, game_id, mode, stake, payout, won
    FROM rounds WHERE player_id = ? ORDER BY player_round_id DESC LIMIT ?
  `);
  const adminHistory = db.prepare(`
    SELECT id, player_id, played_at, game_id, mode, stake, payout, won
    FROM rounds ORDER BY id DESC LIMIT ?
  `);
  const playerStats = db.prepare('SELECT COUNT(*) AS players, COALESCE(SUM(balance), 0) AS gemsInPlay FROM players');
  const roundStats = db.prepare('SELECT COUNT(*) AS rounds FROM rounds');
  const sharedRounds = createSharedRounds(db, {
    ApiError,
    isEnabled: gameId => Boolean(getGame.get(gameId).enabled),
    recordResult(round, entry, result) {
      const player = findPlayerById.get(entry.player_id);
      const balance = player.balance + result.payout;
      const nextRoundId = player.next_round_id + 1;
      if (!Number.isSafeInteger(balance) || !Number.isSafeInteger(nextRoundId)) {
        throw new ApiError(409, 'LIMIT_REACHED', '已达到试玩记录或宝石上限。');
      }
      const command = JSON.stringify({ roundId: round.id, choiceId: entry.choice_id, stake: entry.stake });
      addRound.run(
        player.id, player.next_round_id, `shared/${entry.request_id}`, command, round.game_id, round.mode,
        round.closes_at, entry.stake, result.payout, Number(result.won), JSON.stringify(result),
      );
      updateBalance.run(balance, nextRoundId, player.id);
    },
    random,
  });

  function transaction(operation, write = true) {
    db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
    try {
      const value = operation();
      db.exec('COMMIT');
      return value;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function requirePlayer(token) {
    const player = token && findPlayer.get(digest(token));
    if (!player) throw new ApiError(401, 'SESSION_INVALID', '试玩会话已失效。');
    return player;
  }

  function enabledGames() {
    return Object.fromEntries(getSettings.all().map(({ game_id, enabled }) => [game_id, Boolean(enabled)]));
  }

  function playerState(player) {
    return {
      progress: {
        balance: player.balance,
        nextRoundId: player.next_round_id,
        rounds: playerHistory.all(player.id, historyLimit).map(roundSummary),
      },
      enabledGames: enabledGames(),
    };
  }

  function withSharedRound(token, operation) {
    return transaction(() => {
      const { id } = requirePlayer(token);
      const time = clock();
      sharedRounds.settleDue(time);
      const round = operation(id, time);
      return { round, ...playerState(findPlayerById.get(id)) };
    });
  }

  return {
    get database() {
      return db;
    },
    createPlayer() {
      const token = randomBytes(32).toString('base64url');
      return transaction(() => {
        insertPlayer.run(randomUUID(), digest(token), startingBalance);
        return { token, ...playerState(requirePlayer(token)) };
      });
    },
    playerProgress(token) {
      return transaction(() => {
        const { id } = requirePlayer(token);
        sharedRounds.settleDue(clock());
        return playerState(findPlayerById.get(id));
      });
    },
    playRound(token, body) {
      return transaction(() => {
        const { id } = requirePlayer(token);
        const time = clock();
        sharedRounds.settleDue(time);
        const player = findPlayerById.get(id);
        const { requestId, gameId, mode, choices, stake } = validateRound(body);
        const command = JSON.stringify({ gameId, mode, choices, stake });
        const replay = findReplay.get(player.id, requestId);
        if (replay) {
          if (replay.command !== command) throw new ApiError(409, 'REQUEST_CONFLICT', '请用新的编号提交不同的对局。');
          return { ...playerState(player), result: JSON.parse(replay.result) };
        }
        if (!getGame.get(gameId).enabled) throw new ApiError(409, 'GAME_PAUSED', '这个游戏暂时停止试玩。');
        if (stake > player.balance) throw new ApiError(409, 'LOW_BALANCE', '试玩宝石不足。');

        let result;
        try {
          result = settleRound(gameId, mode, choices, stake, random);
        } catch (error) {
          if (error instanceof RangeError) throw new ApiError(400, 'BAD_REQUEST', error.message);
          throw error;
        }
        const balance = player.balance - stake + result.payout;
        if (!Number.isSafeInteger(balance) || !Number.isSafeInteger(player.next_round_id + 1)) {
          throw new ApiError(409, 'LIMIT_REACHED', '已达到试玩记录或宝石上限。');
        }

        addRound.run(
          player.id, player.next_round_id, requestId, command, gameId, mode, time,
          stake, result.payout, Number(result.won), JSON.stringify(result),
        );
        updateBalance.run(balance, player.next_round_id + 1, player.id);
        return { ...playerState(requirePlayer(token)), result };
      });
    },
    tickSharedRounds() {
      return transaction(() => sharedRounds.tick(clock()));
    },
    currentSharedRound(token, gameId, mode) {
      return withSharedRound(token, (id, time) => sharedRounds.current(gameId, mode, id, time));
    },
    enterSharedRound(token, roundId, body) {
      return withSharedRound(token, (id, time) => sharedRounds.enter(roundId, findPlayerById.get(id), body, time));
    },
    sharedRoundResult(token, roundId) {
      return withSharedRound(token, (id, time) => sharedRounds.result(roundId, id, time));
    },
    refill(token) {
      return transaction(() => {
        const { id } = requirePlayer(token);
        sharedRounds.settleDue(clock());
        const player = findPlayerById.get(id);
        if (player.balance === 0 && sharedRounds.hasPendingEntry(id)) {
          throw new ApiError(409, 'ROUND_PENDING', '请等待当前轮次结算后再领取试玩宝石。');
        }
        refillPlayer.run(startingBalance, id);
        return playerState(findPlayerById.get(id));
      });
    },
    adminOverview() {
      return transaction(() => ({
        stats: { ...playerStats.get(), ...roundStats.get() },
        enabledGames: enabledGames(),
        rounds: adminHistory.all(historyLimit).map((row) => ({ ...roundSummary(row), playerId: row.player_id })),
      }), false);
    },
    updateGame(gameId, enabled) {
      if (!isGameId(gameId) || typeof enabled !== 'boolean') {
        throw new ApiError(400, 'BAD_REQUEST', '请选择有效的游戏和状态。');
      }
      return transaction(() => {
        setGame.run(Number(enabled), gameId);
        return { enabledGames: enabledGames() };
      });
    },
    close() {
      db.close();
    },
  };
}
