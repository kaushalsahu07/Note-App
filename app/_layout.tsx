import React, { useState, useEffect } from 'react';
import { View } from 'react-native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { CustomAlertProvider } from '../components/CustomAlert';
import { ThemeProvider } from '../context/ThemeContext';
import { useNotebookTheme } from '../context/NotebookTheme';
import E2EESetupDialog from '../components/E2EESetupDialog';
import SplashScreen from '../components/SplashScreen';
import {
  isVaultLocked, verifyE2EEPassphrase, setSessionPassphrase,
  notifyNotesChanged, upgradeVaultEncryptionIfNeeded,
} from '../utils/storage';
import { startAutoSync } from '../utils/cloudSync';

function AppStack() {
  const { colors, isDark } = useNotebookTheme();
  const [isLocked, setIsLocked] = useState(false);
  const [checkingE2EE, setCheckingE2EE] = useState(true);
  const [splashVisible, setSplashVisible] = useState(true);

  useEffect(() => {
    checkE2EELock();
  }, []);

  const checkE2EELock = async () => {
    try {
      const locked = await isVaultLocked();
      setIsLocked(locked);
      if (!locked) void startAutoSync();
    } catch {
      setIsLocked(true);
    } finally {
      setCheckingE2EE(false);
    }
  };

  const handleUnlock = async (passphrase: string): Promise<boolean> => {
    const valid = await verifyE2EEPassphrase(passphrase);
    if (!valid) return false;
    setSessionPassphrase(passphrase);
    setIsLocked(false);
    void notifyNotesChanged()
      .then(() => upgradeVaultEncryptionIfNeeded(passphrase))
      .catch(err => console.warn('Vault encryption upgrade skipped:', err))
      .finally(() => void startAutoSync());
    return true;
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      {!checkingE2EE && !isLocked && (
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: {
            backgroundColor: colors.background,
          },
        }}
      >
        {/* Home screen — notes grid */}
        <Stack.Screen name="index" />

        {/* Type picker modal — shown before creating any item */}
        <Stack.Screen
          name="select-type"
          options={{ presentation: 'modal' }}
        />

        {/* Create screens */}
        <Stack.Screen
          name="new"
          options={{ presentation: 'modal' }}
        />
        <Stack.Screen
          name="new-todo"
          options={{ presentation: 'modal' }}
        />

        {/* Archive screen */}
        <Stack.Screen
          name="archive"
          options={{ presentation: 'modal' }}
        />

        {/* View / read a note */}
        <Stack.Screen
          name="note/[id]"
          options={{ presentation: 'modal' }}
        />

        {/* Edit a to-do list */}
        <Stack.Screen
          name="edit/todo/[id]"
          options={{ presentation: 'modal' }}
        />
      </Stack>
      )}

      {/* E2EE unlock dialog — shown on app start if E2EE is enabled */}
      <E2EESetupDialog
        visible={isLocked && !checkingE2EE}
        mode="unlock"
        onSubmit={handleUnlock}
      />

      {/* Animated Splash Screen Overlay */}
      {splashVisible && (
        <SplashScreen
          isReady={!checkingE2EE}
          onAnimationComplete={() => setSplashVisible(false)}
        />
      )}
    </View>
  );
}

export default function Layout() {
  return (
    <ThemeProvider>
      <CustomAlertProvider>
        <AppStack />
      </CustomAlertProvider>
    </ThemeProvider>
  );
}
