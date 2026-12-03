import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { gemAmount, type BusinessCommand, type BusinessState, type LedgerRow } from './business';
import { art, colors, headingFont, requestId } from './theme';

const titles = {
  card: '闪卡', profile: '我的', identity: '测试身份验证', mines: '宝石矿机', referral: '邀请与果树',
  guild: '工会与卡商', gift: '赠送试算', ledger: '宝石明细',
};

export type BusinessPage = keyof typeof titles;

type Props = {
  page: BusinessPage;
  connected: boolean;
  onBack: () => void;
  onNavigate: (page: BusinessPage | 'history') => void;
  load: () => Promise<BusinessState>;
  transact: (command: BusinessCommand) => Promise<BusinessState>;
};

type Feedback = { message: string; error: boolean } | null;
type Run = (command: BusinessCommand, success?: string) => Promise<boolean>;
type ScreenActions = { state: BusinessState; busy: boolean; run: Run };
type IconName = ComponentProps<typeof Icon>['name'];

const points = new Intl.NumberFormat('zh-CN');
const dates = new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const playerIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function BusinessScreen({ page, connected, onBack, onNavigate, load, transact }: Props) {
  const [state, setState] = useState<BusinessState | null>(null);
  const [loading, setLoading] = useState(connected);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [reload, setReload] = useState(0);
  const operation = useRef(false);
  const attempts = useRef(new Map<string, string>());

  useEffect(() => {
    if (!connected) return;
    let active = true;
    setLoading(true);
    setFeedback(null);
    load().then((snapshot) => {
      if (active) setState(snapshot);
    }).catch((error: unknown) => {
      if (active) setFeedback({ message: errorMessage(error), error: true });
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [connected, load, reload]);

  const run: Run = async (command, success) => {
    if (operation.current || !connected) return false;
    operation.current = true;
    setBusy(true);
    setFeedback(null);
    const key = 'requestId' in command ? JSON.stringify({ ...command, requestId: undefined }) : null;
    if (key && 'requestId' in command) {
      const previous = attempts.current.get(key);
      command = { ...command, requestId: previous ?? command.requestId };
      attempts.current.set(key, command.requestId);
    }
    try {
      setState(await transact(command));
      if (key) attempts.current.delete(key);
      if (success) setFeedback({ message: success, error: false });
      return true;
    } catch (error) {
      setFeedback({ message: errorMessage(error), error: true });
      return false;
    } finally {
      operation.current = false;
      setBusy(false);
    }
  };

  const refresh = () => setReload((count) => count + 1);

  return (
    <View>
      <ScreenHeading title={titles[page]} onBack={onBack} />
      {feedback && <Text accessibilityLiveRegion="polite" style={[styles.feedback, feedback.error && styles.feedbackError]}>{feedback.message}</Text>}
      {page === 'card' ? (
        <FlashCard state={state} connected={connected} loading={loading} busy={busy} run={run} verify={() => onNavigate('identity')} refresh={refresh} />
      ) : page === 'profile' ? (
        <Profile state={state} loading={loading} connected={connected} onNavigate={onNavigate} refresh={refresh} />
      ) : (
        <View style={styles.body}>
          {!connected ? <Panel><Text style={styles.copy}>连接试玩服务后可使用此功能。</Text></Panel> : !state ? (
            loading ? <ActivityIndicator color={colors.cobalt} accessibilityLabel="载入试玩资料" /> : <Button title="重新载入" onPress={refresh} />
          ) : (
            <>
              {page === 'identity' && <Identity state={state} busy={busy} run={run} openCard={() => onNavigate('card')} />}
              {page === 'mines' && <Mines state={state} busy={busy} run={run} refresh={refresh} loading={loading} />}
              {page === 'referral' && <Referral state={state} busy={busy} run={run} />}
              {page === 'guild' && <Guild state={state} busy={busy} run={run} refresh={refresh} loading={loading} shop={() => onNavigate('card')} />}
              {page === 'gift' && <Gift state={state} busy={busy} run={run} />}
              {page === 'ledger' && <Ledger state={state} history={() => onNavigate('history')} />}
            </>
          )}
        </View>
      )}
    </View>
  );
}

function errorMessage(error: unknown) {
  return error instanceof Error && error.message ? error.message : '操作失败，请重试。';
}

function ScreenHeading({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <View style={styles.heading}>
      <Pressable accessibilityRole="button" accessibilityLabel="返回" onPress={onBack} style={({ pressed }) => [styles.back, pressed && styles.pressed]}>
        <Icon name="chevron-left" color={colors.ink} size={31} />
      </Pressable>
      <Text accessibilityRole="header" style={styles.headingTitle}>{title}</Text>
      <View style={styles.headingSpace} />
    </View>
  );
}

function Button({ title, onPress, disabled, secondary = false }: { title: string; onPress: () => void; disabled?: boolean; secondary?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button" accessibilityState={{ disabled: Boolean(disabled) }} disabled={disabled} onPress={onPress}
      style={({ pressed }) => [styles.button, secondary && styles.buttonSecondary, disabled && styles.disabled, pressed && styles.pressed]}
    >
      <Text style={[styles.buttonText, secondary && styles.buttonTextSecondary]}>{title}</Text>
    </Pressable>
  );
}

function Panel({ children }: { children: ReactNode }) {
  return <View style={styles.panel}>{children}</View>;
}

function Field({ label, ...input }: TextInputProps & { label: string }) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        accessibilityLabel={label} autoCorrect={false} autoCapitalize="none"
        placeholderTextColor={colors.muted} style={styles.input} {...input}
      />
    </View>
  );
}

function money(cents: number) {
  return (cents / 100).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
}

function FlashCard({ state, connected, loading, busy, run, verify, refresh }: {
  state: BusinessState | null; connected: boolean; loading: boolean; busy: boolean; run: Run; verify: () => void; refresh: () => void;
}) {
  const [dealerOpen, setDealerOpen] = useState(false);
  const [dealerId, setDealerId] = useState('');
  const card = state?.card;
  const days = card?.pet?.elapsedDays ?? 0;
  const totalDays = card?.pet?.totalDays ?? 30;
  const refunded = card?.order?.status === 'refunded';
  const active = card?.order?.status === 'paid';
  const verified = Boolean(state?.identity.verified);
  const cardId = dealerId.trim();

  return (
    <View>
      <View style={styles.cardPriceArea}>
        <View accessible accessibilityLabel={`闪卡示例价格 ${money(card?.amountCents ?? 16800)} 元`} style={styles.priceRow}>
          <Text style={styles.currency}>¥</Text>
          <Text style={styles.cardPrice}>{money(card?.amountCents ?? 16800)}</Text>
        </View>
        <Text style={styles.cardLimit}>每个账号限购一次</Text>
      </View>
      <Image source={art.taotie} style={styles.featureArt} resizeMode="cover" accessible={false} />
      <View style={styles.cardDetails}>
        <View style={styles.petPanel}>
          <Text accessibilityRole="header" style={styles.petTitle}>饕餮挖矿</Text>
          <View style={styles.splitRow}>
            <Text style={styles.petDays}>{days}<Text style={styles.petUnits}> / {totalDays} 天</Text></Text>
            <Text style={styles.fieldLabel}>{refunded ? '已停止产出' : active ? '每天 1 颗' : '购卡后每天 1 颗'}</Text>
          </View>
          <View accessible accessibilityRole="progressbar" accessibilityLabel="挖矿进度" accessibilityValue={{ min: 0, max: totalDays, now: days }} style={styles.track}>
            <View style={[styles.fill, { width: `${days / totalDays * 100}%` }]} />
          </View>
          <View style={styles.petTotal}>
            <Image source={art.gem} style={styles.gemIcon} accessible={false} />
            <Text style={styles.petUnits}>{refunded ? '历史产出' : '已产出'} <Text style={styles.petValue}>{days}</Text> 颗</Text>
          </View>
        </View>
        <View style={styles.cardOrder}>
          {!connected ? <Button title="连接试玩服务后可购卡" disabled onPress={() => {}} /> : !state ? (
            <Button title={loading ? '载入闪卡资料' : '重新载入'} disabled={loading} onPress={refresh} />
          ) : active || refunded ? (
            <Text style={styles.centerNotice}>{refunded ? '订单已模拟退款' : card.pet?.status === 'complete' ? '饕餮已完成产出' : '模拟购卡成功，饕餮已开始挖矿'}</Text>
          ) : !verified ? <Button title="前往测试身份验证" onPress={verify} /> : (
            <>
              <Pressable accessibilityRole="button" accessibilityState={{ expanded: dealerOpen, disabled: busy }} disabled={busy} onPress={() => {
                if (dealerOpen) setDealerId('');
                setDealerOpen(!dealerOpen);
              }} style={styles.disclosure}>
                <Text style={styles.textLink}>从试玩卡商购卡</Text>
                <Icon name={dealerOpen ? 'chevron-up' : 'chevron-down'} size={18} color={colors.cobalt} />
              </Pressable>
              {dealerOpen && <Field label="试玩卡商编号（可选）" value={dealerId} onChangeText={setDealerId} placeholder="填写卡商的试玩账号编号" maxLength={36} editable={!busy} />}
              <Button title={busy ? '正在提交' : '模拟购买闪卡'} disabled={busy || Boolean(cardId && !playerIdPattern.test(cardId))}
                onPress={() => void run({ action: 'orderCard', requestId: requestId(), dealerId: cardId || undefined }, '闪卡测试订单已生成。')} />
            </>
          )}
          <Text style={styles.captionCenter}>仅生成测试订单，无实际付款。</Text>
        </View>
      </View>
    </View>
  );
}

function Profile({ state, loading, connected, onNavigate, refresh }: {
  state: BusinessState | null; loading: boolean; connected: boolean; onNavigate: Props['onNavigate']; refresh: () => void;
}) {
  const links: { page: BusinessPage | 'history'; title: string; icon: IconName; detail?: string }[] = [
    { page: 'identity', title: '测试身份验证', icon: 'shield-account-outline', detail: state?.identity.verified ? '已验证' : '未验证' },
    { page: 'mines', title: '宝石矿机', icon: 'pickaxe' },
    { page: 'referral', title: '邀请与果树', icon: 'tree-outline' },
    { page: 'guild', title: '工会与卡商', icon: 'account-group-outline' },
    { page: 'gift', title: '赠送试算', icon: 'gift-outline' },
    { page: 'ledger', title: '宝石明细', icon: 'format-list-bulleted' },
    { page: 'history', title: '对局记录', icon: 'controller-classic-outline' },
  ];
  return (
    <View style={styles.body}>
      <Panel>
        <View style={styles.profileRow}>
          <Image source={art.gem} style={styles.profileIcon} accessible={false} />
          <View style={styles.profileCopy}>
            <Text style={styles.subheading}>试玩账号</Text>
            {state ? <Text style={styles.playerId} selectable>{state.playerId}</Text> : <Text style={styles.copy}>{connected ? loading ? '正在载入账号' : '账号暂时不可用' : '本机试玩'}</Text>}
          </View>
        </View>
        {state ? (
          <View style={styles.metrics}>
            <Metric title="试玩宝石" value={points.format(state.balance)} />
            <Metric title="闪卡模拟宝石" value={gemAmount(state.card.balanceHundredths)} />
          </View>
        ) : connected && !loading ? <Button title="重新载入" secondary onPress={refresh} /> : null}
      </Panel>
      <View style={styles.menu}>
        {links.map((item, index) => (
          <Pressable key={item.page} onPress={() => onNavigate(item.page)} accessibilityRole="button"
            style={({ pressed }) => [styles.menuRow, index > 0 && styles.separator, pressed && styles.pressed]}>
            <Icon name={item.icon} size={21} color={colors.cobalt} />
            <Text style={styles.menuLabel}>{item.title}</Text>
            {item.detail && <Text style={styles.caption}>{item.detail}</Text>}
            <Icon name="chevron-right" size={19} color={colors.muted} />
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function Metric({ title, value }: { title: string; value: string }) {
  return (
    <View style={styles.metric}>
      <Text style={styles.caption}>{title}</Text>
      <Text style={styles.metricValue}>{value}</Text>
    </View>
  );
}

function Identity({ state, run, busy, openCard }: ScreenActions & { openCard: () => void }) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [identity, setIdentity] = useState('');
  const [code, setCode] = useState('');
  const testNumber = /^TEST-([0-9]{3,8})$/.exec(phone.trim())?.[1];
  const valid = Boolean(testNumber && name.trim() === '测试玩家' && identity.trim() === `TEST-ID-${testNumber}` && code === '123456');

  if (state.identity.verified) {
    return (
      <Panel>
        <Text style={styles.subheading}>验证已完成</Text>
        <Text style={styles.copy}>绑定的测试号码为 {state.identity.phone}。</Text>
        {!state.card.order && <Button title="前往闪卡" onPress={openCard} />}
      </Panel>
    );
  }

  return (
    <Panel>
      <Text style={styles.copy}>请填写同一组测试编号。此流程无需真实手机号或身份证号码。</Text>
      <Field label="测试姓名" placeholder="测试玩家" value={name} onChangeText={setName} maxLength={4} editable={!busy} />
      <Field label="测试号码" placeholder="TEST-001" value={phone} onChangeText={setPhone} autoCapitalize="characters" maxLength={13} editable={!busy} />
      <Field label="测试证件编号" placeholder="TEST-ID-001" value={identity} onChangeText={setIdentity} autoCapitalize="characters" maxLength={16} editable={!busy} />
      <Field label="测试验证码" placeholder="123456" value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={6} editable={!busy} />
      <Button title="填入示例" secondary disabled={busy} onPress={() => { setName('测试玩家'); setPhone('TEST-001'); setIdentity('TEST-ID-001'); setCode('123456'); }} />
      <Button title={busy ? '正在验证' : '验证测试身份'} disabled={busy || !valid}
        onPress={() => void run({ action: 'verify', name: name.trim(), phone: phone.trim(), id: identity.trim(), code }, '测试身份已验证。')} />
    </Panel>
  );
}

function Mines({ state, busy, run, refresh, loading }: ScreenActions & { refresh: () => void; loading: boolean }) {
  return (
    <>
      <Panel>
        <View style={styles.splitRow}>
          <Text style={styles.subheading}>我的矿机</Text>
          <Text style={styles.fieldLabel}>{points.format(state.balance)} 试玩宝石</Text>
        </View>
        {state.mines.runs.length ? state.mines.runs.map((mine) => (
          <View key={mine.runId} style={styles.listRow}>
            <View style={styles.rowCopy}>
              <Text style={styles.rowTitle}>{state.mines.tiers.find((tier) => tier.id === mine.tier)?.name ?? '宝石矿'}</Text>
              <Text style={styles.caption}>{mine.elapsedDays} / 31 天 · 已释放 {points.format(mine.released)} / {points.format(mine.totalRelease)}</Text>
              {mine.nextReleaseAt && <Text style={styles.caption}>下次释放 {dates.format(mine.nextReleaseAt)}</Text>}
            </View>
            <Text style={styles.labelPill}>{mine.status === 'running' ? '运行中' : '已结束'}</Text>
          </View>
        )) : <Text style={styles.copy}>启动矿机后，可以在这里查看进度。</Text>}
        {state.mines.runs.length > 0 && <Button title="刷新矿机进度" secondary disabled={loading || busy} onPress={refresh} />}
      </Panel>
      <Panel>
        <Text style={styles.subheading}>选择矿机档位</Text>
        <Text style={styles.copy}>投入试玩宝石后，矿机将在 31 天内分期释放。</Text>
        {state.mines.tiers.map((tier) => (
          <View key={tier.id} style={styles.listRow}>
            <View style={styles.rowCopy}>
              <Text style={styles.rowTitle}>{tier.name}</Text>
              <Text style={styles.caption}>投入 {points.format(tier.stake)} · 共释放 {points.format(tier.totalRelease)}</Text>
            </View>
            <Button title={state.balance < tier.stake ? '余额不足' : '启动'} secondary disabled={busy || state.balance < tier.stake}
              onPress={() => void run({ action: 'startMine', tier: tier.id, requestId: requestId() }, `${tier.name}已启动。`)} />
          </View>
        ))}
      </Panel>
    </>
  );
}

function Referral({ state, busy, run }: ScreenActions) {
  const [referrerId, setReferrerId] = useState('');
  const parentId = referrerId.trim();
  const progress = state.referral.fruitAvailable ? 3 : state.referral.directQualified % 3;
  return (
    <>
      <Panel>
        <Text style={styles.subheading}>我的试玩编号</Text>
        <Text selectable style={styles.playerId}>{state.playerId}</Text>
        <Text style={styles.copy}>邀请对象可在购卡前填写这个编号。饕餮产出的直推和间推记录分别按 10% 和 5% 计入闪卡模拟宝石。</Text>
      </Panel>
      <Panel>
        <Text style={styles.subheading}>果树进度</Text>
        <Text style={styles.copy}>每 3 位直接邀请的玩家完成测试身份验证并模拟购卡，可领取 15 颗闪卡模拟宝石。</Text>
        <View style={styles.splitRow}>
          <Text style={styles.fieldLabel}>当前进度</Text>
          <Text style={styles.rowTitle}>{progress} / 3</Text>
        </View>
        <View accessible accessibilityRole="progressbar" accessibilityLabel="果树进度" accessibilityValue={{ min: 0, max: 3, now: progress }} style={styles.track}>
          <View style={[styles.fill, { width: `${progress / 3 * 100}%` }]} />
        </View>
        <View style={styles.metrics}>
          <Metric title="有效邀请" value={points.format(state.referral.directQualified)} />
          <Metric title="可领果实" value={points.format(state.referral.fruitAvailable)} />
          <Metric title="已领果实" value={points.format(state.referral.fruitClaimed)} />
        </View>
        <Button title="领取果实" disabled={busy || state.referral.fruitAvailable === 0}
          onPress={() => void run({ action: 'claimFruit', requestId: requestId() }, '已领取 15 颗闪卡模拟宝石。')} />
      </Panel>
      <Panel>
        <Text style={styles.subheading}>我的推荐人</Text>
        {state.referral.parentId ? <Text style={styles.playerId} selectable>{state.referral.parentId}</Text> : state.card.order ? (
          <Text style={styles.copy}>购卡前可以绑定推荐人。</Text>
        ) : (
          <>
            <Field label="推荐人试玩编号（可选）" value={referrerId} onChangeText={setReferrerId} placeholder="填写邀请你的人提供的编号" maxLength={36} editable={!busy} />
            <Button title="绑定推荐人" disabled={busy || parentId === state.playerId || !playerIdPattern.test(parentId)}
              onPress={() => void run({ action: 'bindReferrer', referrerId: parentId }, '已绑定推荐人。')} />
          </>
        )}
      </Panel>
    </>
  );
}

const guildStatus = { none: '未申请', pending: '审核中', approved: '已通过', rejected: '未通过' };
const guildRole = { president: '会长', vice: '副会长', member: '普通成员' };

function Guild({ state, busy, run, refresh, loading, shop }: ScreenActions & { refresh: () => void; loading: boolean; shop: () => void }) {
  const [presidentId, setPresidentId] = useState('');
  const [quantity, setQuantity] = useState('');
  const president = presidentId.trim();
  const stockCount = /^[0-9]+$/.test(quantity) ? Number(quantity) : 0;
  const validCount = Number.isInteger(stockCount) && stockCount >= 1 && stockCount <= 1000;
  const canApply = state.guild.status === 'none' || state.guild.status === 'rejected';
  return (
    <>
      <Panel>
        <View style={styles.splitRow}>
          <Text style={styles.subheading}>工会身份</Text>
          <Text style={styles.labelPill}>{guildStatus[state.guild.status]}</Text>
        </View>
        {state.guild.application && (
          <Text style={styles.copy}>{guildRole[state.guild.application.role]}申请 · 质押 {points.format(state.guild.application.pledge)} 试玩宝石</Text>
        )}
        {state.guild.membership === 'president' && <Text style={styles.copy}>副会长名额 {state.guild.viceCount} / 10</Text>}
        {canApply ? (
          <>
            <Text style={styles.fieldLabel}>可用 {points.format(state.balance)} 试玩宝石</Text>
            <Text style={styles.copy}>申请会长需质押 20,000 试玩宝石。</Text>
            <Button title="申请会长" disabled={busy || state.balance < 20000}
              onPress={() => void run({ action: 'applyGuild', requestId: requestId() }, '已提交会长申请，等待后台审核。')} />
            <Field label="已通过审核的会长编号" value={presidentId} onChangeText={setPresidentId} placeholder="填写会长的试玩账号编号" maxLength={36} editable={!busy} />
            <Text style={styles.copy}>申请副会长需质押 1,000 试玩宝石。</Text>
            <Button title="申请副会长" secondary disabled={busy || state.balance < 1000 || president === state.playerId || !playerIdPattern.test(president)}
              onPress={() => void run({ action: 'applyVice', presidentId: president, requestId: requestId() }, '已提交副会长申请，等待后台审核。')} />
          </>
        ) : <Button title="刷新审核状态" secondary disabled={busy || loading} onPress={refresh} />}
      </Panel>
      <Panel>
        <Text style={styles.subheading}>试玩卡商</Text>
        {state.dealer.level && state.dealer.unitPriceCents !== null ? (
          <>
            <View style={styles.metrics}>
              <Metric title="卡商等级" value={`${state.dealer.level} 级`} />
              <Metric title="闪卡库存" value={`${points.format(state.dealer.stock)} 张`} />
              <Metric title="进货示例单价" value={`¥${money(state.dealer.unitPriceCents)}`} />
            </View>
            <Field label="进货数量（1–1,000 张）" value={quantity} onChangeText={setQuantity} placeholder="输入数量" keyboardType="number-pad" maxLength={4} editable={!busy} />
            <Button title="提交模拟进货单" disabled={busy || !validCount}
              onPress={() => void run({ action: 'orderDealerStock', quantity: stockCount, requestId: requestId() }, '已提交模拟进货单，等待后台审核。').then((ok) => { if (ok) setQuantity(''); })} />
            {state.dealer.orders?.map((order) => (
              <View key={order.orderId} style={styles.listRow}>
                <View style={styles.rowCopy}>
                  <Text style={styles.rowTitle}>{points.format(order.quantity)} 张 · ¥{money(order.amountCents)}</Text>
                  <Text style={styles.caption}>{dates.format(order.createdAt)}</Text>
                </View>
                <Text style={styles.labelPill}>{guildStatus[order.status]}</Text>
              </View>
            ))}
          </>
        ) : <Text style={styles.copy}>工会申请通过后会开通试玩卡商。</Text>}
        <Button title="前往闪卡测试商店" secondary onPress={shop} />
      </Panel>
    </>
  );
}

function Gift({ state, busy, run }: ScreenActions) {
  const [recipient, setRecipient] = useState('');
  const [amount, setAmount] = useState('');
  const recipientId = recipient.trim();
  const enteredAmount = amount.trim();
  const decimal = /^([0-9]{1,6})(?:\.([0-9]{1,2}))?$/.exec(enteredAmount);
  const hundredths = decimal ? Number(decimal[1]) * 100 + Number((decimal[2] ?? '').padEnd(2, '0')) : 0;
  const quote = state.giftQuote?.recipientId === recipientId.toLowerCase() && state.giftQuote.amountHundredths === hundredths ? state.giftQuote : null;
  return (
    <>
      <Panel>
        <Text style={styles.copy}>输入试玩账号编号和数量，查看预计扣除、到账和手续费。</Text>
        <Field label="接收人试玩编号" value={recipient} onChangeText={setRecipient} placeholder="填写对方的试玩账号编号" maxLength={36} editable={!busy} />
        <Field label="赠送数量" value={amount} onChangeText={setAmount} placeholder="最多两位小数" keyboardType="decimal-pad" maxLength={9} editable={!busy} />
        <Button title={busy ? '正在试算' : '试算赠送'} disabled={busy || recipientId === state.playerId || !playerIdPattern.test(recipientId) || hundredths < 1 || hundredths > 10_000_000}
          onPress={() => void run({ action: 'giftQuote', recipientId, amountHundredths: hundredths })} />
        <Text style={styles.caption}>仅显示试算结果，余额不会扣减。</Text>
      </Panel>
      {quote && (
        <Panel>
          <Text style={styles.subheading}>赠送试算结果{quote.recipientRole ? ` · ${guildRole[quote.recipientRole]}` : ''}</Text>
          <View style={styles.metrics}>
            <Metric title="预计扣除" value={gemAmount(quote.debitHundredths)} />
            <Metric title="预计到账" value={gemAmount(quote.recipientHundredths)} />
            <Metric title="手续费" value={gemAmount(quote.feeHundredths)} />
          </View>
        </Panel>
      )}
    </>
  );
}

const ledgerLabel: Record<string, string> = {
  pet_reward: '饕餮挖矿产出', referral_direct: '直推模拟奖励', referral_indirect: '间推模拟奖励',
  card_refund: '闪卡退款冲回', fruit_claim: '果实领取', fruit_reversal: '果实奖励冲回',
  mine_stake: '启动矿机', mine_release: '矿机释放', guild_pledge: '工会质押', guild_release: '工会质押退回',
};

function Ledger({ state, history }: { state: BusinessState; history: () => void }) {
  return (
    <>
      <LedgerPanel title="闪卡模拟宝石" balance={gemAmount(state.card.balanceHundredths)} items={state.card.ledger} />
      <LedgerPanel title="试玩宝石" balance={points.format(state.balance)} items={state.ledger.filter((row) => row.unit === 'demoGems')} />
      <Button title="查看游戏对局记录" secondary onPress={history} />
    </>
  );
}

function LedgerPanel({ title, balance, items }: { title: string; balance: string; items: LedgerRow[] }) {
  return (
    <Panel>
      <View style={styles.splitRow}>
        <Text style={styles.subheading}>{title}</Text>
        <Text style={styles.metricValue}>{balance}</Text>
      </View>
      {items.length ? items.map((row) => (
        <View key={row.id} style={styles.listRow}>
          <View style={styles.rowCopy}>
            <Text style={styles.rowTitle}>{ledgerLabel[row.kind] ?? '余额变更'}</Text>
            <Text style={styles.caption}>{dates.format(row.createdAt)}</Text>
          </View>
          <Text style={[styles.rowTitle, row.delta > 0 ? styles.credit : styles.debit]}>
            {row.delta > 0 ? '+' : ''}{row.unit === 'cardHundredths' ? gemAmount(row.delta) : points.format(row.delta)}
          </Text>
        </View>
      )) : <Text style={styles.copy}>暂无业务流水。</Text>}
    </Panel>
  );
}

const styles = StyleSheet.create({
  heading: { minHeight: 60, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  back: { width: 44, minHeight: 44, justifyContent: 'center', alignItems: 'center', borderRadius: 22 },
  headingSpace: { width: 44 },
  headingTitle: { flex: 1, textAlign: 'center', color: colors.ink, fontSize: 29, fontWeight: '900', fontFamily: headingFont },
  body: { paddingHorizontal: 15, paddingTop: 6, paddingBottom: 12, gap: 12 },
  panel: { padding: 14, gap: 12, backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.border },
  subheading: { color: colors.ink, fontFamily: headingFont, fontWeight: '900', fontSize: 21 },
  copy: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  caption: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  captionCenter: { color: colors.muted, fontSize: 12, lineHeight: 18, textAlign: 'center' },
  field: { gap: 5 },
  fieldLabel: { fontSize: 13, fontWeight: '700', color: colors.ink },
  input: { minHeight: 46, borderColor: colors.border, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: colors.white, color: colors.ink, fontSize: 14 },
  button: { backgroundColor: colors.cobalt, borderColor: colors.cobalt, borderWidth: 1, alignItems: 'center', justifyContent: 'center', minHeight: 46, borderRadius: 23, paddingHorizontal: 14, paddingVertical: 7 },
  buttonSecondary: { backgroundColor: colors.paleBlue, borderColor: '#ccdbef', borderRadius: 14 },
  buttonText: { fontWeight: '800', fontSize: 15, textAlign: 'center', color: colors.white },
  buttonTextSecondary: { color: colors.cobalt },
  disabled: { opacity: 0.58 },
  pressed: { opacity: 0.68 },
  feedback: { marginHorizontal: 15, marginBottom: 8, padding: 10, borderRadius: 10, color: colors.ink, backgroundColor: colors.paleBlue, fontSize: 13, lineHeight: 19 },
  feedbackError: { color: colors.warning, backgroundColor: '#f3e4d9' },
  cardPriceArea: { alignItems: 'center', paddingTop: 4, paddingBottom: 13, gap: 6 },
  priceRow: { flexDirection: 'row', alignItems: 'baseline', gap: 3 },
  cardPrice: { fontSize: 79, lineHeight: 82, letterSpacing: -3, fontWeight: '900', color: colors.cobalt, fontFamily: headingFont },
  currency: { fontSize: 45, lineHeight: 56, fontWeight: '900', color: colors.cobalt },
  cardLimit: { color: colors.ink, fontWeight: '800', fontSize: 14, backgroundColor: '#f8e2c2', borderColor: '#dfbf94', borderWidth: 1, paddingHorizontal: 15, paddingVertical: 4, borderRadius: 22 },
  featureArt: { width: '100%', height: 323, backgroundColor: '#ecdfc8' },
  cardDetails: { paddingHorizontal: 14, marginTop: -19, gap: 10 },
  petPanel: { padding: 13, gap: 9, backgroundColor: colors.background, borderWidth: 1, borderColor: colors.border, borderRadius: 17 },
  petTitle: { color: colors.ink, textAlign: 'center', fontSize: 27, fontWeight: '900', fontFamily: headingFont },
  petDays: { color: colors.ink, fontSize: 24, fontWeight: '900', fontVariant: ['tabular-nums'] },
  petUnits: { color: colors.ink, fontSize: 14, fontWeight: '800' },
  track: { width: '100%', height: 12, borderRadius: 8, backgroundColor: '#e7dfd3', borderColor: colors.border, borderWidth: 1, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 8, backgroundColor: colors.cobalt },
  petTotal: { flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', paddingVertical: 6, borderWidth: 1, borderColor: colors.border, borderRadius: 10 },
  gemIcon: { width: 24, height: 27, borderRadius: 5 },
  petValue: { fontSize: 23, fontWeight: '900', color: colors.cobalt },
  cardOrder: { gap: 6, paddingBottom: 4 },
  centerNotice: { backgroundColor: colors.paleBlue, borderRadius: 18, textAlign: 'center', padding: 13, fontSize: 14, fontWeight: '800', color: colors.cobalt },
  disclosure: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 2 },
  textLink: { color: colors.cobalt, fontWeight: '700', fontSize: 13 },
  profileRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  profileIcon: { width: 42, height: 48, borderRadius: 8 },
  profileCopy: { flex: 1, gap: 4 },
  playerId: { fontSize: 12, color: colors.cobalt, lineHeight: 18, fontVariant: ['tabular-nums'] },
  metrics: { flexDirection: 'row', gap: 8 },
  metric: { flex: 1, gap: 3, paddingVertical: 8, paddingHorizontal: 7, backgroundColor: '#f1e8d9', borderRadius: 9 },
  metricValue: { color: colors.cobalt, fontSize: 21, fontWeight: '900', fontVariant: ['tabular-nums'] },
  menu: { paddingHorizontal: 12, backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.border },
  menuRow: { flexDirection: 'row', minHeight: 52, alignItems: 'center', gap: 10 },
  separator: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  menuLabel: { flex: 1, color: colors.ink, fontSize: 15, fontWeight: '700' },
  splitRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  listRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, minHeight: 46, paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  rowCopy: { flex: 1, gap: 3 },
  rowTitle: { color: colors.ink, fontWeight: '800', fontSize: 14 },
  labelPill: { color: colors.cobalt, backgroundColor: colors.paleBlue, borderRadius: 16, overflow: 'hidden', paddingVertical: 4, paddingHorizontal: 8, fontSize: 12, fontWeight: '700' },
  credit: { color: colors.cobalt },
  debit: { color: colors.warning },
});
