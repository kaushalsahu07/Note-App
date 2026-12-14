import { CustomAlert as Alert } from './CustomAlert';
import React, { useMemo, useState, useEffect } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, Platform } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import Constants from 'expo-constants';
import { createBackup, restoreFromBackup } from '../utils/backupRestore';
import {
  isE2EEEnabled, setupE2EE, disableE2EE, changeE2EEPassphrase,
  verifyE2EEPassphrase,
} from '../utils/storage';
import PasswordManager from './PasswordManager';
import E2EESetupDialog from './E2EESetupDialog';
import ExportFormatDialog from './ExportFormatDialog';
import CloudSyncDialog from './CloudSyncDialog';
import { Colors } from '../constants/Colors';
import { useTheme } from '../context/ThemeContext';
import {
  NOTEBOOK_COLORS, NOTEBOOK_INK, notebookTypography, useNotebookTheme,
} from '../context/NotebookTheme';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { isLoggedIn, getLastSyncTime, isAutoSyncEnabled } from '../utils/syncConfig';
import { getNextSyncInfo } from '../utils/cloudSync';

interface SettingRowProps {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  tileColor: string;
  label: string;
  description?: string;
  onPress: () => void;
  styles: ReturnType<typeof makeStyles>;
  colors: typeof Colors.dark;
}

function SettingRow({ icon, tileColor, label, description, onPress, colors, styles }: SettingRowProps) {
  return (
    <TouchableOpacity style={styles.settingRow} accessibilityRole="button" onPress={onPress} activeOpacity={0.75}>
      <View style={[styles.rowIcon, { backgroundColor: tileColor }]}>
        <Ionicons name={icon} size={19} color={NOTEBOOK_INK} />
      </View>
      <View style={styles.rowContent}>
        <Text style={styles.rowLabel}>{label}</Text>
        {description && <Text style={styles.rowDesc}>{description}</Text>}
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.icon} style={{ opacity: 0.5 }} />
    </TouchableOpacity>
  );
}

