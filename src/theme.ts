import { Platform } from 'react-native';

export const colors = {
  canvas: '#e9e2d6',
  background: '#fcf6ea',
  surface: '#fffaf0',
  border: '#d9c9b5',
  ink: '#122944',
  muted: '#5c6570',
  cobalt: '#174b9a',
  paleBlue: '#e4edf9',
  brass: '#ab753e',
  warning: '#924526',
  white: '#fffdf8',
};

export const headingFont = Platform.select({
  ios: 'Songti SC',
  android: 'serif',
  web: '"Songti SC", "Noto Serif CJK SC", "SimSun", serif',
});

export const art = {
  lobby: require('../assets/cards/lobby.jpg'),
  round: require('../assets/cards/round.jpg'),
  ridge: require('../assets/cards/ridge.jpg'),
  taotie: require('../assets/cards/taotie.jpg'),
  gem: require('../assets/cards/gem.jpg'),
  escape: require('../assets/cards/escape.jpg'),
  guardian: require('../assets/cards/guardian.jpg'),
  gold: require('../assets/cards/gold.jpg'),
  boxes: require('../assets/cards/boxes.jpg'),
};

export function requestId() {
  return globalThis.crypto?.randomUUID?.()
    ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}
