import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { GameScreen } from './src/GameScreen';
import { games, type GameId } from './src/games';
import {
  addRound,
  loadProgress,
  newProgress,
  saveProgress,
  startingBalance,
  type Progress,
  type RoundSummary,
} from './src/progress';

type Screen = 'lobby' | 'history' | GameId;

const gameRows: readonly (readonly GameId[])[] = [
  ['escape', 'guardian'],
  ['gold', 'boxes'],
];

const palette = {
  background: '#101c18',
  surface: '#1a2a23',
  border: '#35473b',
  muted: '#a8b8aa',
  paper: '#f0f1db',
  accent: '#d8ef82',
  warning: '#ffc196',
};

const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <Arcade />
    </SafeAreaProvider>
  );
}

function Arcade() {
  const [screen, setScreen] = useState<Screen>('lobby');
  const [progress, setProgress] = useState<Progress | null>(null);
  const [storageError, setStorageError] = useState(false);
  const progressRef = useRef<Progress | null>(null);
  const writes = useRef<Promise<void>>(Promise.resolve());
  const isGame = screen !== 'lobby' && screen !== 'history';

  useEffect(() => {
    let active = true;
    async function restore() {
      let loaded = newProgress;
      try {
        loaded = await loadProgress();
      } catch {
        if (active) setStorageError(true);
      }
      if (active) {
        progressRef.current = loaded;
        setProgress(loaded);
      }
    }
    void restore();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (screen === 'lobby') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      setScreen('lobby');
      return true;
    });
    return () => subscription.remove();
  }, [screen]);

  function updateProgress(next: Progress) {
    progressRef.current = next;
    setProgress(next);
    writes.current = writes.current
      .then(() => saveProgress(next))
      .then(() => setStorageError(false), () => setStorageError(true));
  }

  function settle(round: RoundSummary) {
    if (progressRef.current === null) return false;
    const next = addRound(progressRef.current, round);
    if (next === null) return false;
    updateProgress(next);
    return true;
  }

  function refill() {
    const current = progressRef.current;
    if (current?.balance !== 0) return;
    updateProgress({ ...current, balance: startingBalance });
  }

  return (
    <SafeAreaView style={styles.window}>
      {progress === null ? (
        <View style={styles.loading}>
          <ActivityIndicator color={palette.accent} accessibilityLabel="载入试玩进度" />
        </View>
      ) : (
        <>
          <ScrollView key={screen} style={styles.scroll} contentContainerStyle={styles.content}>
            {storageError && (
              <Text accessibilityLiveRegion="polite" style={styles.storageError}>
                无法保存或读取本地进度。你可以继续试玩。
              </Text>
            )}
            {screen === 'lobby' && (
              <Lobby
                balance={progress.balance}
                openGame={setScreen}
                refill={refill}
              />
            )}
            {screen === 'history' && <History progress={progress} />}
            {isGame && (
              <GameScreen
                gameId={screen}
                balance={progress.balance}
                onBack={() => setScreen('lobby')}
                onSettle={settle}
              />
            )}
          </ScrollView>
          {!isGame && (
            <View style={styles.navigation}>
              <View style={styles.navContent} accessibilityRole="tablist">
                <NavTab name="大厅" symbol="◆" active={screen === 'lobby'} onPress={() => setScreen('lobby')} />
                <NavTab name="记录" symbol="≡" active={screen === 'history'} onPress={() => setScreen('history')} />
              </View>
            </View>
          )}
        </>
      )}
    </SafeAreaView>
  );
}

function GemBalance({ balance }: { balance: number }) {
  return (
    <View accessible accessibilityLabel={`试玩宝石余额 ${balance}`} style={styles.balance}>
      <Text style={styles.balanceMark}>◆</Text>
      <View>
        <Text style={styles.balanceValue}>{balance.toLocaleString('zh-CN')}</Text>
        <Text style={styles.balanceCaption}>试玩宝石</Text>
      </View>
    </View>
  );
}

function NavTab({
  name,
  symbol,
  active,
  onPress,
}: {
  name: string;
  symbol: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityLabel={name}
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={({ pressed }) => [styles.navTab, active && styles.navActive, pressed && styles.pressed]}
    >
      <Text style={[styles.navSymbol, active && styles.navTextActive]}>{symbol}</Text>
      <Text style={[styles.navText, active && styles.navTextActive]}>{name}</Text>
    </Pressable>
  );
}

