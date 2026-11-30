import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  games,
  getAllowedStakes,
  getChoices,
  getGameRule,
  getMaxSelections,
  type GameId,
  type GameMode,
} from './games';
import { TrialServiceError, type RoundResult, type TrialRound } from './remoteProgress';

type GameScreenProps = {
  gameId: GameId;
  balance: number;
  enabled: boolean;
  onBack: () => void;
  onSettle: (round: TrialRound) => Promise<RoundResult>;
};

const modeLabels: Record<GameMode, string> = {
  normal: '普通',
  hard: '困难',
};

const boardLabels: Record<GameId, { select: string; winner: string }> = {
  escape: { select: '选择舱室', winner: '安全' },
  guardian: { select: '选择航标', winner: '守护' },
  gold: { select: '选择山峰', winner: '中选' },
  boxes: { select: '选择星匣', winner: '中选' },
};

const columnsByChoiceCount: Record<number, number> = { 6: 3, 8: 4, 30: 5 };

const colors = {
  background: '#101c18',
  surface: '#1a2a23',
  border: '#364b3e',
  muted: '#a8b8aa',
  paper: '#f0f1db',
  accent: '#d8ef82',
  warning: '#ffc196',
};

export function GameScreen(props: GameScreenProps) {
  return <GameRound key={props.gameId} {...props} />;
}

