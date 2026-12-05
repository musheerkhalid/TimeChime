import { useColorScheme } from 'react-native';
import type { ThemeMode } from '../core/types';

export interface ThemeColors {
  windowBackground: string;
  surfaceBackground: string;
  surfaceHover: string;
  cardBackground: string;
  border: string;
  cardBorder: string;
  headerBackground: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  accent: string;
  accentHover: string;
  accentForeground: string;
  accentSubtle: string;
  success: string;
  successSubtle: string;
  warning: string;
  warningSubtle: string;
  danger: string;
  dangerSubtle: string;
  tagBackground: string;
  tagForeground: string;
  inputBackground: string;
  inputBorder: string;
  sliderTrack: string;
}

export const DARK_COLORS: ThemeColors = {
  windowBackground: '#18181B',
  surfaceBackground: '#27272A',
  surfaceHover: '#3F3F46',
  cardBackground: '#202023',
  border: '#3F3F46',
  cardBorder: '#323238',
  headerBackground: '#1E1E22',
  textPrimary: '#F4F4F5',
  textSecondary: '#A1A1AA',
  textMuted: '#71717A',
  accent: '#3B82F6',
  accentHover: '#2563EB',
  accentForeground: '#FFFFFF',
  accentSubtle: '#1E3A8A',
  success: '#10B981',
  successSubtle: '#064E3B',
  warning: '#F59E0B',
  warningSubtle: '#4B3306',
  danger: '#EF4444',
  dangerSubtle: '#451212',
  tagBackground: '#374151',
  tagForeground: '#93C5FD',
  inputBackground: '#1F1F23',
  inputBorder: '#3F3F46',
  sliderTrack: '#3F3F46',
};

export const LIGHT_COLORS: ThemeColors = {
  windowBackground: '#F8FAFC',
  surfaceBackground: '#FFFFFF',
  surfaceHover: '#F1F5F9',
  cardBackground: '#FFFFFF',
  border: '#E2E8F0',
  cardBorder: '#E2E8F0',
  headerBackground: '#FFFFFF',
  textPrimary: '#0F172A',
  textSecondary: '#475569',
  textMuted: '#94A3B8',
  accent: '#2563EB',
  accentHover: '#1D4ED8',
  accentForeground: '#FFFFFF',
  accentSubtle: '#DBEAFE',
  success: '#059669',
  successSubtle: '#D1FAE5',
  warning: '#D97706',
  warningSubtle: '#FEF3C7',
  danger: '#DC2626',
  dangerSubtle: '#FEE2E2',
  tagBackground: '#EFF6FF',
  tagForeground: '#1D4ED8',
  inputBackground: '#FFFFFF',
  inputBorder: '#CBD5E1',
  sliderTrack: '#E2E8F0',
};

export function useThemeColors(themeMode: ThemeMode): {
  colors: ThemeColors;
  resolvedTheme: 'dark' | 'light';
} {
  const systemScheme = useColorScheme();
  const resolvedTheme: 'dark' | 'light' =
    themeMode === 'system' ? (systemScheme === 'light' ? 'light' : 'dark') : themeMode;
  return {
    colors: resolvedTheme === 'dark' ? DARK_COLORS : LIGHT_COLORS,
    resolvedTheme,
  };
}
