import { useMemo } from 'react';
import { useFonts } from 'expo-font';
import { DMSans_400Regular } from '@expo-google-fonts/dm-sans/400Regular';
import { DMSans_700Bold } from '@expo-google-fonts/dm-sans/700Bold';
import { useTheme } from './ThemeContext';

const FONTS = { DMSans_400Regular, DMSans_700Bold };

export { NOTEBOOK_COLORS } from '../constants/Colors';
export const NOTEBOOK_INK = '#242023';
export const NOTEBOOK_ACTION = '#FEF8AB';

export function notebookTypography(loaded: boolean) {
  return {
    regular: loaded ? { fontFamily: 'DMSans_400Regular' } : {},
    bold: loaded ? { fontFamily: 'DMSans_700Bold' } : { fontWeight: '700' as const },
  };
}

export function useNotebookTheme() {
  const { colors: theme, isDark } = useTheme();
  const colors = useMemo(() => ({
    ...theme,
    background: isDark ? '#101012' : '#F8F7F4',
    surfaceSolid: isDark ? '#202023' : '#FFFFFF',
    text: isDark ? '#FAFAFA' : '#171719',
    icon: isDark ? '#B7B7BE' : '#53535B',
    border: isDark ? '#424248' : '#D9D8DE',
    accent: isDark ? NOTEBOOK_ACTION : '#363623',
    glassLight: isDark ? '#28282C' : '#EDECEF',
  }), [theme, isDark]);
  const [fontsLoaded] = useFonts(FONTS);
  return { colors, isDark, fontsLoaded };
}
