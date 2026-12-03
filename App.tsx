import { useEffect, useState } from 'react';
import { ActivityIndicator, BackHandler, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { BusinessScreen, type BusinessPage } from './src/BusinessScreen';
import { GameScreen } from './src/GameScreen';
import { games, type GameId } from './src/games';
import { startingBalance, type Progress } from './src/progress';
import { remotePlayEnabled } from './src/remoteProgress';
import { art, colors, headingFont } from './src/theme';
import { useArcadeProgress } from './src/useArcadeProgress';

type Screen = 'lobby' | 'history' | GameId | BusinessPage;
type IconName = React.ComponentProps<typeof Icon>['name'];

const gameIds: readonly GameId[] = ['escape', 'guardian', 'gold', 'boxes'];
const businessPages: readonly BusinessPage[] = ['card', 'profile', 'identity', 'mines', 'referral', 'guild', 'gift', 'ledger'];
const dateFormat = new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <Arcade />
    </SafeAreaProvider>
  );
}

function Arcade() {
  const [screen, setScreen] = useState<Screen>('lobby');
  const progress = useArcadeProgress();
  const game = gameIds.find((id) => id === screen);
  const business = businessPages.find((page) => page === screen);
  const primaryScreen = screen === 'lobby' || screen === 'card' || screen === 'profile';
  const showRidge = screen === 'lobby' || Boolean(game);

  function navigate(next: Screen) {
    setScreen(next);
    if (next === 'lobby' || next === 'history') void progress.refresh();
  }

  useEffect(() => {
    if (screen === 'lobby') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      setScreen(primaryScreen || game ? 'lobby' : 'profile');
      void progress.refresh();
      return true;
    });
    return () => subscription.remove();
  }, [progress.refresh, screen, primaryScreen, game]);

  return (
    <SafeAreaView style={styles.canvas}>
      <View style={styles.app}>
        {progress.progress === null ? (
          <View style={styles.loading}>
            {progress.loadError ? (
              <>
                <Text style={styles.notice}>{progress.loadError}</Text>
                <Pressable onPress={progress.retry} style={styles.primaryButton} accessibilityRole="button">
                  <Text style={styles.primaryLabel}>重新连接</Text>
                </Pressable>
              </>
            ) : <ActivityIndicator color={colors.cobalt} accessibilityLabel="载入试玩进度" />}
          </View>
        ) : (
          <>
            <ScrollView key={screen} style={styles.scroll} contentContainerStyle={[styles.content, showRidge && styles.illustratedContent]} keyboardShouldPersistTaps="handled">
              {progress.status ? <Text accessibilityLiveRegion="polite" style={styles.notice}>{progress.status}</Text> : null}
              {screen === 'lobby' && (
                <Lobby balance={progress.progress.balance} enabledGames={progress.enabledGames} openGame={navigate} refill={progress.refill} />
              )}
              {screen === 'history' && <History progress={progress.progress} onBack={() => navigate('profile')} />}
              {game && (
                <GameScreen
                  gameId={game}
                  balance={progress.progress.balance}
                  enabled={progress.enabledGames[game]}
                  onBack={() => navigate('lobby')}
                  onSettle={progress.play}
                  readSharedRound={remotePlayEnabled && game !== 'boxes' ? progress.readSharedRound : undefined}
                  joinRound={progress.joinRound}
                />
              )}
              {business && (
                <BusinessScreen
                  page={business}
                  connected={remotePlayEnabled}
                  onBack={() => navigate(business === 'card' || business === 'profile' ? 'lobby' : 'profile')}
                  onNavigate={navigate}
                  load={progress.readBusiness}
                  transact={progress.businessAction}
                />
              )}
              {showRidge && <Image source={art.ridge} style={styles.ridge} resizeMode="cover" accessible={false} />}
            </ScrollView>
            {primaryScreen && (
              <View style={styles.nav} accessibilityRole="tablist">
                <NavTab name="大厅" icon="home-variant-outline" active={screen === 'lobby'} onPress={() => navigate('lobby')} />
                <NavTab name="闪卡" icon="cards-outline" active={screen === 'card'} onPress={() => navigate('card')} />
                <NavTab name="我的" icon="account-outline" active={screen === 'profile'} onPress={() => navigate('profile')} />
              </View>
            )}
          </>
        )}
      </View>
    </SafeAreaView>
  );
}

