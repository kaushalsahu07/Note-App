import React, { useState, useMemo, useRef } from 'react';
import {
  View, TextInput, Modal, StyleSheet, Text,
  TouchableOpacity, KeyboardAvoidingView, ActivityIndicator,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import Animated, { ZoomIn, FadeInDown } from 'react-native-reanimated';
import { Colors } from '../constants/Colors';
import { useNotebookTheme, notebookTypography, NOTEBOOK_ACTION, NOTEBOOK_INK, NOTEBOOK_COLORS } from '../context/NotebookTheme';

type DialogMode = 'setup' | 'unlock' | 'change' | 'disable';

interface E2EESetupDialogProps {
  visible: boolean;
  mode: DialogMode;
  onClose?: () => void;
  onSubmit: (passphrase: string, newPassphrase?: string) => Promise<boolean>;
}

const MODE_CONFIG: Record<DialogMode, {
  icon: string;
  title: string;
  subtitle: string;
  confirmLabel: string;
  showConfirm: boolean;
  showNew: boolean;
}> = {
  setup: {
    icon: 'shield-checkmark',
    title: 'Enable E2EE',
    subtitle: 'Set a master passphrase to encrypt all your notes and passwords at rest',
    confirmLabel: 'Enable Encryption',
    showConfirm: true,
    showNew: false,
  },
  unlock: {
    icon: 'lock-open',
    title: 'Open Vault',
    subtitle: 'Enter your master passphrase to access your encrypted data',
    confirmLabel: 'Open Vault',
    showConfirm: false,
    showNew: false,
  },
  change: {
    icon: 'key',
    title: 'Change Passphrase',
    subtitle: 'Enter your current passphrase and a new one',
    confirmLabel: 'Change Passphrase',
    showConfirm: true,
    showNew: true,
  },
  disable: {
    icon: 'shield-outline',
    title: 'Disable E2EE',
    subtitle: 'Enter your passphrase to decrypt and disable encryption',
    confirmLabel: 'Disable Encryption',
    showConfirm: false,
    showNew: false,
  },
};

export default function E2EESetupDialog({
  visible, mode, onClose, onSubmit,
}: E2EESetupDialogProps) {
  const [passphrase, setPassphrase] = useState('');
  const [confirm, setConfirm] = useState('');
  const [newPassphrase, setNewPassphrase] = useState('');
  const [newConfirm, setNewConfirm] = useState('');
  const [error, setError] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const submitting = useRef(false);
  const confirmInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const newInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const newConfirmInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const { colors, fontsLoaded } = useNotebookTheme();
  const styles = useMemo(() => makeStyles(colors, fontsLoaded), [colors, fontsLoaded]);

  const config = MODE_CONFIG[mode];

  const reset = () => {
    setPassphrase('');
    setConfirm('');
    setNewPassphrase('');
    setNewConfirm('');
    setError('');
    setShowPw(false);
    setIsLoading(false);
  };

  const handleClose = () => {
    if (!onClose || submitting.current) return;
    reset();
    onClose();
  };

  const handleSubmit = async () => {
    if (submitting.current) return;
    if (!passphrase.trim()) {
      setError('Passphrase is required');
      return;
    }

    if (mode === 'setup' || mode === 'change') {
      const toCheck = mode === 'change' ? newPassphrase : passphrase;
      const toConfirm = mode === 'change' ? newConfirm : confirm;

      if (toCheck.length < 4) {
        setError('Passphrase must be at least 4 characters');
        return;
      }
      if (toCheck !== toConfirm) {
        setError('Passphrases do not match');
        return;
      }
    }

    submitting.current = true;
    setIsLoading(true);
    setError('');

    try {
      // Let the loading state render before the JavaScript fallback starts.
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      const success = await onSubmit(
        passphrase,
        mode === 'change' ? newPassphrase : undefined
      );
      if (success) {
        reset();
      } else {
        setError(
          mode === 'unlock'
            ? 'Wrong passphrase. Please try again.'
            : mode === 'change'
            ? 'Current passphrase is incorrect.'
            : 'Failed. Please try again.'
        );
      }
    } catch (err: any) {
      setError(err?.message || 'An error occurred');
    } finally {
      submitting.current = false;
      setIsLoading(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={handleClose}>
      <KeyboardAvoidingView style={styles.overlay} behavior="padding">
        <Animated.View entering={ZoomIn.duration(350)} style={styles.dialog}>
          {/* Icon */}
          <View style={[styles.iconWrap, { backgroundColor: mode === 'disable' ? NOTEBOOK_COLORS[2] : NOTEBOOK_COLORS[0] }]}>
            <Ionicons name={config.icon as any} size={28} color={NOTEBOOK_INK} />
          </View>

          <Text accessibilityRole="header" style={styles.title}>{config.title}</Text>
          <Text style={styles.subtitle}>{config.subtitle}</Text>

          {/* Passphrase input */}
          <Text style={styles.fieldLabel}>
            {mode === 'change' ? 'Current Passphrase' : 'Master Passphrase'}
          </Text>
          <View style={styles.inputRow}>
            <Ionicons name="key-outline" size={16} color={colors.icon} style={{ marginRight: 8 }} />
            <TextInput
              style={styles.input}
              value={passphrase}
              onChangeText={t => { setPassphrase(t); setError(''); }}
              placeholder="Enter passphrase"
              placeholderTextColor={colors.icon}
              secureTextEntry={!showPw}
              editable={!isLoading}
              autoFocus
              returnKeyType={config.showConfirm || config.showNew ? 'next' : 'done'}
              onSubmitEditing={() => {
                if (config.showNew) newInputRef.current?.focus();
                else if (config.showConfirm) confirmInputRef.current?.focus();
                else void handleSubmit();
              }}
            />
            <TouchableOpacity onPress={() => setShowPw(!showPw)} style={styles.eyeBtn}>
              <Ionicons name={showPw ? 'eye-off' : 'eye'} size={18} color={colors.icon} />
            </TouchableOpacity>
          </View>

          {/* Confirm — for setup mode */}
          {config.showConfirm && !config.showNew && (
            <>
              <Text style={styles.fieldLabel}>Confirm Passphrase</Text>
              <View style={styles.inputRow}>
                <Ionicons name="checkmark-circle-outline" size={16} color={colors.icon} style={{ marginRight: 8 }} />
                <TextInput
                  ref={confirmInputRef}
                  style={styles.input}
                  value={confirm}
                  onChangeText={t => { setConfirm(t); setError(''); }}
                  placeholder="Confirm passphrase"
                  placeholderTextColor={colors.icon}
                  secureTextEntry={!showPw}
                  editable={!isLoading}
                  returnKeyType="done"
                  onSubmitEditing={() => { void handleSubmit(); }}
                />
              </View>
            </>
          )}

          {/* New passphrase — for change mode */}
          {config.showNew && (
            <>
              <View style={styles.divider} />
              <Text style={styles.fieldLabel}>New Passphrase</Text>
              <View style={styles.inputRow}>
                <Ionicons name="key-outline" size={16} color={colors.icon} style={{ marginRight: 8 }} />
                <TextInput
                  ref={newInputRef}
                  style={styles.input}
                  value={newPassphrase}
                  onChangeText={t => { setNewPassphrase(t); setError(''); }}
                  placeholder="Enter new passphrase"
                  placeholderTextColor={colors.icon}
                  secureTextEntry={!showPw}
                  editable={!isLoading}
                  returnKeyType="next"
                  onSubmitEditing={() => newConfirmInputRef.current?.focus()}
                />
              </View>

              <Text style={styles.fieldLabel}>Confirm New Passphrase</Text>
              <View style={styles.inputRow}>
                <Ionicons name="checkmark-circle-outline" size={16} color={colors.icon} style={{ marginRight: 8 }} />
                <TextInput
                  ref={newConfirmInputRef}
                  style={styles.input}
                  value={newConfirm}
                  onChangeText={t => { setNewConfirm(t); setError(''); }}
                  placeholder="Confirm new passphrase"
                  placeholderTextColor={colors.icon}
                  secureTextEntry={!showPw}
                  editable={!isLoading}
                  returnKeyType="done"
                  onSubmitEditing={() => { void handleSubmit(); }}
                />
              </View>
            </>
          )}

          {/* Error */}
          {!!error && (
            <Animated.View entering={FadeInDown.duration(200)} style={styles.errorRow}>
              <Ionicons name="alert-circle" size={14} color={colors.danger} />
              <Text style={styles.errorText} accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>
            </Animated.View>
          )}

          {/* Info pill */}
          {mode === 'setup' && (
            <View style={styles.infoPill}>
              <Ionicons name="information-circle" size={14} color={colors.accent} />
              <Text style={styles.infoText}>
                Remember this passphrase: it cannot be recovered if lost
              </Text>
            </View>
          )}

          {/* Buttons */}
          <View style={styles.btnRow}>
            {onClose && (
              <TouchableOpacity style={styles.cancelBtn} onPress={handleClose} disabled={isLoading}>
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity
              style={[
                styles.confirmBtn,
                { backgroundColor: mode === 'disable' ? NOTEBOOK_COLORS[2] : NOTEBOOK_ACTION },
                isLoading && { opacity: 0.6 },
              ]}
              onPress={handleSubmit}
              disabled={isLoading}
            >
              {isLoading ? (
                <>
                  <ActivityIndicator size="small" color={NOTEBOOK_INK} />
                  {mode === 'unlock' && <Text style={styles.confirmBtnText}>Checking…</Text>}
                </>
              ) : (
                <>
                  <Ionicons name={config.icon as any} size={15} color={NOTEBOOK_INK} />
                  <Text style={styles.confirmBtnText}>{config.confirmLabel}</Text>
                </>
              )}
            </TouchableOpacity>
          </View>
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

type ThemeColors = typeof Colors.dark;

function makeStyles(colors: ThemeColors, fontsLoaded: boolean) {
  const { bold, regular } = notebookTypography(fontsLoaded);
  return StyleSheet.create({
    overlay: {
      flex: 1,
      backgroundColor: 'rgba(16, 16, 18, 0.88)',
      justifyContent: 'center',
      alignItems: 'center',
      padding: 24,
    },
    dialog: {
      backgroundColor: colors.surfaceSolid,
      borderRadius: 28,
      padding: 26,
      width: '100%',
      maxWidth: 400,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: 'center',
    },
    iconWrap: {
      width: 64,
      height: 64,
      borderRadius: 32,
      borderWidth: 1,
      borderColor: colors.border,
      justifyContent: 'center',
      alignItems: 'center',
      marginBottom: 16,
    },
    title: {
      ...bold,
      fontSize: 22,
      color: colors.text,
      letterSpacing: -0.5,
      marginBottom: 6,
    },
    subtitle: {
      ...regular,
      fontSize: 13,
      color: colors.icon,
      marginBottom: 20,
      textAlign: 'center',
      lineHeight: 19,
      paddingHorizontal: 8,
    },
    fieldLabel: {
      ...bold,
      alignSelf: 'flex-start',
      fontSize: 11,
      color: colors.icon,
      letterSpacing: 0.5,
      textTransform: 'uppercase',
      marginBottom: 6,
      marginTop: 4,
    },
    inputRow: {
      flexDirection: 'row',
      alignItems: 'center',
      width: '100%',
      backgroundColor: colors.background,
      borderRadius: 14,
      borderWidth: 1.5,
      borderColor: colors.border,
      paddingHorizontal: 14,
      marginBottom: 10,
    },
    input: {
      ...regular,
      flex: 1,
      paddingVertical: 13,
      fontSize: 15,
      color: colors.text,
    },
    eyeBtn: { padding: 6 },
    divider: {
      width: '100%',
      height: 1,
      backgroundColor: colors.border,
      marginVertical: 12,
    },
    errorRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginTop: 6,
      marginBottom: 4,
      alignSelf: 'flex-start',
    },
    errorText: {
      ...regular,
      color: colors.danger,
      fontSize: 13,
    },
    infoPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: colors.glassLight,
      borderRadius: 12,
      paddingHorizontal: 14,
      paddingVertical: 10,
      marginTop: 8,
      width: '100%',
      borderWidth: 1,
      borderColor: colors.border,
    },
    infoText: {
      ...regular,
      flex: 1,
      fontSize: 12,
      color: colors.icon,
      lineHeight: 17,
    },
    btnRow: {
      flexDirection: 'row',
      gap: 12,
      width: '100%',
      marginTop: 18,
    },
    cancelBtn: {
      flex: 1,
      backgroundColor: colors.background,
      borderRadius: 14,
      paddingVertical: 14,
      alignItems: 'center',
      borderWidth: 1,
      borderColor: colors.border,
    },
    cancelBtnText: { ...bold, color: colors.icon, fontSize: 15, },
    confirmBtn: {
      flex: 1.3,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      borderRadius: 14,
      paddingVertical: 14,
    },
    confirmBtnText: { ...bold, color: NOTEBOOK_INK, fontSize: 14, },
  });
}
