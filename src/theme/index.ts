import type { TextStyle } from 'react-native';

/** Warm dark palette carried over from the original Lex web app. */
export const colors = {
  bg: '#292524',
  surface: '#463a2f',
  surfaceStrong: '#3f342a',
  border: '#665340',
  borderStrong: '#7b6149',
  text: '#f4e9d7',
  textMuted: '#d5c2a6',
  textSubtle: '#b79e81',
  /** Previous/next sentences around the one being read. */
  textContext: 'rgba(117, 98, 79, 0.72)',
  gold: '#c78d3b',
  goldSoft: '#ddb06d',
  onGold: '#362713',
  button: '#6e5b49',
  buttonPressed: '#816a54',
  progressTrack: 'rgba(102, 83, 64, 0.85)',
  tokenSeen: 'rgba(123, 97, 73, 0.14)',
  tokenSeenBorder: 'rgba(123, 97, 73, 0.45)',
  tokenLearning: 'rgba(199, 141, 59, 0.28)',
  tokenFocused: 'rgba(102, 83, 64, 0.48)',
  tokenFocusedBorder: 'rgba(221, 176, 109, 0.75)',
  danger: '#fca5a5',
  dangerBg: 'rgba(239, 68, 68, 0.12)',
  dangerBorder: 'rgba(248, 113, 113, 0.45)',
} as const;

export const fonts = {
  light: 'Merriweather_300Light',
  regular: 'Merriweather_400Regular',
  italic: 'Merriweather_400Regular_Italic',
  medium: 'Merriweather_500Medium',
  bold: 'Merriweather_700Bold',
} as const;

export const type = {
  title: { fontFamily: fonts.bold, fontSize: 26, color: colors.text },
  heading: { fontFamily: fonts.bold, fontSize: 17, color: colors.text },
  body: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 24, color: colors.text },
  muted: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 20, color: colors.textMuted },
  label: { fontFamily: fonts.regular, fontSize: 11, letterSpacing: 0.8, color: colors.textSubtle, textTransform: 'uppercase' },
  sentence: { fontFamily: fonts.medium, fontSize: 24, lineHeight: 40, color: colors.text },
  context: { fontFamily: fonts.regular, fontSize: 16, lineHeight: 27, color: colors.textContext },
} satisfies Record<string, TextStyle>;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const radius = { sm: 6, md: 10, lg: 14, pill: 999 } as const;
