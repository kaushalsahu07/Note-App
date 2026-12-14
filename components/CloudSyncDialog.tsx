import { CustomAlert as Alert } from './CustomAlert';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, Modal, TextInput,
  ActivityIndicator, ScrollView, KeyboardAvoidingView, Platform,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import Animated, { FadeInDown, FadeIn, ZoomIn } from 'react-native-reanimated';
import { useNotebookTheme, notebookTypography, NOTEBOOK_ACTION, NOTEBOOK_INK, NOTEBOOK_COLORS } from '../context/NotebookTheme';
import { Colors } from '../constants/Colors';
import {
  register, login, logout, pushToCloud, pullFromCloud,
  checkCloudStatus, deleteCloudData, getNextSyncInfo, startAutoSync,
  testServerConnection,
} from '../utils/cloudSync';
import {
  getSyncEmail, isLoggedIn as checkIsLoggedIn, getLastSyncTime,
  isAutoSyncEnabled, setAutoSyncEnabled,
  getSyncApiUrl, setSyncApiUrl, resetSyncApiUrl,
} from '../utils/syncConfig';

type ThemeColors = typeof Colors.dark;

interface CloudSyncDialogProps {
  visible: boolean;
  onClose: () => void;
}

type ViewMode = 'auth' | 'dashboard';
type AuthMode = 'login' | 'register';