function GameRound({ gameId, balance, enabled, onBack, onSettle }: GameScreenProps) {
  const game = games[gameId];
  const stakes = getAllowedStakes(gameId);
  const maxSelections = getMaxSelections(gameId);
  const [mode, setMode] = useState<GameMode>('normal');
  const [selections, setSelections] = useState<number[]>([]);
  const [stake, setStake] = useState(stakes[0]);
  const [result, setResult] = useState<RoundResult | null>(null);
  const [failure, setFailure] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const busy = useRef(false);
  const settled = useRef(false);
  const pending = useRef<TrialRound | null>(null);

  const choices = getChoices(gameId, mode);
  const columns = columnsByChoiceCount[choices.length] ?? 2;
  const rows: number[][] = [];
  for (let offset = 0; offset < choices.length; offset += columns) {
    rows.push(choices.slice(offset, offset + columns).map((_, index) => offset + index));
  }
  const retrying = pending.current !== null;
  const controlsLocked = submitting || retrying || !enabled;
  const canSettle = !submitting && (retrying || (enabled && selections.length === maxSelections && stake <= balance));
  const boardLabel = boardLabels[gameId];
  const error = failure || (!enabled ? '本游戏已暂停试玩。' : stake > balance ? '试玩宝石不足。' : '');

  function resetRound() {
    settled.current = false;
    pending.current = null;
    setResult(null);
    setSelections([]);
    setFailure('');
    if (stake > balance) setStake(stakes[0]);
  }

  function chooseMode(nextMode: GameMode) {
    if (nextMode === mode || busy.current || pending.current) return;
    setMode(nextMode);
    resetRound();
  }

  function toggleChoice(index: number) {
    if (busy.current || pending.current || settled.current) return;
    setSelections((current) => {
      if (current.includes(index)) return current.filter((choice) => choice !== index);
      if (maxSelections === 1) return [index];
      if (current.length === maxSelections) return current;
      return [...current, index];
    });
  }

  async function revealRound() {
    if (!canSettle || busy.current || settled.current) return;
    busy.current = true;
    const request = pending.current ?? {
      requestId: globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
      gameId,
      mode,
      choices: selections,
      stake,
    };
    pending.current = request;
    setSubmitting(true);
    setFailure('');
    try {
      const nextResult = await onSettle(request);
      settled.current = true;
      pending.current = null;
      setResult(nextResult);
    } catch (error) {
      if (!(error instanceof TrialServiceError) || !error.retryable) pending.current = null;
      setFailure(error instanceof TrialServiceError ? error.message : '本局未能揭晓，请重试。');
    } finally {
      busy.current = false;
      setSubmitting(false);
    }
  }

  return (
    <View style={styles.screen}>
      <View style={styles.topBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="返回游戏大厅"
          accessibilityState={{ disabled: submitting }}
          disabled={submitting}
          onPress={onBack}
          style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}
        >
          <Text style={styles.backArrow}>‹</Text>
          <Text style={styles.backText}>大厅</Text>
        </Pressable>
        <View accessible accessibilityLabel={`试玩宝石余额 ${balance}`} style={styles.balance}>
          <Text style={styles.balanceDot}>◆</Text>
          <Text style={styles.balanceText}>{balance.toLocaleString('zh-CN')}</Text>
          <Text style={styles.balanceCaption}>试玩宝石</Text>
        </View>
      </View>

      <View style={styles.hero}>
        <View style={styles.heroCopy}>
          <Text accessibilityRole="header" style={styles.title}>{game.name}</Text>
          <Text style={styles.description}>{game.description}</Text>
        </View>
        <View style={[styles.emblem, { backgroundColor: game.darkColor, borderColor: game.color }]}>
          <Text style={[styles.emblemText, { color: game.color }]}>{game.symbol}</Text>
        </View>
      </View>

      {game.modes.length > 1 && (
        <View style={styles.modeRow}>
          {game.modes.map((nextMode) => {
            const active = mode === nextMode;
            return (
              <Pressable
                key={nextMode}
                accessibilityRole="tab"
                accessibilityState={{ selected: active, disabled: controlsLocked }}
                disabled={controlsLocked}
                onPress={() => chooseMode(nextMode)}
                style={({ pressed }) => [styles.modeButton, active && styles.modeActive, pressed && styles.pressed]}
              >
                <Text style={[styles.modeText, active && styles.modeActiveText]}>{modeLabels[nextMode]}</Text>
              </Pressable>
            );
          })}
        </View>
      )}

      <View style={styles.board}>
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>{boardLabel.select}</Text>
          <Text style={[styles.counter, selections.length === maxSelections && styles.counterComplete]}>
            {selections.length}/{maxSelections}
          </Text>
        </View>
        <Text style={styles.rule}>{getGameRule(gameId, mode)}</Text>
        <View style={styles.grid}>
          {rows.map((row) => (
            <View key={row[0]} style={styles.gridRow}>
              {row.map((index) => {
                const choice = choices[index];
                const selected = selections.includes(index);
                const winning = result?.winningChoices.includes(index) ?? false;
                const unavailable = controlsLocked || Boolean(result) || (maxSelections > 1 && !selected && selections.length === maxSelections);
                return (
                  <Pressable
                    key={index}
                    accessibilityRole={maxSelections > 1 ? 'checkbox' : 'radio'}
                    accessibilityLabel={winning ? `${choice}，${boardLabel.winner}` : choice}
                    accessibilityState={{ checked: selected, disabled: unavailable }}
                    disabled={unavailable}
                    onPress={() => toggleChoice(index)}
                    style={({ pressed }) => [
                      styles.choice,
                      gameId === 'boxes' && styles.boxChoice,
                      selected && styles.choiceSelected,
                      winning && styles.choiceWinning,
                      result && selected && !winning && styles.choiceMissed,
                      pressed && styles.pressed,
                    ]}
                  >
                    {gameId !== 'boxes' && (
                      <Text style={[styles.choiceMark, winning && styles.winningMark]}>
                        {winning ? boardLabel.winner : '◆'}
                      </Text>
                    )}
                    <Text
                      adjustsFontSizeToFit
                      minimumFontScale={0.75}
                      numberOfLines={1}
                      style={[styles.choiceLabel, gameId === 'boxes' && styles.boxLabel]}
                    >
                      {choice}
                    </Text>
                    {selected && <Text style={styles.choiceCheck}>✓</Text>}
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>
      </View>

      {result ? (
        <View accessibilityLiveRegion="polite" style={[styles.result, result.won && styles.resultWon]}>
          <Text style={[styles.resultTitle, result.won && styles.resultWonTitle]}>{result.message}</Text>
          <Text style={styles.resultSummary}>使用 {stake} 宝石 · 返还 {result.payout} 宝石</Text>
          <Pressable
            accessibilityRole="button"
            onPress={resetRound}
            style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}
          >
            <Text style={styles.primaryLabel}>再来一局</Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.playArea}>
          <Text style={styles.sectionTitle}>本局使用的试玩宝石</Text>
          <View style={styles.stakeRow}>
            {stakes.map((amount) => {
              const active = amount === stake;
              const unavailable = controlsLocked || amount > balance;
              return (
                <Pressable
                  key={amount}
                  accessibilityRole="radio"
                  accessibilityLabel={`${amount} 颗试玩宝石`}
                  accessibilityState={{ checked: active, disabled: unavailable }}
                  disabled={unavailable}
                  onPress={() => {
                    setStake(amount);
                    setFailure('');
                  }}
                  style={({ pressed }) => [
                    styles.stakeButton,
                    active && styles.stakeActive,
                    unavailable && styles.stakeUnavailable,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={[styles.stakeText, active && styles.stakeActiveText]}>{amount}</Text>
                </Pressable>
              );
            })}
          </View>
          {error ? (
            <Text accessibilityLiveRegion="polite" style={styles.error}>
              {error}
            </Text>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: !canSettle }}
            disabled={!canSettle}
            onPress={() => { void revealRound(); }}
            style={({ pressed }) => [styles.primaryButton, !canSettle && styles.primaryDisabled, pressed && styles.pressed]}
          >
            <Text style={[styles.primaryLabel, !canSettle && styles.primaryDisabledLabel]}>
              {submitting ? '结算中…'
                : retrying ? '重试本局'
                : selections.length === maxSelections ? '揭晓本局' : `还需选择 ${maxSelections - selections.length} 个`}
            </Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { width: '100%', maxWidth: 560, gap: 16, paddingTop: 10 },
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  backButton: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 7, paddingRight: 12 },
  backArrow: { color: colors.accent, fontSize: 30, lineHeight: 30, fontWeight: '500' },
  backText: { color: colors.paper, fontSize: 15, fontWeight: '700' },
  balance: {
    flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 100,
    backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1,
    paddingHorizontal: 12, paddingVertical: 8,
  },
  balanceDot: { color: colors.accent, fontSize: 11 },
  balanceText: { color: colors.paper, fontSize: 15, fontWeight: '800', fontVariant: ['tabular-nums'] },
  balanceCaption: { color: colors.muted, fontSize: 11 },
  hero: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingTop: 2, paddingBottom: 3 },
  heroCopy: { flex: 1, gap: 6 },
  title: { color: colors.paper, fontSize: 34, lineHeight: 42, fontWeight: '900', letterSpacing: 0.5 },
  description: { color: colors.muted, fontSize: 14, lineHeight: 21 },
  emblem: { width: 59, height: 59, borderRadius: 20, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  emblemText: { fontSize: 27, lineHeight: 33, fontWeight: '800' },
  modeRow: { flexDirection: 'row', padding: 3, gap: 3, borderRadius: 15, backgroundColor: colors.surface },
  modeButton: { flex: 1, minHeight: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  modeActive: { backgroundColor: colors.accent },
  modeText: { color: colors.muted, fontSize: 15, fontWeight: '700' },
  modeActiveText: { color: colors.background },
  board: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: 22, padding: 14, gap: 10 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  sectionTitle: { color: colors.paper, fontSize: 16, lineHeight: 23, fontWeight: '800' },
  counter: { color: colors.muted, fontSize: 13, fontVariant: ['tabular-nums'] },
  counterComplete: { color: colors.accent, fontWeight: '800' },
  rule: { color: colors.muted, fontSize: 13, lineHeight: 19 },
  grid: { gap: 7 },
  gridRow: { flexDirection: 'row', gap: 7 },
  choice: {
    position: 'relative', flex: 1, minWidth: 0, minHeight: 64, gap: 3,
    alignItems: 'center', justifyContent: 'center', borderRadius: 12,
    backgroundColor: colors.background, borderColor: colors.border, borderWidth: 1, paddingHorizontal: 6,
  },
  boxChoice: { minHeight: 44 },
  choiceSelected: { borderColor: colors.accent, backgroundColor: '#334327' },
  choiceWinning: { borderColor: colors.accent, backgroundColor: '#3d542d' },
  choiceMissed: { borderColor: colors.warning, backgroundColor: '#48332a' },
  choiceLabel: { width: '100%', textAlign: 'center', color: colors.paper, fontSize: 13, fontWeight: '700' },
  boxLabel: { fontVariant: ['tabular-nums'] },
  choiceMark: { color: colors.muted, fontSize: 10, lineHeight: 13 },
  winningMark: { color: colors.accent, fontWeight: '800' },
  choiceCheck: { position: 'absolute', top: 3, right: 5, color: colors.accent, fontSize: 10, fontWeight: '800' },
  playArea: { gap: 10 },
  stakeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  stakeButton: {
    minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'center',
    paddingHorizontal: 11, backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: 11,
  },
  stakeActive: { backgroundColor: '#334327', borderColor: colors.accent },
  stakeUnavailable: { opacity: 0.44 },
  stakeText: { color: colors.paper, fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'] },
  stakeActiveText: { color: colors.accent },
  primaryButton: { minHeight: 52, alignItems: 'center', justifyContent: 'center', borderRadius: 15, backgroundColor: colors.accent },
  primaryDisabled: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1 },
  primaryLabel: { color: colors.background, fontSize: 16, lineHeight: 22, fontWeight: '900' },
  primaryDisabledLabel: { color: colors.muted },
  result: { gap: 9, backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: 20, padding: 14 },
  resultWon: { borderColor: colors.accent },
  resultTitle: { color: colors.paper, fontSize: 19, lineHeight: 26, fontWeight: '900' },
  resultWonTitle: { color: colors.accent },
  resultSummary: { color: colors.muted, fontSize: 13, marginBottom: 4 },
  error: { color: colors.warning, fontSize: 13, lineHeight: 19 },
  pressed: { opacity: 0.75 },
});
