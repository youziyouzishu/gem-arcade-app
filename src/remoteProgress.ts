import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import type { GameId, GameMode, settleRound } from './games';
import type { Progress } from './progress';
import type { BusinessCommand, BusinessState } from './business';

const configuredUrl = process.env.EXPO_PUBLIC_API_URL?.trim();
const endpoint = configuredUrl === '/'
  ? (Platform.OS === 'web' ? '' : undefined)
  : configuredUrl?.replace(/\/+$/, '') || undefined;

export const remotePlayEnabled = endpoint !== undefined;

export const allGamesEnabled: Record<GameId, boolean> = {
  escape: true,
  guardian: true,
  gold: true,
  boxes: true,
};

export type TrialRound = {
  requestId: string;
  gameId: GameId;
  mode: GameMode;
  choices: readonly number[];
  stake: number;
};

export type RoundResult = ReturnType<typeof settleRound>;

export type SharedRound = {
  id: string;
  gameId: GameId;
  mode: GameMode;
  status: 'open' | 'settled';
  opensAt: number;
  closesAt: number;
  serverTime: number;
  roomTotals: Record<number, number>;
  entry: { choiceId: number; stake: number } | null;
  result: { winningChoices: number[]; payout: number; refunded: boolean; won: boolean } | null;
  stats: { counts: number[]; recentWinners: number[] } | null;
};

type RemoteProgress = {
  progress: Progress;
  enabledGames: Record<GameId, boolean>;
};

type RemoteSession = RemoteProgress & { token: string };

const tokenStorageKey = `gem-arcade/remote-player/v1/${endpoint ?? ''}`;
const timeoutMs = 9000;

export class TrialServiceError extends Error {
  constructor(message: string, readonly code: string, readonly retryable: boolean) {
    super(message);
  }
}

async function request<ResponseBody>(path: string, token?: string, body?: object): Promise<ResponseBody> {
  if (endpoint === undefined) throw new TrialServiceError('试玩服务未配置。', 'NOT_CONFIGURED', false);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body) headers['Content-Type'] = 'application/json';

    const response = await fetch(`${endpoint}/api/player/${path}`, {
      method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined,
      headers,
      signal: controller.signal,
    });
    const data = await response.json();
    if (!response.ok) {
      throw new TrialServiceError(data.error ?? '试玩服务请求失败。', data.code ?? 'REQUEST_FAILED', response.status >= 500);
    }
    return data as ResponseBody;
  } catch (error) {
    if (error instanceof TrialServiceError) throw error;
    throw new TrialServiceError('暂时连不上试玩服务，请重试。', 'CONNECTION_FAILED', true);
  } finally {
    clearTimeout(timeout);
  }
}

export async function connectPlayer(): Promise<RemoteSession> {
  const token = await AsyncStorage.getItem(tokenStorageKey);
  if (token) {
    try {
      return { token, ...await fetchProgress(token) };
    } catch (error) {
      if (!(error instanceof TrialServiceError) || error.code !== 'SESSION_INVALID') throw error;
    }
  }

  const session = await request<RemoteSession>('session', undefined, {});
  await AsyncStorage.setItem(tokenStorageKey, session.token);
  return session;
}

export function fetchProgress(token: string) {
  return request<RemoteProgress>('progress', token);
}

export function playRemoteRound(token: string, round: TrialRound) {
  return request<RemoteProgress & { result: RoundResult }>('rounds', token, round);
}

export function refillRemoteBalance(token: string) {
  return request<RemoteProgress>('refill', token, {});
}

export function fetchSharedRound(token: string, gameId: GameId, mode: GameMode) {
  return request<RemoteProgress & { round: SharedRound }>(`shared/current?gameId=${gameId}&mode=${mode}`, token);
}

export function submitSharedEntry(token: string, roundId: string, choiceId: number, stake: number, requestId: string) {
  return request<RemoteProgress & { round: SharedRound }>('shared/enter', token, { roundId, choiceId, stake, requestId });
}

export function fetchSharedResult(token: string, roundId: string) {
  return request<RemoteProgress & { round: SharedRound }>(`shared/result?roundId=${encodeURIComponent(roundId)}`, token);
}

export function fetchBusiness(token: string) {
  return request<BusinessState>('business', token);
}

export function sendBusinessCommand(token: string, command: BusinessCommand) {
  return request<BusinessState>('business', token, command);
}