export default function CloudSyncDialog({ visible, onClose }: CloudSyncDialogProps) {
  const { colors, fontsLoaded } = useNotebookTheme();
  const styles = useMemo(() => makeStyles(colors, fontsLoaded), [colors, fontsLoaded]);

  // Auth state
  const [viewMode, setViewMode] = useState<ViewMode>('auth');
  const [authMode, setAuthMode] = useState<AuthMode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const passwordInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const confirmPasswordInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);

  // Dashboard state
  const [loggedInEmail, setLoggedInEmail] = useState('');
  const [lastSyncTime, setLastSyncTimeSt] = useState<string | null>(null);
  const [cloudExists, setCloudExists] = useState(false);
  const [cloudSize, setCloudSize] = useState(0);
  const [cloudStatusError, setCloudStatusError] = useState<string | null>(null);
  const [autoSync, setAutoSync] = useState(false);
  const [nextSync, setNextSync] = useState<{ hoursLeft: number; minutesLeft: number } | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncBanner, setSyncBanner] = useState<{ type: 'success' | 'warning' | 'error'; text: string } | null>(null);


  // Server Config state
  const [serverUrl, setServerUrl] = useState('');
  const [showServerSettings, setShowServerSettings] = useState(false);
  const [isTestingServer, setIsTestingServer] = useState(false);
  const [serverTestResult, setServerTestResult] = useState<{ success: boolean; message: string } | null>(null);

  // ─── Init ────────────────────────────────────────────────────────
  const handleTestServer = async () => {
    if (!serverUrl.trim()) return;
    setIsTestingServer(true);
    setServerTestResult(null);
    const res = await testServerConnection(serverUrl.trim());
    setIsTestingServer(false);
    setServerTestResult(res);
  };

  const handleSaveServerUrl = async (urlToSave?: string) => {
    const target = (urlToSave !== undefined ? urlToSave : serverUrl).trim();
    if (target) {
      await setSyncApiUrl(target);
      setServerUrl(target);
      Alert.alert('Server URL Saved', `Sync server URL set to:\n${target}`);
    } else {
      await resetSyncApiUrl();
      const def = await getSyncApiUrl();
      setServerUrl(def);
      Alert.alert('Reset', `Server URL reset to default:\n${def}`);
    }
    setServerTestResult(null);
  };

  const loadDashboardData = React.useCallback(async () => {
    try {
      setServerUrl(await getSyncApiUrl());
      const [loggedIn, emailVal, lastSync, autoEnabled, status, nextSyncInfo] = await Promise.all([
        checkIsLoggedIn(),
        getSyncEmail(),
        getLastSyncTime(),
        isAutoSyncEnabled(),
        checkCloudStatus(),
        getNextSyncInfo(),
      ]);

      if (!loggedIn) {
        setViewMode('auth');
        setAuthMode('login');
        return;
      }

      setLoggedInEmail(emailVal || '');
      setLastSyncTimeSt(lastSync);
      setAutoSync(autoEnabled);
      setCloudExists(status.exists);
      setCloudSize(status.sizeBytes || 0);
      setCloudStatusError(status.error || null);
      setNextSync(nextSyncInfo);
    } catch (err) {
      console.error('Failed to load dashboard data:', err);
    }
  }, []);

  useEffect(() => {
    const checkLoginState = async () => {
      const currentUrl = await getSyncApiUrl();
      setServerUrl(currentUrl);
      const loggedIn = await checkIsLoggedIn();
      if (loggedIn) {
        setViewMode('dashboard');
        loadDashboardData();
      } else {
        setViewMode('auth');
        setAuthMode('login');
        const savedEmail = await getSyncEmail();
        if (savedEmail) setEmail((prev) => prev || savedEmail);
      }
    };
    if (visible) {
      checkLoginState();
    } else {
      // Clear sensitive form data when the modal closes.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPassword('');
      setConfirmPassword('');
      setError('');
      setSyncBanner(null);
      setCloudStatusError(null);
    }
  }, [visible, loadDashboardData]);

  // ─── Auth Handlers ───────────────────────────────────────────────

  const handleAuth = async () => {
    setError('');

    if (!email.trim() || !password) {
      setError('Please fill in all fields');
      return;
    }

    if (authMode === 'register') {
      if (password.length < 6) {
        setError('Password must be at least 6 characters');
        return;
      }
      if (password.length > 72) {
        setError('Password cannot exceed 72 characters');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match');
        return;
      }
    }

    setIsLoading(true);
    try {
      const result = authMode === 'register'
        ? await register(email, password)
        : await login(email, password);

      if (result.success) {
        await setAutoSyncEnabled(true);
        setAutoSync(true);

        const syncResult = await pushToCloud();
        void startAutoSync();

        setViewMode('dashboard');
        setEmail('');
        setPassword('');
        setConfirmPassword('');
        setError('');

        if (syncResult.success) {
          const stats = syncResult.mergeStats;
          const restoredCount = stats ? stats.newFromCloud + stats.updatedFromCloud : 0;
          if (authMode === 'login' && restoredCount > 0) {
            setSyncBanner({
              type: 'success',
              text: `Signed in and restored ${restoredCount} note${restoredCount === 1 ? '' : 's'} from the cloud.`,
            });
          } else if (stats) {
            setSyncBanner({
              type: 'success',
              text: `Signed in and synced (${stats.totalNotes} note${stats.totalNotes === 1 ? '' : 's'}).`,
            });
          } else {
            setSyncBanner({
              type: 'success',
              text: 'Signed in and synced with the cloud.',
            });
          }
        } else {
          setSyncBanner({
            type: 'warning',
            text: syncResult.error || 'Signed in, but initial sync could not finish yet.',
          });
        }

        await loadDashboardData();
      } else {
        setError(result.error || 'Authentication failed');
      }
    } catch (err: any) {
      setError(err.message || 'Something went wrong');
    } finally {
      setIsLoading(false);
    }
  };

  // ─── Sync Handlers ──────────────────────────────────────────────

  const handlePush = async () => {
    setSyncBanner(null);
    setIsSyncing(true);
    const result = await pushToCloud();
    setIsSyncing(false);

    if (result.success) {
      const stats = result.mergeStats;
      const fromCloud = stats ? stats.newFromCloud + stats.updatedFromCloud : 0;
      const summary = fromCloud > 0
        ? `Your device is up to date with the cloud.\n\nTotal notes: ${stats!.totalNotes}\n` +
          (stats!.updatedFromCloud > 0 ? `Updated from cloud: ${stats!.updatedFromCloud}\n` : '') +
          (stats!.newFromCloud > 0 ? `New from cloud: ${stats!.newFromCloud}` : '')
        : 'Your device is up to date with the cloud.';
      setSyncBanner({
        type: 'success',
        text: fromCloud > 0 ? `Synced and updated ${fromCloud} note${fromCloud === 1 ? '' : 's'} from cloud.` : 'Your device is up to date with the cloud.',
      });
      Alert.alert('Synced', summary.trim());
      loadDashboardData();
    } else {
      setSyncBanner({ type: 'error', text: result.error || 'Failed to sync data.' });
      Alert.alert('Sync Failed', result.error || 'Failed to push data');
      loadDashboardData();
    }
  };

  const restore = async () => {
    setSyncBanner(null);
    setIsSyncing(true);
    const result = await pullFromCloud();
    setIsSyncing(false);

    if (result.success && result.mergeStats) {
      const { totalNotes, updatedFromCloud, keptLocal, newFromCloud } = result.mergeStats;
      setSyncBanner({
        type: 'success',
        text: `Restored from cloud (${totalNotes} note${totalNotes === 1 ? '' : 's'}).`,
      });
      Alert.alert(
        'Restored',
        `Your data has been merged successfully.\n\n` +
        `Total notes: ${totalNotes}\n` +
        (updatedFromCloud > 0 ? `Updated from cloud: ${updatedFromCloud}\n` : '') +
        (newFromCloud > 0 ? `New from cloud: ${newFromCloud}\n` : '') +
        (keptLocal > 0 ? `Local-only notes kept: ${keptLocal}` : '')
      );
      loadDashboardData();
    } else if (result.success) {
      setSyncBanner({ type: 'success', text: 'Your data has been merged from the cloud.' });
      Alert.alert('Restored', 'Your data has been merged from the cloud.');
      loadDashboardData();
    } else {
      setSyncBanner({ type: 'error', text: result.error || 'Failed to restore data.' });
      Alert.alert('Restore Failed', result.error || 'Failed to pull data');
      loadDashboardData();
    }
  };

  const handlePull = () => {
    Alert.alert(
      'Restore from Cloud',
      'Restore adds missing notes and passwords. When an item exists in both places, the newer version is kept.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Merge & Restore', onPress: () => restore() },
      ]
    );
  };

  const handleDeleteCloud = () => {
    Alert.alert(
      'Delete Cloud Data',
      'This will permanently delete ALL your data from the cloud. Your local data will not be affected.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete', style: 'destructive',
          onPress: async () => {
            setIsSyncing(true);
            const result = await deleteCloudData();
            setIsSyncing(false);

            if (result.success) {
              setSyncBanner({ type: 'success', text: 'Cloud data has been removed.' });
              Alert.alert('Deleted', 'Cloud data has been removed.');
              loadDashboardData();
            } else {
              Alert.alert('Error', result.error || 'Failed to delete cloud data');
            }
          },
        },
      ]
    );
  };

  const handleLogout = () => {
    Alert.alert(
      'Log Out',
      'You will need to log in again to sync. Your local data will not be affected.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Log Out', style: 'destructive',
          onPress: async () => {
            await logout();
            setSyncBanner(null);
            setCloudStatusError(null);
            setViewMode('auth');
            setAuthMode('login');
          },
        },
      ]
    );
  };

  const handleToggleAutoSync = async () => {
    const newVal = !autoSync;
    setAutoSync(newVal);
    await setAutoSyncEnabled(newVal);
    if (newVal) {
      startAutoSync();
    }
  };



  // ─── Helpers ─────────────────────────────────────────────────────

  const getPasswordStrength = (pw: string): { label: string; color: string; width: string } => {
    if (pw.length === 0) return { label: '', color: 'transparent', width: '0%' };
    if (pw.length < 6) return { label: 'Too short', color: colors.danger, width: '15%' };
    if (pw.length < 8) return { label: 'Weak', color: colors.warning, width: '33%' };
    const hasUpper = /[A-Z]/.test(pw);
    const hasLower = /[a-z]/.test(pw);
    const hasNumber = /[0-9]/.test(pw);
    const hasSpecial = /[^A-Za-z0-9]/.test(pw);
    const variety = [hasUpper, hasLower, hasNumber, hasSpecial].filter(Boolean).length;
    if (pw.length >= 12 && variety >= 3) return { label: 'Strong', color: colors.success, width: '100%' };
    if (pw.length >= 8 && variety >= 2) return { label: 'Good', color: colors.accentSecondary, width: '66%' };
    return { label: 'Fair', color: colors.warning, width: '50%' };
  };

  const formatSyncTime = (iso: string | null): string => {
    if (!iso) return 'Never';
    const d = new Date(iso);
    const now = new Date();
    const diffMs = now.getTime() - d.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins}m ago`;
    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24) return `${diffHours}h ago`;
    const diffDays = Math.floor(diffHours / 24);
    return `${diffDays}d ago`;
  };

  const formatBytes = (bytes: number): string => {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
  };

  const passwordStrength = getPasswordStrength(password);

  // ─── Render ──────────────────────────────────────────────────────

  if (!visible) return null;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.overlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Animated.View entering={ZoomIn.duration(350)} style={styles.dialog}>
          {/* Header */}
          <View style={styles.header}>
            <View style={styles.headerIconWrap}>
              <Ionicons name="cloud-outline" size={24} color={NOTEBOOK_INK} />
            </View>
            <Text accessibilityRole="header" style={styles.headerTitle}>Cloud Sync</Text>
            <TouchableOpacity style={styles.closeBtn} accessibilityRole="button" accessibilityLabel="Close Cloud Sync" onPress={onClose} activeOpacity={0.8}>
              <Ionicons name="close" size={18} color={colors.icon} />
            </TouchableOpacity>
          </View>

          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollContent}>
            {viewMode === 'auth' ? (
              // ────────────── AUTH VIEW ──────────────────────────────
              <Animated.View entering={FadeInDown.duration(300)}>
                {/* Auth Mode Tabs */}
                <View style={styles.authTabs}>
                  <TouchableOpacity
                    style={[styles.authTab, authMode === 'register' && styles.authTabActive]}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: authMode === 'register' }}
                    disabled={isLoading}
                    onPress={() => { setAuthMode('register'); setError(''); }}
                  >
                    <Text style={[styles.authTabText, authMode === 'register' && styles.authTabTextActive]}>
                      Sign Up
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.authTab, authMode === 'login' && styles.authTabActive]}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: authMode === 'login' }}
                    disabled={isLoading}
                    onPress={() => { setAuthMode('login'); setError(''); }}
                  >
                    <Text style={[styles.authTabText, authMode === 'login' && styles.authTabTextActive]}>
                      Log In
                    </Text>
                  </TouchableOpacity>
                </View>

                <Text style={styles.authSubtitle}>
                  Sign in with your email and password to sync and restore your notes across devices.
                </Text>

                {/* Email */}
                <View style={styles.inputWrap}>
                  <Ionicons name="mail-outline" size={18} color={colors.icon} style={styles.inputIcon} />
                  <TextInput
                    style={styles.input}
                    placeholder="Email address"
                    placeholderTextColor={colors.icon}
                    value={email}
                    onChangeText={setEmail}
                    keyboardType="email-address"
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="email"
                    textContentType="emailAddress"
                    editable={!isLoading}
                    returnKeyType="next"
                    onSubmitEditing={() => passwordInputRef.current?.focus()}
                  />
                </View>

                {/* Password */}
                <View style={styles.inputWrap}>
                  <Ionicons name="lock-closed-outline" size={18} color={colors.icon} style={styles.inputIcon} />
                  <TextInput
                    ref={passwordInputRef}
                    style={[styles.input, { flex: 1 }]}
                    placeholder="Password"
                    placeholderTextColor={colors.icon}
                    value={password}
                    onChangeText={setPassword}
                    secureTextEntry={!showPassword}
                    autoCapitalize="none"
                    autoComplete={authMode === 'register' ? 'new-password' : 'password'}
                    textContentType={authMode === 'register' ? 'newPassword' : 'password'}
                    editable={!isLoading}
                    returnKeyType={authMode === 'register' ? 'next' : 'done'}
                    onSubmitEditing={() => {
                      if (authMode === 'register') confirmPasswordInputRef.current?.focus();
                      else void handleAuth();
                    }}
                  />
                  <TouchableOpacity onPress={() => setShowPassword(!showPassword)} style={styles.eyeBtn} disabled={isLoading}>
                    <Ionicons name={showPassword ? 'eye-off-outline' : 'eye-outline'} size={18} color={colors.icon} />
                  </TouchableOpacity>
                </View>

                {/* Password Strength */}
                {authMode === 'register' && password.length > 0 && (
                  <Animated.View entering={FadeIn.duration(200)}>
                    <View style={styles.strengthBar}>
                      <View style={[styles.strengthFill, { width: passwordStrength.width as any, backgroundColor: passwordStrength.color }]} />
                    </View>
                    <Text style={[styles.strengthLabel, { color: passwordStrength.color }]}>
                      {passwordStrength.label}
                    </Text>
                  </Animated.View>
                )}

                {/* Confirm Password */}
                {authMode === 'register' && (
                  <View style={styles.inputWrap}>
                    <Ionicons name="lock-closed-outline" size={18} color={colors.icon} style={styles.inputIcon} />
                    <TextInput
                      ref={confirmPasswordInputRef}
                      style={styles.input}
                      placeholder="Confirm password"
                      placeholderTextColor={colors.icon}
                      value={confirmPassword}
                      onChangeText={setConfirmPassword}
                      secureTextEntry={!showPassword}
                      autoCapitalize="none"
                      autoComplete="new-password"
                      textContentType="newPassword"
                      editable={!isLoading}
                      returnKeyType="done"
                      onSubmitEditing={() => { void handleAuth(); }}
                    />
                  </View>
                )}

                {/* Error */}
                {error ? (
                  <Animated.View entering={FadeIn.duration(200)} style={styles.errorRow}>
                    <Ionicons name="alert-circle" size={16} color={colors.danger} />
                    <Text style={styles.errorText}>{error}</Text>
                  </Animated.View>
                ) : null}

                {/* Submit */}
                <TouchableOpacity
                  style={[styles.primaryBtn, isLoading && { opacity: 0.7 }]}
                  onPress={handleAuth}
                  disabled={isLoading}
                  activeOpacity={0.85}
                >
                  {isLoading ? (
                    <View style={styles.primaryBtnLoading}>
                      <ActivityIndicator color={NOTEBOOK_INK} size="small" />
                      <Text style={styles.primaryBtnText}>
                        {authMode === 'register' ? 'Creating account & syncing…' : 'Signing in & syncing…'}
                      </Text>
                    </View>
                  ) : (
                    <Text style={styles.primaryBtnText}>
                      {authMode === 'register' ? 'Create Account' : 'Log In'}
                    </Text>
                  )}
                </TouchableOpacity>

                {/* Server Settings Toggle */}
                <TouchableOpacity
                  style={styles.serverConfigLink}
                  onPress={() => setShowServerSettings(!showServerSettings)}
                  activeOpacity={0.7}
                >
                  <Ionicons name="server-outline" size={14} color={colors.accent} />
                  <Text style={styles.serverConfigLinkText}>
                    Server: {serverUrl ? serverUrl.replace(/^https?:\/\//, '') : 'Set Server URL'}
                  </Text>
                  <Ionicons name={showServerSettings ? 'chevron-up' : 'chevron-down'} size={14} color={colors.icon} />
                </TouchableOpacity>

                {/* Server Settings Card */}
                {showServerSettings && (
                  <View style={styles.serverConfigCard}>
                    <Text style={styles.serverConfigTitle}>Sync Server Address</Text>
                    <View style={styles.serverInputRow}>
                      <TextInput
                        style={styles.serverInput}
                        value={serverUrl}
                        onChangeText={(txt) => { setServerUrl(txt); setServerTestResult(null); }}
                        placeholder="http://<LAN-IP>:3001"
                        placeholderTextColor={colors.icon}
                        autoCapitalize="none"
                        autoCorrect={false}
                      />
                    </View>

                    {/* Presets */}
                    <Text style={styles.presetLabel}>Quick Presets:</Text>
                    <View style={styles.presetRow}>
                      <TouchableOpacity
                        style={styles.presetChip}
                        onPress={() => { setServerUrl('http://10.0.2.2:3001'); setServerTestResult(null); }}
                      >
                        <Text style={styles.presetChipText}>Android Emulator (10.0.2.2)</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.presetChip}
                        onPress={() => { setServerUrl('http://localhost:3001'); setServerTestResult(null); }}
                      >
                        <Text style={styles.presetChipText}>Localhost (Web)</Text>
                      </TouchableOpacity>
                    </View>

                    {/* Test Result Feedback */}
                    {serverTestResult && (
                      <View style={[styles.testResultBox, serverTestResult.success ? styles.testSuccess : styles.testFail]}>
                        <Ionicons
                          name={serverTestResult.success ? 'checkmark-circle' : 'alert-circle'}
                          size={16}
                          color={serverTestResult.success ? colors.success : colors.danger}
                        />
                        <Text style={[styles.testResultText, { color: serverTestResult.success ? colors.success : colors.danger }]}>
                          {serverTestResult.message}
                        </Text>
                      </View>
                    )}

                    {/* Actions */}
                    <View style={styles.serverActionRow}>
                      <TouchableOpacity
                        style={[styles.serverActionBtn, styles.serverTestBtn]}
                        onPress={handleTestServer}
                        disabled={isTestingServer}
                        activeOpacity={0.8}
                      >
                        {isTestingServer ? (
                          <ActivityIndicator size="small" color={colors.accent} />
                        ) : (
                          <>
                            <Ionicons name="flash-outline" size={14} color={colors.accent} />
                            <Text style={styles.serverTestBtnText}>Test Connection</Text>
                          </>
                        )}
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[styles.serverActionBtn, styles.serverSaveBtn]}
                        onPress={() => handleSaveServerUrl()}
                        activeOpacity={0.85}
                      >
                        <Ionicons name="checkmark" size={14} color={NOTEBOOK_INK} />
                        <Text style={styles.serverSaveBtnText}>Save URL</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                )}


              </Animated.View>
            ) : (
              // ────────────── DASHBOARD VIEW ────────────────────────
              <Animated.View entering={FadeInDown.duration(300)}>
                {/* Account Info */}
                <View style={styles.accountCard}>
                  <View style={styles.accountIconWrap}>
                    <Ionicons name="person-circle" size={40} color={colors.accent} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.accountEmail}>{loggedInEmail}</Text>
                    <Text style={styles.accountLabel}>Logged in</Text>
                  </View>
                  <TouchableOpacity onPress={handleLogout} style={styles.logoutBtn}>
                    <Ionicons name="log-out-outline" size={18} color={colors.danger} />
                  </TouchableOpacity>
                </View>

                <View style={styles.serverConfigCard}>
                  <Text style={styles.serverConfigTitle}>Sync server</Text>
                  <Text selectable style={styles.accountLabel}>{serverUrl}</Text>
                  <TouchableOpacity accessibilityRole="button" style={[styles.serverActionBtn, styles.serverTestBtn]}
                    disabled={isTestingServer} onPress={handleTestServer}>
                    <Text style={styles.serverTestBtnText}>{isTestingServer ? 'Testing...' : 'Test Connection'}</Text>
                  </TouchableOpacity>
                  {serverTestResult && (
                    <Text accessibilityLiveRegion="polite" style={{ color: serverTestResult.success ? colors.success : colors.danger }}>
                      {serverTestResult.message}
                    </Text>
                  )}
                </View>

                {/* Sync Status */}
                <View style={styles.statusCard}>
                  <View style={styles.statusRow}>
                    <View style={styles.statusItem}>
                      <Ionicons name="time-outline" size={18} color={colors.accent} />
                      <Text style={styles.statusLabel}>Last Sync</Text>
                      <Text style={styles.statusValue}>{formatSyncTime(lastSyncTime)}</Text>
                    </View>
                    <View style={styles.statusDivider} />
                    <View style={styles.statusItem}>
                      <Ionicons name="cloud-outline" size={18} color={colors.accentSecondary} />
                      <Text style={styles.statusLabel}>Cloud</Text>
                      <Text style={styles.statusValue}>
                        {cloudStatusError ? 'Unavailable' : cloudExists ? formatBytes(cloudSize) : 'Empty'}
                      </Text>
                    </View>
                  </View>
                </View>

                {(syncBanner || cloudStatusError) && (
                  <View
                    style={[
                      styles.syncBanner,
                      syncBanner?.type === 'success'
                        ? styles.syncBannerSuccess
                        : syncBanner?.type === 'error'
                        ? styles.syncBannerError
                        : styles.syncBannerWarning,
                    ]}
                  >
                    <Ionicons
                      name={
                        syncBanner?.type === 'success'
                          ? 'checkmark-circle'
                          : syncBanner?.type === 'error'
                          ? 'alert-circle'
                          : 'information-circle'
                      }
                      size={17}
                      color={
                        syncBanner?.type === 'success'
                          ? colors.success
                          : syncBanner?.type === 'error'
                          ? colors.danger
                          : colors.warning
                      }
                    />
                    <Text accessibilityRole="alert" style={styles.syncBannerText}>
                      {syncBanner?.text || cloudStatusError}
                    </Text>
                  </View>
                )}

                {/* Sync Actions */}
                <View style={styles.syncActions}>
                  <TouchableOpacity
                    style={[styles.syncBtn, styles.pushBtn, isSyncing && { opacity: 0.6 }]}
                    onPress={handlePush}
                    disabled={isSyncing}
                    activeOpacity={0.85}
                  >
                    {isSyncing ? (
                      <ActivityIndicator color={NOTEBOOK_INK} size="small" />
                    ) : (
                      <>
                        <Ionicons name="cloud-upload" size={20} color={NOTEBOOK_INK} />
                        <Text style={styles.syncBtnText}>Sync Now</Text>
                      </>
                    )}
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.syncBtn, styles.pullBtn, (isSyncing || (!cloudExists && !cloudStatusError)) && { opacity: 0.5 }]}
                    onPress={handlePull}
                    disabled={isSyncing || (!cloudExists && !cloudStatusError)}
                    activeOpacity={0.85}
                  >
                    <Ionicons name="cloud-download" size={20} color={colors.accentSecondary} />
                    <Text style={[styles.syncBtnText, { color: colors.accentSecondary }]}>Restore</Text>
                  </TouchableOpacity>
                </View>

                {/* Auto Sync Toggle */}
                <TouchableOpacity style={styles.autoSyncRow} onPress={handleToggleAutoSync} activeOpacity={0.8}>
                  <View style={[styles.autoSyncIcon, { backgroundColor: autoSync ? 'rgba(52,211,153,0.15)' : `${colors.icon}15` }]}>
                    <Ionicons name="sync-circle" size={20} color={autoSync ? colors.success : colors.icon} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.autoSyncLabel}>Daily Auto-Sync</Text>
                    <Text style={styles.autoSyncDesc}>
                      {autoSync
                        ? nextSync
                          ? `Next in ${nextSync.hoursLeft}h ${nextSync.minutesLeft}m`
                          : 'Will sync when app opens'
                        : 'Disabled'}
                    </Text>
                  </View>
                  <View style={[styles.toggle, autoSync && styles.toggleActive]}>
                    <View style={[styles.toggleKnob, autoSync && styles.toggleKnobActive]} />
                  </View>
                </TouchableOpacity>

                {/* Danger Zone */}
                <View style={styles.dangerSection}>
                  <Text style={styles.dangerTitle}>Danger Zone</Text>
                  <TouchableOpacity
                    style={styles.dangerBtn}
                    onPress={handleDeleteCloud}
                    disabled={!cloudExists || isSyncing}
                    activeOpacity={0.85}
                  >
                    <Ionicons name="trash-outline" size={16} color={colors.danger} />
                    <Text style={styles.dangerBtnText}>Delete Cloud Data</Text>
                  </TouchableOpacity>
                </View>


              </Animated.View>
            )}
          </ScrollView>
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// ─── Styles ──────────────────────────────────────────────────────────

function makeStyles(colors: ThemeColors, fontsLoaded: boolean) {
  const { bold, regular } = notebookTypography(fontsLoaded);
  return StyleSheet.create({
    overlay: {
      flex: 1,
      backgroundColor: 'rgba(16, 16, 18, 0.85)',
      justifyContent: 'center',
      alignItems: 'center',
      padding: 20,
    },
    dialog: {
      backgroundColor: colors.surfaceSolid,
      borderRadius: 28,
      width: '100%',
      maxWidth: 420,
      maxHeight: '85%',
      borderWidth: 1,
      borderColor: colors.border,
      shadowColor: colors.accent,
      shadowOffset: { width: 0, height: 16 },
      shadowOpacity: 0.2,
      shadowRadius: 32,
      elevation: 20,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      padding: 20,
      paddingBottom: 16,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
      gap: 12,
    },
    headerIconWrap: {
      width: 48,
      height: 48,
      borderRadius: 16,
      backgroundColor: NOTEBOOK_COLORS[4],
      borderWidth: 1,
      borderColor: colors.border,
      justifyContent: 'center',
      alignItems: 'center',
    },
    headerTitle: {
      ...bold,
      flex: 1,
      fontSize: 25,
      color: colors.text,
      letterSpacing: -0.5,
    },
    closeBtn: {
      width: 44,
      height: 44,
      borderRadius: 15,
      backgroundColor: colors.background,
      borderWidth: 1,
      borderColor: colors.border,
      justifyContent: 'center',
      alignItems: 'center',
    },
    scrollContent: {
      padding: 20,
      paddingBottom: 28,
    },

    // ─── Warning Banner ────────────────────────────────
    authTabs: {
      flexDirection: 'row',
      backgroundColor: colors.background,
      borderRadius: 14,
      padding: 4,
      marginBottom: 20,
      borderWidth: 1,
      borderColor: colors.border,
    },
    authTab: {
      flex: 1,
      paddingVertical: 10,
      borderRadius: 11,
      alignItems: 'center',
    },
    authTabActive: { backgroundColor: colors.text },
    authTabText: {
      ...bold,
      fontSize: 14,
      color: colors.icon,
    },
    authTabTextActive: {
      color: colors.background,
    },
    authSubtitle: {
      ...regular,
      fontSize: 13,
      color: colors.icon,
      lineHeight: 18,
      marginBottom: 14,
    },

    // ─── Inputs ────────────────────────────────────────
    inputWrap: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.background,
      borderRadius: 14,
      borderWidth: 1.5,
      borderColor: colors.border,
      marginBottom: 12,
      paddingHorizontal: 14,
    },
    inputIcon: {
      marginRight: 10,
    },
    input: {
      ...regular,
      flex: 1,
      paddingVertical: 14,
      fontSize: 15,
      color: colors.text,
    },
    eyeBtn: {
      padding: 6,
    },

    syncBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      borderRadius: 14,
      padding: 12,
      marginBottom: 14,
      borderWidth: 1,
    },
    syncBannerSuccess: {
      backgroundColor: 'rgba(16, 185, 129, 0.1)',
      borderColor: 'rgba(16, 185, 129, 0.25)',
    },
    syncBannerWarning: {
      backgroundColor: 'rgba(245, 158, 11, 0.1)',
      borderColor: 'rgba(245, 158, 11, 0.28)',
    },
    syncBannerError: {
      backgroundColor: 'rgba(239, 68, 68, 0.1)',
      borderColor: 'rgba(239, 68, 68, 0.25)',
    },
    syncBannerText: {
      ...regular,
      flex: 1,
      fontSize: 13,
      lineHeight: 18,
      color: colors.text,
    },
    // ─── Password Strength ─────────────────────────────
    strengthBar: {
      height: 4,
      backgroundColor: colors.background,
      borderRadius: 2,
      marginBottom: 4,
      marginTop: -6,
      marginHorizontal: 4,
      overflow: 'hidden',
    },
    strengthFill: {
      height: '100%',
      borderRadius: 2,
    },
    strengthLabel: {
      ...bold,
      fontSize: 11,
      marginBottom: 12,
      marginLeft: 4,
    },

    // ─── Error ─────────────────────────────────────────
    errorRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginBottom: 14,
      paddingHorizontal: 4,
    },
    errorText: {
      ...regular,
      fontSize: 13,
      color: colors.danger,
      flex: 1,
    },

    // ─── Buttons ───────────────────────────────────────
    primaryBtn: {
      backgroundColor: NOTEBOOK_ACTION,
      borderRadius: 16,
      paddingVertical: 15,
      alignItems: 'center',
      shadowColor: colors.accent,
      shadowOffset: { width: 0, height: 6 },
      shadowOpacity: 0.4,
      shadowRadius: 12,
      elevation: 6,
      marginTop: 4,
    },
    primaryBtnLoading: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
    },
    primaryBtnText: {
      ...bold,
      color: NOTEBOOK_INK,
      fontSize: 16,
    },
    secondaryBtn: {
      backgroundColor: colors.glassLight,
      borderRadius: 14,
      paddingVertical: 12,
      alignItems: 'center',
      borderWidth: 1,
      borderColor: colors.border,
    },
    secondaryBtnText: {
      ...bold,
      color: colors.accent,
      fontSize: 14,
    },

    // ─── Server Config ─────────────────────────────────
    serverConfigLink: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      marginTop: 14,
      paddingVertical: 8,
    },
    serverConfigLinkText: {
      ...regular,
      fontSize: 12,
      color: colors.icon,
    },
    serverConfigCard: {
      backgroundColor: colors.background,
      borderRadius: 16,
      padding: 14,
      borderWidth: 1,
      borderColor: colors.border,
      marginTop: 6,
      marginBottom: 10,
      gap: 8,
    },
    serverConfigTitle: {
      ...bold,
      fontSize: 11,
      color: colors.icon,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
    },
    serverInputRow: {
      backgroundColor: colors.glassLight,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      paddingHorizontal: 12,
      paddingVertical: 9,
    },
    serverInput: {
      ...regular,
      fontSize: 13,
      color: colors.text,
      padding: 0,
    },
    presetLabel: {
      ...bold,
      fontSize: 11,
      color: colors.icon,
      marginTop: 2,
    },
    presetRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
    },
    presetChip: {
      backgroundColor: colors.glassLight,
      paddingHorizontal: 9,
      paddingVertical: 5,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: colors.border,
    },
    presetChipText: {
      ...bold,
      fontSize: 11,
      color: colors.accent,
    },
    testResultBox: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      padding: 10,
      borderRadius: 10,
      marginTop: 2,
    },
    testSuccess: {
      backgroundColor: 'rgba(16, 185, 129, 0.12)',
    },
    testFail: {
      backgroundColor: 'rgba(239, 68, 68, 0.12)',
    },
    testResultText: {
      ...bold,
      fontSize: 12,
      flex: 1,
    },
    serverActionRow: {
      flexDirection: 'row',
      gap: 8,
      marginTop: 4,
    },
    serverActionBtn: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingVertical: 10,
      borderRadius: 12,
    },
    serverTestBtn: {
      backgroundColor: colors.glassLight,
      borderWidth: 1,
      borderColor: colors.border,
    },
    serverTestBtnText: {
      ...bold,
      fontSize: 13,
      color: colors.accent,
    },
    serverSaveBtn: {
      backgroundColor: NOTEBOOK_ACTION,
    },
    serverSaveBtnText: {
      ...bold,
      fontSize: 13,
      color: NOTEBOOK_INK,
    },

    // ─── Dashboard: Account ────────────────────────────
    accountCard: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.background,
      borderRadius: 16,
      padding: 14,
      borderWidth: 1,
      borderColor: colors.border,
      gap: 12,
      marginBottom: 16,
    },
    accountIconWrap: {},
    accountEmail: {
      ...bold,
      fontSize: 14,
      color: colors.text,
      letterSpacing: -0.2,
    },
    accountLabel: {
      ...bold,
      fontSize: 12,
      color: colors.accentSecondary,
      marginTop: 2,
    },
    logoutBtn: {
      width: 36,
      height: 36,
      borderRadius: 12,
      backgroundColor: 'rgba(248,113,113,0.1)',
      borderWidth: 1,
      borderColor: 'rgba(248,113,113,0.2)',
      justifyContent: 'center',
      alignItems: 'center',
    },

    // ─── Dashboard: Status ─────────────────────────────
    statusCard: {
      backgroundColor: colors.background,
      borderRadius: 16,
      padding: 16,
      borderWidth: 1,
      borderColor: colors.border,
      marginBottom: 16,
    },
    statusRow: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    statusItem: {
      flex: 1,
      alignItems: 'center',
      gap: 6,
    },
    statusLabel: {
      ...bold,
      fontSize: 11,
      color: colors.icon,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
    },
    statusValue: {
      ...bold,
      fontSize: 15,
      color: colors.text,
    },
    statusDivider: {
      width: 1,
      height: 40,
      backgroundColor: colors.border,
    },

    // ─── Dashboard: Sync Actions ───────────────────────
    syncActions: {
      flexDirection: 'row',
      gap: 10,
      marginBottom: 16,
    },
    syncBtn: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      paddingVertical: 14,
      borderRadius: 16,
    },
    pushBtn: {
      backgroundColor: NOTEBOOK_ACTION,
      shadowColor: colors.accent,
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.35,
      shadowRadius: 10,
      elevation: 6,
    },
    pullBtn: {
      backgroundColor: colors.background,
      borderWidth: 1.5,
      borderColor: colors.border,
    },
    syncBtnText: {
      ...bold,
      fontSize: 15,
      color: NOTEBOOK_INK,
    },

    // ─── Dashboard: Auto Sync ──────────────────────────
    autoSyncRow: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.background,
      borderRadius: 16,
      padding: 14,
      borderWidth: 1,
      borderColor: colors.border,
      gap: 12,
      marginBottom: 16,
    },
    autoSyncIcon: {
      width: 38,
      height: 38,
      borderRadius: 12,
      justifyContent: 'center',
      alignItems: 'center',
    },
    autoSyncLabel: {
      ...bold,
      fontSize: 14,
      color: colors.text,
    },
    autoSyncDesc: {
      ...regular,
      fontSize: 12,
      color: colors.icon,
      marginTop: 2,
    },
    toggle: {
      width: 46,
      height: 26,
      borderRadius: 13,
      backgroundColor: colors.glassLight,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 3,
      justifyContent: 'center',
    },
    toggleActive: {
      backgroundColor: NOTEBOOK_ACTION,
      borderColor: NOTEBOOK_ACTION,
    },
    toggleKnob: {
      width: 20,
      height: 20,
      borderRadius: 10,
      backgroundColor: colors.icon,
      alignSelf: 'flex-start',
    },
    toggleKnobActive: {
      backgroundColor: NOTEBOOK_INK,
      alignSelf: 'flex-end',
    },

    // ─── Dashboard: Danger Zone ────────────────────────
    dangerSection: {
      marginTop: 4,
    },
    dangerTitle: {
      ...bold,
      fontSize: 11,
      color: colors.danger,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
      marginBottom: 8,
    },
    dangerBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingVertical: 12,
      borderRadius: 14,
      backgroundColor: 'rgba(248,113,113,0.08)',
      borderWidth: 1,
      borderColor: 'rgba(248,113,113,0.2)',
    },
    dangerBtnText: {
      ...bold,
      fontSize: 13,
      color: colors.danger,
    },
  });
}