function NavTab({ name, icon, active, onPress }: { name: string; icon: IconName; active: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="tab" accessibilityLabel={name} accessibilityState={{ selected: active }} onPress={onPress} style={styles.navTab}>
      <Icon name={icon} size={24} color={active ? colors.cobalt : colors.muted} />
      <Text style={[styles.navLabel, active && styles.navLabelActive]}>{name}</Text>
      <View style={[styles.navIndicator, active && styles.navIndicatorActive]} />
    </Pressable>
  );
}

function Lobby({ balance, enabledGames, openGame, refill }: {
  balance: number;
  enabledGames: Record<GameId, boolean>;
  openGame: (game: GameId) => void;
  refill: () => void;
}) {
  return (
    <View>
      <View style={styles.header}>
        <View style={styles.brand}>
          <Image source={art.gem} style={styles.brandGem} accessibilityIgnoresInvertColors />
          <Text accessibilityRole="header" style={styles.brandName} numberOfLines={1} adjustsFontSizeToFit>宝石游乐场</Text>
        </View>
        <View accessible accessibilityLabel={`试玩宝石余额 ${balance}`} style={styles.balance}>
          <Text style={styles.balanceCaption}>试玩宝石</Text>
          <Text style={styles.balanceValue}>{balance.toLocaleString('zh-CN')}</Text>
        </View>
      </View>
      <Image source={art.lobby} style={styles.heroImage} resizeMode="cover" />
      <View style={styles.cardList}>
        {gameIds.map((id) => (
          <Pressable
            key={id}
            accessibilityRole="button"
            accessibilityLabel={games[id].name}
            accessibilityState={{ disabled: !enabledGames[id] }}
            disabled={!enabledGames[id]}
            onPress={() => openGame(id)}
            style={({ pressed }) => [styles.card, (pressed || !enabledGames[id]) && styles.pressed]}
          >
            <Image source={art[id]} style={styles.cardImage} resizeMode="cover" />
            <View style={styles.cardCopy}>
              <Text style={styles.cardTitle}>{games[id].name}</Text>
              {!enabledGames[id] && <Text style={styles.notice}>暂停试玩</Text>}
            </View>
            <View style={styles.cardArrow}><Icon name="chevron-right" size={22} color={colors.ink} /></View>
          </Pressable>
        ))}
        {balance === 0 && (
          <Pressable accessibilityRole="button" onPress={refill} style={styles.primaryButton}>
            <Text style={styles.primaryLabel}>领取 {startingBalance} 颗试玩宝石</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

function History({ progress, onBack }: { progress: Progress; onBack: () => void }) {
  return (
    <View style={styles.history}>
      <View style={styles.historyHeading}>
        <Pressable accessibilityRole="button" accessibilityLabel="返回我的" onPress={onBack} style={styles.historyBack}>
          <Icon name="chevron-left" color={colors.ink} size={30} />
        </Pressable>
        <Text accessibilityRole="header" style={styles.historyTitle}>对局记录</Text>
      </View>
      {progress.rounds.length === 0 ? (
        <Text style={styles.empty}>完成第一局后，结果会显示在这里。</Text>
      ) : (
        <View style={styles.historyTable}>
          {progress.rounds.map((round) => (
            <View key={round.id} style={styles.historyRow}>
              <View style={styles.historyDetails}>
                <Text style={styles.historyName}>{games[round.gameId].name}{round.mode === 'hard' ? ' · 困难' : ''}</Text>
                <Text style={styles.historyDate}>{dateFormat.format(round.playedAt)} · 投入 {round.stake} · 返还 {round.payout}</Text>
              </View>
              <Text style={styles.historyNet}>{round.payout - round.stake > 0 ? '+' : ''}{round.payout - round.stake}</Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  canvas: { flex: 1, backgroundColor: colors.canvas, alignItems: 'center' },
  app: { flex: 1, width: '100%', maxWidth: 440, backgroundColor: colors.background },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 20 },
  scroll: { flex: 1 },
  content: { paddingBottom: 14 },
  illustratedContent: { flexGrow: 1, paddingBottom: 0 },
  ridge: { width: '100%', height: 50, marginTop: 'auto' },
  header: {
    minHeight: 76, paddingHorizontal: 18, paddingVertical: 10, flexDirection: 'row',
    alignItems: 'center', gap: 8, justifyContent: 'space-between',
  },
  brand: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 },
  brandGem: { width: 34, height: 38, borderRadius: 7 },
  brandName: { flexShrink: 1, fontSize: 25, color: colors.ink, fontFamily: headingFont, fontWeight: '900' },
  balance: { minWidth: 82, paddingVertical: 6, paddingHorizontal: 12, borderWidth: 1, borderColor: colors.border, borderRadius: 18, alignItems: 'center' },
  balanceCaption: { color: colors.ink, fontSize: 11, fontWeight: '700' },
  balanceValue: { color: colors.cobalt, fontSize: 23, fontWeight: '900', fontVariant: ['tabular-nums'] },
  heroImage: { width: '100%', height: 236, borderBottomLeftRadius: 24, borderBottomRightRadius: 24 },
  cardList: { padding: 14, gap: 10 },
  card: {
    minHeight: 82, borderRadius: 15, overflow: 'hidden', borderColor: colors.border, borderWidth: 1,
    backgroundColor: '#f5e9d7', justifyContent: 'center',
  },
  cardImage: { position: 'absolute', right: 0, top: 0, width: '51%', height: '100%' },
  cardCopy: { width: '52%', padding: 14, gap: 4 },
  cardTitle: { color: colors.ink, fontFamily: headingFont, fontSize: 27, fontWeight: '900' },
  cardArrow: { position: 'absolute', right: 11, alignSelf: 'center', backgroundColor: colors.white, borderRadius: 20, width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.63 },
  nav: { flexDirection: 'row', borderTopWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, paddingTop: 4 },
  navTab: { minHeight: 62, flex: 1, alignItems: 'center', justifyContent: 'center', gap: 2 },
  navLabel: { fontSize: 12, fontWeight: '700', color: colors.muted },
  navLabelActive: { color: colors.cobalt },
  navIndicator: { width: 38, height: 2, marginTop: 3 },
  navIndicatorActive: { backgroundColor: colors.cobalt },
  primaryButton: { minHeight: 47, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.cobalt, paddingHorizontal: 14 },
  primaryLabel: { fontSize: 15, fontWeight: '800', color: colors.white },
  notice: { color: colors.warning, padding: 8, fontSize: 13 },
  history: { paddingHorizontal: 14, gap: 12 },
  historyHeading: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 9 },
  historyBack: { width: 42, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  historyTitle: { fontFamily: headingFont, color: colors.ink, fontSize: 29, fontWeight: '900' },
  empty: { padding: 18, backgroundColor: colors.surface, color: colors.muted, borderRadius: 14 },
  historyTable: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: 16, paddingHorizontal: 13 },
  historyRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border, minHeight: 68 },
  historyDetails: { flex: 1, gap: 4 },
  historyName: { fontSize: 16, fontWeight: '800', color: colors.ink },
  historyDate: { fontSize: 12, color: colors.muted },
  historyNet: { color: colors.cobalt, fontSize: 18, fontWeight: '900' },
});
