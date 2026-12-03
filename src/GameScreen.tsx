import { useEffect, useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { games, getAllowedStakes, getChoices, getGameRule, getMaxSelections, type GameId, type GameMode } from './games';
import { TrialServiceError, type RoundResult, type SharedRound, type TrialRound } from './remoteProgress';
import { art, colors, headingFont, requestId } from './theme';

type GameScreenProps = {
  gameId: GameId;
  balance: number;
  enabled: boolean;
  onBack: () => void;
  onSettle: (round: TrialRound) => Promise<RoundResult>;
  readSharedRound?: (gameId: GameId, mode: GameMode, roundId?: string) => Promise<SharedRound>;
  joinRound: (roundId: string, choiceId: number, stake: number, requestId: string) => Promise<SharedRound>;
};

const modeLabels: Record<GameMode, string> = { normal: '普通', hard: '困难' };

export function GameScreen(props: GameScreenProps) {
  return <GameRound key={props.gameId} {...props} />;
}

function GameRound({ gameId, balance, enabled, onBack, onSettle, readSharedRound, joinRound }: GameScreenProps) {
  const game = games[gameId];
  const stakes = getAllowedStakes(gameId);
  const required = getMaxSelections(gameId);
  const [mode, setMode] = useState<GameMode>('normal');
  const [picks, setPicks] = useState<number[]>([]);
  const [stake, setStake] = useState(stakes.includes(10) ? 10 : stakes[0]);
  const [instantResult, setInstantResult] = useState<RoundResult | null>(null);
  const [round, setRound] = useState<SharedRound | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [failure, setFailure] = useState('');
  const [roundLoadingFailed, setRoundLoadingFailed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [remaining, setRemaining] = useState(0);
  const roundRef = useRef<SharedRound | null>(null);
  const pending = useRef<{ command: TrialRound; roundId?: string } | null>(null);
  const busy = useRef(false);
  const settled = useRef(false);
  const clockDelta = useRef(0);

  function acceptRound(next: SharedRound) {
    const old = roundRef.current;
    if (old?.id !== next.id) {
      setPicks([]);
      if (pending.current?.roundId !== next.id) pending.current = null;
    }
    if (next.entry && pending.current?.roundId === next.id) pending.current = null;
    clockDelta.current = next.serverTime - Date.now();
    roundRef.current = next;
    setRound(next);
    setRemaining(Math.max(0, Math.ceil((next.closesAt - next.serverTime) / 1000)));
  }

  useEffect(() => {
    if (!readSharedRound) return;
    let active = true;
    let loading = false;

    async function poll() {
      const previous = roundRef.current;
      if (loading || busy.current || previous?.status === 'settled') return;
      loading = true;
      try {
        const pinnedRoundId = previous?.entry || pending.current?.roundId ? previous?.id : undefined;
        const next = await readSharedRound!(gameId, mode, pinnedRoundId);
        if (active && !busy.current && previous === roundRef.current) {
          acceptRound(next);
          setRoundLoadingFailed(false);
        }
      } catch {
        if (active && previous === roundRef.current) setRoundLoadingFailed(true);
      } finally {
        loading = false;
      }
    }

    void poll();
    const pollTimer = setInterval(() => { void poll(); }, 2000);
    const clockTimer = setInterval(() => {
      const live = roundRef.current;
      if (live) setRemaining(Math.max(0, Math.ceil((live.closesAt - Date.now() - clockDelta.current) / 1000)));
    }, 250);
    return () => {
      active = false;
      clearInterval(pollTimer);
      clearInterval(clockTimer);
    };
  }, [gameId, mode, readSharedRound, refreshKey]);

  const choices = getChoices(gameId, mode);
  const columns = gameId === 'boxes' ? 5 : choices.length === 8 ? 4 : choices.length === 6 ? 3 : 2;
  const rows = Array.from({ length: Math.ceil(choices.length / columns) }, (_, index) =>
    choices.slice(index * columns, (index + 1) * columns).map((_, col) => index * columns + col));
  const selected = round?.entry ? [round.entry.choiceId] : picks;
  const amount = round?.entry?.stake ?? stake;
  const outcome = round?.result ?? instantResult;
  const refund = round?.result?.refunded;
  const locked = Boolean(outcome || round?.entry || submitting || pending.current || !enabled);
  const canSubmit = !submitting && (Boolean(pending.current) || (
    enabled && !locked && selected.length === required && amount <= balance
    && (!readSharedRound || (round?.status === 'open' && remaining > 0))
  ));
  const resultText = refund ? '无人命中，本局投入已退回' : outcome?.won ? '本局胜出' : '本局未命中';

  function reset() {
    settled.current = false;
    pending.current = null;
    roundRef.current = null;
    setRound(null);
    setRemaining(0);
    setPicks([]);
    setFailure('');
    setInstantResult(null);
    setRoundLoadingFailed(false);
    setRefreshKey((value) => value + 1);
  }

  function chooseMode(next: GameMode) {
    if (next === mode || busy.current || pending.current || (round?.entry && !outcome)) return;
    setMode(next);
    reset();
  }

  function choose(index: number) {
    if (locked || busy.current) return;
    setFailure('');
    setPicks((old) => {
      if (old.includes(index)) return old.filter((id) => id !== index);
      if (required === 1) return [index];
      return old.length < required ? [...old, index] : old;
    });
  }

  async function submit() {
    if (!canSubmit || busy.current || settled.current) return;
    const attempt = pending.current ?? {
      command: { requestId: requestId(), gameId, mode, choices: [...selected], stake: amount },
      roundId: round?.id,
    };
    pending.current = attempt;
    busy.current = true;
    setSubmitting(true);
    setFailure('');
    try {
      if (attempt.roundId) {
        acceptRound(await joinRound(attempt.roundId, attempt.command.choices[0], attempt.command.stake, attempt.command.requestId));
      } else {
        setInstantResult(await onSettle(attempt.command));
        settled.current = true;
      }
      pending.current = null;
    } catch (error) {
      if (!(error instanceof TrialServiceError) || !error.retryable) pending.current = null;
      setFailure(error instanceof TrialServiceError ? error.message : '提交失败，请重试。');
    } finally {
      setSubmitting(false);
      busy.current = false;
    }
  }

  function buttonLabel() {
    if (submitting) return '提交中…';
    if (pending.current) return '重试提交';
    if (round?.entry) return '已入局，等待开奖';
    if (!enabled) return '暂停试玩';
    if (readSharedRound && !round) return '正在加载对局';
    if (readSharedRound && remaining === 0) return '等待下一局';
    if (selected.length !== required) return required === 1 ? '请选择一个位置' : `还需选择 ${required - selected.length} 个`;
    return readSharedRound ? '确认选择' : '揭晓本局';
  }

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" accessibilityLabel="返回游戏大厅" onPress={onBack} disabled={submitting} style={styles.back}>
          <Icon name="chevron-left" size={32} color={colors.ink} />
        </Pressable>
        <Text accessibilityRole="header" style={styles.title}>{game.name}</Text>
        <View style={styles.headerSpacer} />
      </View>
      <Image source={gameId === 'escape' ? art.round : art[gameId]} style={styles.hero} resizeMode="cover" />
      <View style={styles.controls}>
        {game.modes.length > 1 && (
          <View style={styles.modeBar} accessibilityRole="tablist">
            {game.modes.map((next) => (
              <Pressable
                key={next}
                accessibilityRole="tab"
                accessibilityState={{ selected: next === mode, disabled: submitting || Boolean(round?.entry && !outcome) }}
                onPress={() => chooseMode(next)}
                style={[styles.mode, next === mode && styles.modeActive]}
              >
                <Text style={[styles.modeLabel, next === mode && styles.modeLabelActive]}>{modeLabels[next]}</Text>
              </Pressable>
            ))}
          </View>
        )}
        {readSharedRound && !outcome && (
          <View style={styles.clock} accessible accessibilityLabel={`倒计时 ${remaining} 秒`}>
            <Text style={styles.clockLabel}>倒计时</Text>
            <Text style={styles.time}>{round ? remaining : '—'} <Text style={styles.seconds}>秒</Text></Text>
          </View>
        )}
        {gameId === 'boxes' && (
          <View style={styles.counter}>
            <Text style={styles.rule}>从 30 个盒子选 15 个，命中返还两倍投入。</Text>
            <Text style={styles.counterValue}>{selected.length}/15</Text>
          </View>
        )}
        <View style={styles.grid}>
          {rows.map((row) => (
            <View key={row[0]} style={styles.gridRow}>
              {row.map((index) => {
                const active = selected.includes(index);
                const winning = outcome?.winningChoices.includes(index);
                const label = gameId === 'gold' ? choices[index] : String(index + 1).padStart(2, '0');
                const disabled = locked || (required > 1 && !active && selected.length >= required);
                return (
                  <Pressable
                    key={index}
                    accessibilityRole={required === 1 ? 'radio' : 'checkbox'}
                    accessibilityLabel={label}
                    accessibilityState={{ checked: active, disabled }}
                    disabled={disabled}
                    onPress={() => choose(index)}
                    style={({ pressed }) => [styles.choice, gameId === 'boxes' && styles.smallChoice,
                      active && styles.choiceActive, winning && styles.choiceWinner, pressed && styles.pressed]}
                  >
                    <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.choiceLabel, active && styles.choiceLabelActive]}>{label}</Text>
                    {round && !outcome && <Text style={[styles.roomTotal, active && styles.choiceLabelActive]}>{round.roomTotals[index] ?? 0}</Text>}
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>
        {outcome ? (
          <View style={styles.result} accessibilityLiveRegion="polite">
            <Text style={styles.resultTitle}>{resultText}</Text>
            <Text style={styles.rule}>投入 {amount} 颗 · 返还 {outcome.payout} 颗</Text>
            <Pressable accessibilityRole="button" onPress={reset} style={styles.primary}>
              <Text style={styles.primaryLabel}>再来一局</Text>
            </Pressable>
          </View>
        ) : (
          <>
            <View style={styles.amount}>
              <Image source={art.gem} style={styles.gem} />
              <Text style={styles.amountText}>投入 <Text style={styles.amountNumber}>{amount}</Text> 试玩宝石</Text>
            </View>
            {!round?.entry && (
              <View style={styles.stakes}>
                {stakes.map((value) => (
                  <Pressable
                    key={value}
                    accessibilityRole="radio"
                    accessibilityLabel={`${value} 颗试玩宝石`}
                    accessibilityState={{ checked: value === amount, disabled: locked || value > balance }}
                    disabled={locked || value > balance}
                    onPress={() => { setStake(value); setFailure(''); }}
                    style={[styles.stake, value === amount && styles.stakeActive, value > balance && styles.pressed]}
                  >
                    <Text style={styles.stakeText}>{value}</Text>
                  </Pressable>
                ))}
              </View>
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: !canSubmit }}
              disabled={!canSubmit}
              onPress={() => { void submit(); }}
              style={[styles.primary, !canSubmit && styles.primaryDisabled]}
            >
              <Text style={[styles.primaryLabel, !canSubmit && styles.primaryLabelDisabled]}>{buttonLabel()}</Text>
            </Pressable>
          </>
        )}
        {failure || roundLoadingFailed ? (
          <Text accessibilityLiveRegion="polite" style={styles.warning}>{failure || '暂时连不上对局，正在重试。'}</Text>
        ) : null}
        {round?.stats && (
          <View style={styles.stats}>
            <Text style={styles.statsTitle}>{mode === 'hard' ? '最近 10 局' : '最近 100 局'}</Text>
            <Text style={styles.rule}>
              {mode === 'hard'
                ? round.stats.recentWinners.map((winner) => choices[winner]).join('、') || '还没有开奖结果'
                : choices.map((label, index) => `${label} ${round.stats?.counts[index] ?? 0} 次`).join(' · ')}
            </Text>
          </View>
        )}
        <Text style={styles.rule}>{getGameRule(gameId, mode, Boolean(readSharedRound))}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { gap: 0 },
  header: { minHeight: 64, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12 },
  title: { fontFamily: headingFont, fontWeight: '900', color: colors.ink, fontSize: 30 },
  back: { width: 43, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  headerSpacer: { width: 43 },
  hero: { width: '100%', height: 178, borderBottomLeftRadius: 24, borderBottomRightRadius: 24 },
  controls: { padding: 15, gap: 13 },
  modeBar: { flexDirection: 'row', borderWidth: 1, borderColor: colors.border, backgroundColor: '#f5e7d2', borderRadius: 30, padding: 2 },
  mode: { flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 24 },
  modeActive: { backgroundColor: colors.cobalt },
  modeLabel: { fontSize: 16, fontWeight: '800', color: colors.ink },
  modeLabelActive: { color: colors.white },
  clock: { alignItems: 'center', borderWidth: 1, borderColor: colors.brass, borderRadius: 15, paddingVertical: 5 },
  clockLabel: { color: colors.ink, fontWeight: '800', fontSize: 15 },
  time: { color: colors.cobalt, fontSize: 52, lineHeight: 58, fontFamily: headingFont, fontWeight: '900', fontVariant: ['tabular-nums'] },
  seconds: { color: colors.ink, fontSize: 23 },
  counter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  counterValue: { color: colors.cobalt, fontSize: 15, fontWeight: '800' },
  grid: { gap: 7 },
  gridRow: { flexDirection: 'row', gap: 7 },
  choice: {
    flex: 1, minHeight: 55, minWidth: 0, borderRadius: 12, gap: 3, borderColor: colors.brass, borderWidth: 1,
    alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface, paddingHorizontal: 4,
  },
  smallChoice: { minHeight: 41 },
  choiceLabel: { fontFamily: headingFont, fontWeight: '900', color: colors.ink, fontSize: 19 },
  choiceActive: { backgroundColor: colors.cobalt, borderColor: colors.cobalt },
  choiceWinner: { borderWidth: 2, borderColor: colors.brass },
  choiceLabelActive: { color: colors.white },
  roomTotal: { fontSize: 10, color: colors.muted, fontVariant: ['tabular-nums'] },
  amount: { flexDirection: 'row', gap: 8, justifyContent: 'center', alignItems: 'center' },
  gem: { width: 24, height: 28 },
  amountText: { color: colors.ink, fontSize: 16, fontWeight: '800' },
  amountNumber: { color: colors.cobalt, fontSize: 22 },
  stakes: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, justifyContent: 'center' },
  stake: { minHeight: 35, paddingHorizontal: 8, minWidth: 36, justifyContent: 'center', alignItems: 'center',
    borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, borderRadius: 8 },
  stakeActive: { backgroundColor: colors.paleBlue, borderColor: colors.cobalt },
  stakeText: { fontSize: 12, fontWeight: '800', color: colors.ink },
  primary: { minHeight: 48, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.cobalt, borderRadius: 24 },
  primaryDisabled: { backgroundColor: '#e8ddcb' },
  primaryLabel: { color: colors.white, fontSize: 17, fontWeight: '900' },
  primaryLabelDisabled: { color: colors.muted },
  result: { borderColor: colors.border, borderWidth: 1, borderRadius: 16, padding: 12, backgroundColor: colors.surface, gap: 8 },
  resultTitle: { color: colors.ink, fontSize: 21, fontWeight: '900' },
  stats: { borderColor: colors.border, borderWidth: 1, borderRadius: 12, padding: 12, gap: 6 },
  statsTitle: { color: colors.ink, fontWeight: '800', fontSize: 15 },
  rule: { flexShrink: 1, color: colors.muted, fontSize: 13, lineHeight: 20 },
  warning: { color: colors.warning, fontSize: 13 },
  pressed: { opacity: 0.65 },
});