export default function Settings({ onClose }: { onClose: () => void }) {
  const { toggleTheme } = useTheme();
  const { colors, isDark, fontsLoaded } = useNotebookTheme();
  const insets = useSafeAreaInsets();
  const topInset = Platform.OS === 'ios' ? 8 : Math.max(insets.top, 12);
  const styles = useMemo(() => makeStyles(colors, fontsLoaded, topInset, insets.bottom), [colors, fontsLoaded, topInset, insets.bottom]);

  // E2EE state
  const [e2eeEnabled, setE2eeEnabled] = useState(false);
  const [e2eeDialogVisible, setE2eeDialogVisible] = useState(false);
  const [e2eeDialogMode, setE2eeDialogMode] = useState<'setup' | 'unlock' | 'change' | 'disable'>('setup');
  const [exportDialogVisible, setExportDialogVisible] = useState(false);
  const [restorePassphraseDialog, setRestorePassphraseDialog] = useState(false);

  // Cloud Sync state
  const [cloudSyncDialogVisible, setCloudSyncDialogVisible] = useState(false);
  const [syncLoggedIn, setSyncLoggedIn] = useState(false);
  const [syncStatusText, setSyncStatusText] = useState('Not set up');
  const [autoSyncText, setAutoSyncText] = useState('');

  useEffect(() => {
    checkE2EEStatus();
    loadSyncStatus();
  }, []);

  const checkE2EEStatus = async () => {
    const enabled = await isE2EEEnabled();
    setE2eeEnabled(enabled);
  };

  const loadSyncStatus = async () => {
    try {
      const loggedIn = await isLoggedIn();
      setSyncLoggedIn(loggedIn);
      if (loggedIn) {
        const lastSync = await getLastSyncTime();
        if (lastSync) {
          const d = new Date(lastSync);
          const now = new Date();
          const diffMs = now.getTime() - d.getTime();
          const diffMins = Math.floor(diffMs / 60000);
          if (diffMins < 1) setSyncStatusText('Synced just now');
          else if (diffMins < 60) setSyncStatusText(`Synced ${diffMins}m ago`);
          else {
            const diffHours = Math.floor(diffMins / 60);
            if (diffHours < 24) setSyncStatusText(`Synced ${diffHours}h ago`);
            else setSyncStatusText(`Synced ${Math.floor(diffHours / 24)}d ago`);
          }
        } else {
          setSyncStatusText('Not synced yet');
        }

        const autoEnabled = await isAutoSyncEnabled();
        if (autoEnabled) {
          const nextSync = await getNextSyncInfo();
          if (nextSync) {
            setAutoSyncText(`Auto-sync in ${nextSync.hoursLeft}h ${nextSync.minutesLeft}m`);
          } else {
            setAutoSyncText('Auto-sync enabled');
          }
        } else {
          setAutoSyncText('');
        }
      } else {
        setSyncStatusText('Not set up');
        setAutoSyncText('');
      }
    } catch {
      setSyncStatusText('Not set up');
      setAutoSyncText('');
    }
  };

  // ─── E2EE handlers ─────────────────────────────────────────────────

  const handleEnableE2EE = () => {
    setE2eeDialogMode('setup');
    setE2eeDialogVisible(true);
  };

  const handleDisableE2EE = () => {
    setE2eeDialogMode('disable');
    setE2eeDialogVisible(true);
  };

  const handleChangePassphrase = () => {
    setE2eeDialogMode('change');
    setE2eeDialogVisible(true);
  };

  const handleE2EESubmit = async (passphrase: string, newPassphrase?: string): Promise<boolean> => {
    if (e2eeDialogMode === 'setup') {
      const success = await setupE2EE(passphrase);
      if (success) {
        setE2eeEnabled(true);
        setE2eeDialogVisible(false);
        Alert.alert('🔒 E2EE Enabled', 'All your notes and passwords are now encrypted at rest.');
      }
      return success;
    }

    if (e2eeDialogMode === 'disable') {
      const valid = await verifyE2EEPassphrase(passphrase);
      if (!valid) return false;
      const success = await disableE2EE(passphrase);
      if (success) {
        setE2eeEnabled(false);
        setE2eeDialogVisible(false);
        Alert.alert('🔓 E2EE Disabled', 'Encryption has been removed. Data is stored as plaintext.');
      }
      return success;
    }

    if (e2eeDialogMode === 'change' && newPassphrase) {
      const success = await changeE2EEPassphrase(passphrase, newPassphrase);
      if (success) {
        setE2eeDialogVisible(false);
        Alert.alert('✅ Passphrase Changed', 'Your encryption passphrase has been updated.');
      }
      return success;
    }

    return false;
  };

  // ─── Backup / Restore handlers ─────────────────────────────────────

  const handleBackup = async () => {
    if (e2eeEnabled) {
      // Show format choice dialog
      setExportDialogVisible(true);
    } else {
      // No E2EE — just create plaintext backup
      const success = await createBackup(false);
      if (success) {
        Alert.alert('Backup Created', 'Your data has been backed up successfully.');
      }
    }
  };

  const handleExportFormat = async (encrypted: boolean) => {
    setExportDialogVisible(false);
    const success = await createBackup(encrypted);
    if (success) {
      Alert.alert(
        'Backup Created',
        encrypted
          ? 'Your encrypted backup has been created. You\'ll need your passphrase to restore it.'
          : 'Your data has been backed up successfully.'
      );
    }
  };

  const handleRestore = async () => {
    Alert.alert('Restore Data', 'This will overwrite your current data. Continue?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Restore', style: 'destructive',
        onPress: async () => {
          const result = await restoreFromBackup();
          if (result === 'needs_passphrase') {
            // Show passphrase dialog for encrypted backup
            setRestorePassphraseDialog(true);
          }
        }
      }
    ]);
  };

  const handleRestorePassphrase = async (passphrase: string): Promise<boolean> => {
    const result = await restoreFromBackup(passphrase);
    if (result === true) {
      setRestorePassphraseDialog(false);
      return true;
    }
    return false;
  };

  return (
    <View style={styles.container}>
      <StatusBar style={isDark ? 'light' : 'dark'} />

      {/* Handle bar */}
      <View style={styles.handleBar} />

      {/* Header */}
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.title}>Settings</Text>
        <TouchableOpacity style={styles.closeBtn} accessibilityRole="button" accessibilityLabel="Close settings" onPress={onClose} activeOpacity={0.8}>
          <Ionicons name="close" size={20} color={colors.icon} />
        </TouchableOpacity>
      </View>

      <ScrollView style={styles.scroller} showsVerticalScrollIndicator={false} contentContainerStyle={styles.scroll}>

        {/* Appearance section */}
        <Text accessibilityRole="header" style={styles.sectionLabel}>Appearance</Text>
        <View style={styles.card}>
          <TouchableOpacity style={styles.settingRow} accessibilityRole="switch" accessibilityState={{ checked: isDark }} accessibilityLabel="Dark mode" onPress={toggleTheme} activeOpacity={0.8}>
            <View style={[styles.rowIcon, { backgroundColor: NOTEBOOK_COLORS[3] }]}>
              <Ionicons name={isDark ? 'moon-outline' : 'sunny-outline'} size={19} color={NOTEBOOK_INK} />
            </View>
            <View style={styles.rowContent}>
              <Text style={styles.rowLabel}>{isDark ? 'Dark Mode' : 'Light Mode'}</Text>
              <Text style={styles.rowDesc}>Switch to {isDark ? 'light' : 'dark'} mode</Text>
            </View>
            <View style={[styles.themeToggle, isDark && styles.themeToggleDark]}>
              <View style={[styles.themeToggleKnob, isDark && styles.themeToggleKnobDark]} />
            </View>
          </TouchableOpacity>
        </View>

        {/* Security section */}
        <Text accessibilityRole="header" style={styles.sectionLabel}>Security</Text>
        <View style={styles.card}>
          <PasswordManager renderTrigger={(open, biometricEnabled) => (
            <SettingRow
              icon="key-outline"
              tileColor={NOTEBOOK_COLORS[0]}
              label="Password Manager"
              description={biometricEnabled ? 'Biometric lock enabled' : 'Manage saved passwords'}
              onPress={open}
              colors={colors}
              styles={styles}
            />
          )} />
        </View>

        {/* E2EE section */}
        <Text accessibilityRole="header" style={styles.sectionLabel}>Encryption</Text>
        <View style={styles.card}>
          {/* Status indicator */}
          <View style={styles.e2eeStatusRow}>
            <View style={[
              styles.rowIcon,
              { backgroundColor: e2eeEnabled ? NOTEBOOK_COLORS[1] : NOTEBOOK_COLORS[2] }
            ]}>
              <Ionicons
                name={e2eeEnabled ? 'shield-checkmark' : 'shield-outline'}
                size={20}
                color={NOTEBOOK_INK}
              />
            </View>
            <View style={styles.rowContent}>
              <Text style={styles.rowLabel}>End-to-End Encryption</Text>
              <Text style={[styles.rowDesc, e2eeEnabled && { color: colors.success }]}>
                {e2eeEnabled ? 'Active: data encrypted at rest' : 'Disabled: data stored as plaintext'}
              </Text>
            </View>
            <View style={[
              styles.e2eeStatusBadge,
              { backgroundColor: e2eeEnabled ? NOTEBOOK_COLORS[1] : NOTEBOOK_COLORS[2] }
            ]}>
              <Text style={[
                styles.e2eeStatusBadgeText,
                { color: NOTEBOOK_INK }
              ]}>
                {e2eeEnabled ? 'ON' : 'OFF'}
              </Text>
            </View>
          </View>

          <View style={styles.separator} />

          {/* Enable/Disable toggle */}
          {e2eeEnabled ? (
            <>
              <SettingRow
                icon="key-outline"
                tileColor={NOTEBOOK_COLORS[3]}
                label="Change Passphrase"
                description="Update your master passphrase"
                onPress={handleChangePassphrase}
                colors={colors} styles={styles}
              />
              <View style={styles.separator} />
              <SettingRow
                icon="shield-outline"
                tileColor={NOTEBOOK_COLORS[2]}
                label="Disable E2EE"
                description="Decrypt and remove encryption"
                onPress={handleDisableE2EE}
                colors={colors} styles={styles}
              />
            </>
          ) : (
            <SettingRow
              icon="shield-checkmark"
              tileColor={NOTEBOOK_COLORS[1]}
              label="Enable E2EE"
              description="Encrypt all notes & passwords"
              onPress={handleEnableE2EE}
              colors={colors} styles={styles}
            />
          )}
        </View>

        {/* Cloud Sync section */}
        <Text accessibilityRole="header" style={styles.sectionLabel}>Cloud sync</Text>
        <View style={styles.card}>
          <SettingRow
            icon="cloud-outline"
            tileColor={NOTEBOOK_COLORS[4]}
            label="Cloud Sync"
            description={syncLoggedIn ? syncStatusText : 'Sign in to sync your data'}
            onPress={() => setCloudSyncDialogVisible(true)}
            colors={colors} styles={styles}
          />
          {syncLoggedIn && autoSyncText ? (
            <>
              <View style={styles.separator} />
              <View style={styles.autoSyncInfo}>
                <View style={[styles.rowIcon, { backgroundColor: NOTEBOOK_COLORS[1] }]}>
                  <Ionicons name="sync-outline" size={19} color={NOTEBOOK_INK} />
                </View>
                <View style={styles.rowContent}>
                  <Text style={styles.rowLabel}>Auto-Sync</Text>
                  <Text style={styles.rowDesc}>{autoSyncText}</Text>
                </View>
                <View style={[styles.e2eeStatusBadge, { backgroundColor: NOTEBOOK_COLORS[1] }]}>
                  <Text style={[styles.e2eeStatusBadgeText, { color: NOTEBOOK_INK }]}>ON</Text>
                </View>
              </View>
            </>
          ) : null}
        </View>

        {/* Backup section */}
        <Text accessibilityRole="header" style={styles.sectionLabel}>Backup & restore</Text>
        <View style={styles.card}>
          <SettingRow
            icon="cloud-upload-outline"
            tileColor={NOTEBOOK_COLORS[4]}
            label="Create Backup"
            description={e2eeEnabled ? 'Export notes (choose format)' : 'Export your notes to a file'}
            onPress={handleBackup}
            colors={colors} styles={styles}
          />
          <View style={styles.separator} />
          <SettingRow
            icon="cloud-download-outline"
            tileColor={NOTEBOOK_COLORS[5]}
            label="Restore Data"
            description="Import notes from a backup file"
            onPress={handleRestore}
            colors={colors} styles={styles}
          />
        </View>

        {/* About section */}
        <Text accessibilityRole="header" style={styles.sectionLabel}>About</Text>
        <View style={styles.aboutCard}>
          <View style={styles.appIconWrap}>
            <Ionicons name="journal-outline" size={24} color={NOTEBOOK_INK} />
          </View>
          <View style={styles.aboutContent}>
            <Text style={styles.appName}>Note App</Text>
            <Text style={styles.appVersion}>Version {Constants.expoConfig?.version || '1.0.0'}</Text>
          </View>
        </View>

      </ScrollView>

      {/* E2EE Dialog */}
      <E2EESetupDialog
        visible={e2eeDialogVisible}
        mode={e2eeDialogMode}
        onClose={() => setE2eeDialogVisible(false)}
        onSubmit={handleE2EESubmit}
      />

      {/* Export Format Dialog */}
      <ExportFormatDialog
        visible={exportDialogVisible}
        onClose={() => setExportDialogVisible(false)}
        onSelectFormat={handleExportFormat}
        title="Backup Format"
      />

      {/* Cloud Sync Dialog */}
      <CloudSyncDialog
        visible={cloudSyncDialogVisible}
        onClose={() => {
          setCloudSyncDialogVisible(false);
          loadSyncStatus(); // Refresh sync status when dialog closes
        }}
      />

      {/* Restore Passphrase Dialog (for encrypted backups) */}
      <E2EESetupDialog
        visible={restorePassphraseDialog}
        mode="unlock"
        onClose={() => setRestorePassphraseDialog(false)}
        onSubmit={async (passphrase) => handleRestorePassphrase(passphrase)}
      />
    </View>
  );
}