function Lobby({
  balance,
  openGame,
  refill,
}: {
  balance: number;
  openGame: (game: GameId) => void;
  refill: () => void;
}) {
  return (
    <View style={styles.lobby}>
      <View style={styles.header}>
        <View style={styles.brand}>
          <View style={styles.brandMark}><Text style={styles.brandDiamond}>◆</Text></View>
          <Text accessibilityRole="header" style={styles.brandName}>宝石游乐场</Text>
        </View>
        <GemBalance balance={balance} />
      </View>

      <View style={styles.hero}>
        <Image
          accessible={false}
          source={require('./assets/lobby-cover.jpg')}
          resizeMode="cover"
          style={styles.heroArt}
        />
        <Text accessibilityRole="header" style={styles.heroTitle}>游戏大厅</Text>
        <Text style={styles.heroCopy}>选个玩法，随时来一局。</Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => openGame('escape')}
          style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
        >
          <Text style={styles.primaryLabel}>开始试玩</Text>
          <Text style={styles.primaryArrow}>→</Text>
        </Pressable>
      </View>

      {balance === 0 && (
        <Pressable accessibilityRole="button" onPress={refill} style={styles.refill}>
          <Text style={styles.refillLabel}>领取 {startingBalance} 颗试玩宝石</Text>
        </Pressable>
      )}

      <Text accessibilityRole="header" style={styles.sectionTitle}>选择游戏</Text>
      <View style={styles.cardList}>
        {gameRows.map((row) => (
          <View key={row[0]} style={styles.cardRow}>
            {row.map((gameId) => {
              const game = games[gameId];
              return (
                <Pressable
                  key={gameId}
                  accessibilityRole="button"
                  accessibilityLabel={game.name}
                  onPress={() => openGame(gameId)}
                  style={({ pressed }) => [styles.card, { borderColor: game.darkColor }, pressed && styles.pressed]}
                >
                  <View style={styles.cardTop}>
                    <View style={[styles.cardEmblem, { backgroundColor: game.darkColor }]}>
                      <Text style={[styles.cardSymbol, { color: game.color }]}>{game.symbol}</Text>
                    </View>
                    <Text style={styles.cardArrow}>↗</Text>
                  </View>
                  <Text style={styles.cardTitle}>{game.name}</Text>
                  <Text style={styles.cardDescription}>{game.short}</Text>
                </Pressable>
              );
            })}
          </View>
        ))}
      </View>
    </View>
  );
}

