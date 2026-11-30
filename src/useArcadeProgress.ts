import { useCallback, useEffect, useRef, useState } from 'react';
import { settleRound } from './games';
import { addRound, loadProgress, newProgress, saveProgress, startingBalance, type Progress } from './progress';
import {
  allGamesEnabled,
  connectPlayer,
  fetchProgress,
  playRemoteRound,
  refillRemoteBalance,
  remotePlayEnabled,
  TrialServiceError,
  type TrialRound,
} from './remoteProgress';

export function useArcadeProgress() {
  const [progress, setProgress] = useState<Progress | null>(null);
  const [enabledGames, setEnabledGames] = useState(allGamesEnabled);
  const [loadError, setLoadError] = useState('');
  const [status, setStatus] = useState('');
  const [retryCount, setRetryCount] = useState(0);
  const current = useRef<Progress | null>(null);
  const token = useRef('');
  const revision = useRef(0);
  const writes = useRef<Promise<void>>(Promise.resolve());
  const mutationPending = useRef(false);

  const applyProgress = useCallback((next: Progress) => {
    revision.current += 1;
    current.current = next;
    setProgress(next);
  }, []);

  useEffect(() => {
    let active = true;

    async function restore() {
      if (remotePlayEnabled) {
        try {
          const session = await connectPlayer();
          if (!active) return;
          token.current = session.token;
          setEnabledGames(session.enabledGames);
          applyProgress(session.progress);
        } catch {
          if (active) setLoadError('暂时连不上试玩服务。');
        }
        return;
      }

      let loaded = newProgress;
      try {
        loaded = await loadProgress();
      } catch {
        if (active) setStatus('无法读取本地进度。你可以继续试玩。');
      }
      if (active) applyProgress(loaded);
    }

    void restore();
    return () => { active = false; };
  }, [applyProgress, retryCount]);

  const refresh = useCallback(async () => {
    if (!token.current || mutationPending.current) return;
    const before = revision.current;
    try {
      const loaded = await fetchProgress(token.current);
      if (revision.current !== before || mutationPending.current) return;
      setEnabledGames(loaded.enabledGames);
      applyProgress(loaded.progress);
    } catch {
      // Keep the last known balance when a background refresh fails.
    }
  }, [applyProgress]);

  function saveLocal(next: Progress) {
    applyProgress(next);
    writes.current = writes.current
      .then(() => saveProgress(next))
      .then(() => setStatus(''), () => setStatus('无法保存本地进度。你可以继续试玩。'));
  }

  function requireReconnect() {
    token.current = '';
    current.current = null;
    revision.current += 1;
    setProgress(null);
    setLoadError('试玩账号连接已失效。请重新连接。');
  }

  async function play(round: TrialRound) {
    if (!remotePlayEnabled) {
      const result = settleRound(round.gameId, round.mode, round.choices, round.stake);
      const next = current.current && addRound(current.current, {
        gameId: round.gameId,
        mode: round.mode,
        stake: round.stake,
        payout: result.payout,
        won: result.won,
      });
      if (!next) throw new TrialServiceError('试玩宝石不足。', 'LOW_BALANCE', false);
      saveLocal(next);
      return result;
    }

    if (mutationPending.current) {
      throw new TrialServiceError('试玩服务正在处理上一笔操作。请稍后再试。', 'BUSY', false);
    }
    mutationPending.current = true;
    let needsRefresh = false;
    try {
      const roundResponse = await playRemoteRound(token.current, round);
      setEnabledGames(roundResponse.enabledGames);
      applyProgress(roundResponse.progress);
      setStatus('');
      return roundResponse.result;
    } catch (error) {
      if (error instanceof TrialServiceError) {
        if (error.code === 'GAME_PAUSED') {
          setEnabledGames((currentGames) => ({ ...currentGames, [round.gameId]: false }));
        } else if (error.code === 'SESSION_INVALID') {
          requireReconnect();
        }
        needsRefresh = error.code === 'LOW_BALANCE';
      }
      throw error;
    } finally {
      mutationPending.current = false;
      if (needsRefresh) void refresh();
    }
  }

  async function refill() {
    const activeProgress = current.current;
    if (activeProgress?.balance !== 0 || mutationPending.current) return;
    if (!remotePlayEnabled) {
      saveLocal({ ...activeProgress, balance: startingBalance });
      return;
    }

    mutationPending.current = true;
    try {
      const loaded = await refillRemoteBalance(token.current);
      setEnabledGames(loaded.enabledGames);
      applyProgress(loaded.progress);
      setStatus('');
    } catch (error) {
      if (error instanceof TrialServiceError && error.code === 'SESSION_INVALID') {
        requireReconnect();
      } else {
        setStatus('未能领取试玩宝石，请重试。');
      }
    } finally {
      mutationPending.current = false;
    }
  }

  function retry() {
    setLoadError('');
    setRetryCount((count) => count + 1);
  }

  return { progress, enabledGames, loadError, status, retry, play, refill, refresh };
}