type ThemeColors = typeof Colors.dark;

function makeStyles(colors: ThemeColors, fontsLoaded: boolean, topInset: number, bottomInset: number) {
  const { bold, regular } = notebookTypography(fontsLoaded);
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background, paddingTop: topInset },
    handleBar: {
      width: 36, height: 4, borderRadius: 2,
      backgroundColor: colors.border,
      alignSelf: 'center',
      marginTop: 10, marginBottom: 6,
    },
    header: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingHorizontal: 22,
      paddingTop: 8,
      width: '100%',
      maxWidth: 760,
      alignSelf: 'center',
      paddingBottom: 16,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    title: {
      ...bold, fontSize: 42,
      color: colors.text, letterSpacing: -1.9,
    },
    closeBtn: {
      width: 44, height: 44, borderRadius: 15,
      backgroundColor: colors.surfaceSolid,
      borderWidth: 1, borderColor: colors.border,
      justifyContent: 'center', alignItems: 'center',
    },
    scroller: { flex: 1 },
    scroll: {
      width: '100%', maxWidth: 760, alignSelf: 'center',
      paddingHorizontal: 22, paddingTop: 4, paddingBottom: bottomInset + 24,
    },
    sectionLabel: {
      ...bold, fontSize: 17,
      letterSpacing: -0.35, color: colors.text,
      marginTop: 20, marginBottom: 8,
    },
    card: {
      backgroundColor: colors.surfaceSolid,
      borderRadius: 22,
      borderWidth: 1,
      borderColor: colors.border,
      overflow: 'hidden',
    },
    settingRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 14,
      paddingHorizontal: 16,
      gap: 12,
    },
    rowIcon: {
      width: 40, height: 40, borderRadius: 12,
      justifyContent: 'center', alignItems: 'center',
    },
    rowContent: { flex: 1, flexShrink: 1 },
    rowLabel: { ...bold, fontSize: 15, color: colors.text, letterSpacing: -0.2 },
    rowDesc: { ...regular, fontSize: 13, color: colors.icon, marginTop: 2, lineHeight: 18 },
    autoSyncInfo: {
      flexDirection: 'row' as const,
      alignItems: 'center' as const,
      paddingVertical: 14,
      paddingHorizontal: 16,
      gap: 12,
    },
    separator: {
      height: StyleSheet.hairlineWidth, backgroundColor: colors.border,
      marginLeft: 68,
    },
    themeToggle: {
      width: 48, height: 28, borderRadius: 14,
      backgroundColor: colors.glassLight,
      borderWidth: 1, borderColor: colors.border,
      padding: 2, justifyContent: 'center',
    },
    themeToggleDark: {
      backgroundColor: colors.accent,
      borderColor: colors.accent,
    },
    themeToggleKnob: {
      width: 22, height: 22, borderRadius: 11,
      backgroundColor: colors.icon,
      alignSelf: 'flex-start',
    },
    themeToggleKnobDark: {
      backgroundColor: NOTEBOOK_INK,
      alignSelf: 'flex-end',
    },
    // E2EE status row
    e2eeStatusRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 14,
      paddingHorizontal: 16,
      gap: 12,
    },
    e2eeStatusBadge: {
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 8,
      alignSelf: 'center',
    },
    e2eeStatusBadgeText: {
      fontSize: 11,
      ...bold,
    },
    aboutCard: {
      backgroundColor: colors.surfaceSolid,
      borderRadius: 22, borderWidth: 1, borderColor: colors.border,
      padding: 16, flexDirection: 'row', alignItems: 'center', gap: 14,
    },
    aboutContent: {
      flex: 1,
      flexShrink: 1,
    },
    appIconWrap: {
      width: 50, height: 50, borderRadius: 14,
      backgroundColor: NOTEBOOK_COLORS[5],
      borderWidth: 1, borderColor: colors.border,
      justifyContent: 'center', alignItems: 'center',
    },
    appName: { ...bold, fontSize: 17, color: colors.text, letterSpacing: -0.3 },
    appVersion: { ...regular, fontSize: 13, color: colors.icon, marginTop: 2 },
  });
}