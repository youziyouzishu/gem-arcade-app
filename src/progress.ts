import AsyncStorage from '@react-native-async-storage/async-storage';
import { games, startingBalance, type GameId, type GameMode } from './games';

export { startingBalance };

const storageKey = 'gem-arcade/progress/v1';
const historyLimit = 50;

export type RoundSummary = {
  gameId: GameId;
  mode: GameMode;
  stake: number;
  payout: number;
  won: boolean;
};

export type PlayedRound = RoundSummary & { id: number; playedAt: number };

export type Progress = {
  balance: number;
  rounds: PlayedRound[];
  nextRoundId: number;
};

export const newProgress: Progress = {
  balance: startingBalance,
  rounds: [],
  nextRoundId: 1,
};

function isWholeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isStoredRound(value: unknown): value is PlayedRound {
  if (typeof value !== 'object' || value === null) return false;

  const round = value as Partial<PlayedRound>;
  return isWholeNumber(round.id)
    && isWholeNumber(round.playedAt)
    && round.playedAt <= 8.64e15
    && isWholeNumber(round.stake)
    && round.stake > 0
    && isWholeNumber(round.payout)
    && typeof round.won === 'boolean'
    && typeof round.gameId === 'string'
    && Object.hasOwn(games, round.gameId)
    && (round.mode === 'normal' || round.mode === 'hard')
    && games[round.gameId].modes.includes(round.mode);
}

export async function loadProgress(): Promise<Progress> {
  const saved = await AsyncStorage.getItem(storageKey);
  if (saved === null) return newProgress;

  const progress: unknown = JSON.parse(saved);
  if (typeof progress !== 'object' || progress === null) throw new Error('Invalid local progress');

  const { balance, rounds, nextRoundId } = progress as Partial<Progress>;
  if (!isWholeNumber(balance) || !isWholeNumber(nextRoundId) || nextRoundId < 1 || !Array.isArray(rounds)) {
    throw new Error('Invalid local progress');
  }

  const validRounds = rounds.filter(isStoredRound).slice(0, historyLimit);
  const lastId = Math.max(0, ...validRounds.map((round) => round.id));
  return { balance, rounds: validRounds, nextRoundId: Math.max(lastId + 1, nextRoundId) };
}

export function saveProgress(progress: Progress) {
  return AsyncStorage.setItem(storageKey, JSON.stringify(progress));
}

export function addRound(progress: Progress, round: RoundSummary): Progress | null {
  const balance = progress.balance - round.stake + round.payout;
  if (round.stake > progress.balance || !isWholeNumber(balance)) return null;

  const played: PlayedRound = {
    ...round,
    id: progress.nextRoundId,
    playedAt: Date.now(),
  };
  return {
    balance,
    rounds: [played, ...progress.rounds].slice(0, historyLimit),
    nextRoundId: progress.nextRoundId + 1,
  };
}
