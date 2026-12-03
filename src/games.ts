export type GameId = 'escape' | 'guardian' | 'gold' | 'boxes'
export type GameMode = 'normal' | 'hard'

export const startingBalance = 500

interface Game {
  id: GameId
  name: string
  short: string
  description: string
  color: string
  darkColor: string
  symbol: string
  modes: readonly GameMode[]
}

interface RoundResult {
  won: boolean
  payout: number
  winningChoices: number[]
  message: string
}

const roomStakes = [1, 5, 10, 20, 50, 100] as const
const boxStakes = [...roomStakes, 500, 1000] as const
const boxSelectionCount = 15
const escapeRooms = ['观测舱', '导航舱', '动力舱', '休眠舱', '货运舱', '机修舱', '通讯舱', '医疗舱']
const guardianRooms = ['北辰', '青芒', '飞羽', '浮光', '风帆', '长弦', '织云', '银汐']
const goldMountains = ['赤岩山', '琉光山', '青岚山', '飞泉山', '云栖山', '雾岭山']
const hardMountains = goldMountains.slice(0, 2)
const boxLabels = Array.from({ length: 30 }, (_, index) => String(index + 1).padStart(2, '0'))

const poolRule = '每处都有模拟参与者。胜出返还投入，并按投入占胜出方总投入的比例分得落选方宝石，分得数量向下取整。'
const sharedPoolRule = '每位玩家只能选一处。胜出返还投入，同时按投入份额瓜分落选方的宝石。无人胜出时退回所有玩家的投入。'

export const games: Record<GameId, Game> = {
  escape: {
    id: 'escape',
    name: '大逃生',
    short: '选一间安全舱',
    description: '选一间舱室，在星暴来临前找到安全位置。',
    color: '#ffb87c',
    darkColor: '#42272b',
    symbol: '✦',
    modes: ['normal', 'hard'],
  },
  guardian: {
    id: 'guardian',
    name: '神尊护体',
    short: '寻找护盾覆盖的航标',
    description: '选一座航标，看看这轮护盾会覆盖哪些位置。',
    color: '#9cebea',
    darkColor: '#173b48',
    symbol: '◇',
    modes: ['normal'],
  },
  gold: {
    id: 'gold',
    name: '点石成金',
    short: '猜哪一座山会亮起',
    description: '选一座山峰，猜中吸收金光的位置。',
    color: '#ffd884',
    darkColor: '#4c3528',
    symbol: '▲',
    modes: ['normal', 'hard'],
  },
  boxes: {
    id: 'boxes',
    name: '宝石盲盒',
    short: '从 30 个盒子选 15 个',
    description: '从 30 个星匣中选 15 个，找到唯一装着宝石的星匣。',
    color: '#cfb2ff',
    darkColor: '#35274b',
    symbol: '✧',
    modes: ['normal'],
  },
}

export function getChoices(gameId: GameId, mode: GameMode): readonly string[] {
  if (!games[gameId].modes.includes(mode)) throw new RangeError('这个玩法没有该模式。')

  switch (gameId) {
    case 'escape':
      return escapeRooms
    case 'guardian':
      return guardianRooms
    case 'gold':
      return mode === 'hard' ? hardMountains : goldMountains
    case 'boxes':
      return boxLabels
  }
}

export function getMaxSelections(gameId: GameId): number {
  return gameId === 'boxes' ? boxSelectionCount : 1
}

export function getAllowedStakes(gameId: GameId): readonly number[] {
  return gameId === 'boxes' ? boxStakes : roomStakes
}

export function getGameRule(gameId: GameId, mode: GameMode, shared = false): string {
  const pool = shared ? sharedPoolRule : poolRule
  switch (gameId) {
    case 'escape':
      return `8 个房间随机淘汰 ${mode === 'hard' ? 4 : 1} 个。${pool}`
    case 'guardian':
      return `8 个房间随机保护 1 到 7 个。${pool}`
    case 'gold':
      return `${mode === 'hard' ? 2 : 6} 座山峰随机点亮一座。${pool}`
    case 'boxes':
      return '30 个星匣中只有 1 个装有宝石。选满 15 个，猜中时返还两倍投入。'
  }
}

function randomIndex(length: number, random: () => number): number {
  const value = random()
  if (!(value >= 0 && value < 1)) throw new RangeError('随机值须大于等于 0 且小于 1。')
  return Math.floor(value * length)
}

function drawChoices(choices: readonly number[], count: number, random: () => number): number[] {
  const remaining = [...choices]
  const drawn: number[] = []

  for (let draw = 0; draw < count; draw += 1) {
    const index = randomIndex(remaining.length, random)
    drawn.push(...remaining.splice(index, 1))
  }

  return drawn.sort((left, right) => left - right)
}

function drawWinners(
  gameId: GameId,
  mode: GameMode,
  choices: readonly number[],
  random: () => number,
): number[] {
  if (gameId === 'escape') {
    const eliminated = drawChoices(choices, mode === 'hard' ? 4 : 1, random)
    return choices.filter(choice => !eliminated.includes(choice))
  }

  const count = gameId === 'guardian' ? 1 + randomIndex(choices.length - 1, random) : 1
  return drawChoices(choices, count, random)
}

export function drawRoundWinningChoices(
  gameId: GameId,
  mode: GameMode,
  random: () => number = Math.random,
): number[] {
  return drawWinners(gameId, mode, getChoices(gameId, mode).map((_, index) => index), random)
}

function calculatePoolPayout(
  choices: readonly number[],
  winners: ReadonlySet<number>,
  stake: number,
  random: () => number,
): number {
  let winningTotal = stake
  let losingTotal = 0

  for (const choice of choices) {
    const simulatedStake = 5 + randomIndex(56, random)
    if (winners.has(choice)) {
      winningTotal += simulatedStake
    } else {
      losingTotal += simulatedStake
    }
  }

  return stake + Math.floor(losingTotal * stake / winningTotal)
}

export function settleRound(
  gameId: GameId,
  mode: GameMode,
  selections: readonly number[],
  stake: number,
  random: () => number = Math.random,
): RoundResult {
  const choices = getChoices(gameId, mode).map((_, index) => index)
  const selectionCount = getMaxSelections(gameId)
  const picks = [...new Set(selections)]

  if (!getAllowedStakes(gameId).includes(stake)) throw new RangeError('请选择有效的投入档位。')
  if (
    selections.length !== selectionCount ||
    picks.length !== selectionCount ||
    picks.some(choice => !choices.includes(choice))
  ) {
    throw new RangeError(gameId === 'boxes' ? '请选择 15 个不同的星匣。' : '请选择一个有效位置。')
  }

  const winningChoices = drawWinners(gameId, mode, choices, random)
  const winners = new Set(winningChoices)
  const won = picks.some(choice => winners.has(choice))

  if (gameId === 'boxes') {
    return {
      won,
      payout: won ? stake * 2 : 0,
      winningChoices,
      message: won ? '找到宝石星匣，返还两倍投入。' : '本轮没找到宝石星匣。',
    }
  }

  return {
    won,
    payout: won ? calculatePoolPayout(choices, winners, stake, random) : 0,
    winningChoices,
    message: won ? '本轮胜出，按投入份额结算模拟奖池。' : '所选位置本轮未胜出。',
  }
}