function History({ progress }: { progress: Progress }) {
  return (
    <View style={styles.lobby}>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.historyTitle}>对局记录</Text>
        <GemBalance balance={progress.balance} />
      </View>
      {progress.rounds.length === 0 ? (
        <View style={styles.empty}>
          <Text style={styles.emptyTitle}>还没有对局</Text>
          <Text style={styles.cardDescription}>每局结束后，结果会记在这里。</Text>
        </View>
      ) : (
        <View style={styles.historyList}>
          {progress.rounds.map((round) => {
            const game = games[round.gameId];
            const net = round.payout - round.stake;
            return (
              <View key={round.id} style={styles.historyRow}>
                <View style={[styles.cardEmblem, { backgroundColor: game.darkColor }]}>
                  <Text style={[styles.cardSymbol, { color: game.color }]}>{game.symbol}</Text>
                </View>
                <View style={styles.historyDetails}>
                  <Text style={styles.historyName}>{game.name}{round.mode === 'hard' ? ' · 困难' : ''}</Text>
                  <Text style={styles.historyDate}>{dateFormat.format(round.playedAt)} · 投入 {round.stake} · 返还 {round.payout}</Text>
                </View>
                <Text style={[styles.historyNet, net > 0 && styles.historyPositive]}>
                  {net > 0 ? '+' : ''}{net.toLocaleString('zh-CN')} ◆
                </Text>
              </View>
            );
          })}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  window: { flex: 1, backgroundColor: palette.background },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  scroll: { flex: 1 },
  content: { paddingHorizontal: 16, paddingBottom: 20, alignItems: 'center' },
  lobby: { width: '100%', maxWidth: 560, gap: 16, paddingTop: 10 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  brand: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  brandMark: {
    width: 36, height: 36, borderRadius: 11, alignItems: 'center',
    justifyContent: 'center', backgroundColor: palette.accent,
  },
  brandDiamond: { fontSize: 19, fontWeight: '800', color: palette.background },
  brandName: { flexShrink: 1, fontSize: 19, fontWeight: '800', color: palette.paper },
  balance: {
    alignItems: 'center', flexDirection: 'row', gap: 8, paddingVertical: 5, paddingHorizontal: 10,
    borderRadius: 12, borderWidth: 1, borderColor: palette.border,
  },
  balanceMark: { fontSize: 15, color: palette.accent },
  balanceValue: { fontSize: 17, lineHeight: 20, fontWeight: '800', color: palette.paper },
  balanceCaption: { fontSize: 10, lineHeight: 14, color: palette.muted },
  hero: {
    minHeight: 185, padding: 20, justifyContent: 'center', alignItems: 'flex-start',
    overflow: 'hidden', borderRadius: 20, borderWidth: 1, borderColor: '#45604a',
    backgroundColor: '#223b2b',
  },
  heroArt: { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' },
  heroTitle: { color: palette.paper, fontSize: 33, lineHeight: 42, fontWeight: '900' },
  heroCopy: { color: '#d1ddc6', fontSize: 13, lineHeight: 20, marginTop: 3, marginBottom: 14 },
  primary: {
    minHeight: 44, flexDirection: 'row', gap: 13, alignItems: 'center', borderRadius: 12,
    paddingHorizontal: 13, backgroundColor: palette.accent,
  },
  primaryLabel: { color: palette.background, fontSize: 14, fontWeight: '800' },
  primaryArrow: { fontSize: 17, color: palette.background, fontWeight: '800' },
  sectionTitle: { fontSize: 20, fontWeight: '800', color: palette.paper },
  cardList: { gap: 10 },
  cardRow: { flexDirection: 'row', gap: 10 },
  card: {
    flex: 1, width: 0, minHeight: 119, padding: 11, borderRadius: 16,
    borderWidth: 1, backgroundColor: palette.surface,
  },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 6 },
  cardEmblem: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  cardSymbol: { fontSize: 20, fontWeight: '800' },
  cardArrow: { fontSize: 16, color: palette.muted },
  cardTitle: { color: palette.paper, fontSize: 16, fontWeight: '800', marginBottom: 3 },
  cardDescription: { fontSize: 12, lineHeight: 17, color: palette.muted },
  pressed: { opacity: 0.78 },
  refill: {
    alignSelf: 'flex-start', paddingHorizontal: 14, paddingVertical: 10,
    borderRadius: 12, borderWidth: 1, borderColor: palette.accent,
  },
  refillLabel: { color: palette.accent, fontSize: 14, fontWeight: '700' },
  navigation: { borderTopWidth: 1, borderColor: palette.border, alignItems: 'center' },
  navContent: { width: '100%', maxWidth: 560, padding: 6, paddingHorizontal: 16, flexDirection: 'row', gap: 8 },
  navTab: { flex: 1, minHeight: 46, alignItems: 'center', justifyContent: 'center', gap: 7, flexDirection: 'row', borderRadius: 10 },
  navActive: { backgroundColor: palette.surface },
  navSymbol: { color: palette.muted, fontSize: 17, lineHeight: 20 },
  navText: { color: palette.muted, fontSize: 13, fontWeight: '700' },
  navTextActive: { color: palette.accent },
  historyTitle: { flex: 1, color: palette.paper, fontSize: 27, fontWeight: '800' },
  empty: { padding: 20, borderRadius: 16, borderWidth: 1, borderColor: palette.border, gap: 8 },
  emptyTitle: { color: palette.paper, fontSize: 17, fontWeight: '700' },
  historyList: { gap: 8 },
  historyRow: {
    flexDirection: 'row', alignItems: 'center', gap: 9, padding: 10,
    borderWidth: 1, borderColor: palette.border, backgroundColor: palette.surface, borderRadius: 14,
  },
  historyDetails: { flex: 1, gap: 3 },
  historyName: { fontSize: 14, color: palette.paper, fontWeight: '700' },
  historyDate: { fontSize: 11, color: palette.muted },
  historyNet: { color: palette.muted, fontSize: 13, fontWeight: '800' },
  historyPositive: { color: palette.accent },
  storageError: { width: '100%', maxWidth: 560, color: palette.warning, paddingVertical: 10 },
});
