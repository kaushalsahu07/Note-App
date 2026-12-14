import React, { useState, useMemo } from 'react';
import { View, TextInput, Modal, StyleSheet, Text, TouchableOpacity, KeyboardAvoidingView } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import Animated, { ZoomIn } from 'react-native-reanimated';
import { Colors } from '../constants/Colors';
import { useNotebookTheme, notebookTypography, NOTEBOOK_ACTION, NOTEBOOK_INK, NOTEBOOK_COLORS } from '../context/NotebookTheme';

interface AccessPasswordDialogProps {
  visible: boolean;
  onClose: () => void;
  onVerifyPassword: (password: string) => void;
  hint?: string;
}

export default function AccessPasswordDialog({
  visible, onClose, onVerifyPassword, hint,
}: AccessPasswordDialogProps) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [showHint, setShowHint] = useState(false);
  const { colors, fontsLoaded } = useNotebookTheme();
  const styles = useMemo(() => makeStyles(colors, fontsLoaded), [colors, fontsLoaded]);

  const handleVerify = () => {
    if (!password.trim()) {
      setError('Please enter the password');
      return;
    }
    onVerifyPassword(password);
    setPassword('');
    setError('');
  };

  const handleClose = () => {
    setPassword('');
    setError('');
    setShowHint(false);
    onClose();
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={handleClose}>
      <KeyboardAvoidingView style={styles.overlay} behavior="padding">
        <Animated.View entering={ZoomIn.duration(350)} style={styles.dialog}>
          {/* Icon */}
          <View style={styles.iconWrap}>
            <Ionicons name="lock-closed" size={28} color={NOTEBOOK_INK} />
          </View>

          <Text style={styles.title}>Protected Note</Text>
          <Text style={styles.subtitle}>Enter password to open</Text>

          {/* Password input */}
          <View style={styles.inputRow}>
            <TextInput
              style={styles.input}
              value={password}
              onChangeText={t => { setPassword(t); setError(''); }}
              placeholder="Enter password"
              placeholderTextColor={colors.icon}
              secureTextEntry={!showPw}
              autoFocus
              onSubmitEditing={handleVerify}
              returnKeyType="done"
            />
            <TouchableOpacity onPress={() => setShowPw(!showPw)} style={styles.eyeBtn}>
              <Ionicons name={showPw ? 'eye-off' : 'eye'} size={18} color={colors.icon} />
            </TouchableOpacity>
          </View>

          {!!error && (
            <View style={styles.errorRow}>
              <Ionicons name="alert-circle" size={13} color={colors.danger} />
              <Text style={styles.errorText}>{error}</Text>
            </View>
          )}

          <TouchableOpacity onPress={() => setShowHint(h => !h)} style={styles.hintToggle}>
            <Ionicons name="help-circle-outline" size={14} color={colors.accent} />
            <Text style={styles.hintToggleText}>Forgot Password?</Text>
          </TouchableOpacity>

          {showHint && (
            <View style={styles.hintBox}>
              <Text style={styles.hintLabel}>Hint</Text>
              <Text style={styles.hintText}>{hint?.trim() ? hint : 'No hint was set for this note.'}</Text>
            </View>
          )}

          <View style={styles.btnRow}>
            <TouchableOpacity style={styles.cancelBtn} onPress={handleClose}>
              <Text style={styles.cancelBtnText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.confirmBtn, !password.trim() && { opacity: 0.4 }]}
              onPress={handleVerify}
              disabled={!password.trim()}
            >
              <Ionicons name="lock-open-outline" size={15} color={NOTEBOOK_INK} />
              <Text style={styles.confirmBtnText}>Open</Text>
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
    padding: 28,
  },
  dialog: {
    backgroundColor: colors.surfaceSolid,
    borderRadius: 28,
    padding: 28,
    width: '100%',
    maxWidth: 400,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    shadowColor: colors.accent,
    shadowOffset: { width: 0, height: 16 },
    shadowOpacity: 0.2,
    shadowRadius: 32,
    elevation: 20,
  },
  iconWrap: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: NOTEBOOK_COLORS[0],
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
    fontSize: 14,
    color: colors.icon,
    marginBottom: 22,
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
    marginBottom: 8,
  },
  input: {
    ...regular,
    flex: 1,
    paddingVertical: 14,
    fontSize: 16,
    color: colors.text,
  },
  eyeBtn: { padding: 6 },
  errorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginBottom: 12,
    alignSelf: 'flex-start',
  },
  errorText: {
    ...regular,
    color: colors.danger,
    fontSize: 13,
  },
  hintToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    alignSelf: 'flex-start',
    marginBottom: 8,
  },
  hintToggleText: {
    ...bold,
    fontSize: 13,
    color: colors.accent,
  },
  hintBox: {
    width: '100%',
    backgroundColor: `${colors.accent}12`,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: `${colors.accent}30`,
    padding: 12,
    marginBottom: 8,
  },
  hintLabel: {
    ...bold,
    fontSize: 11,
    color: colors.accent,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  hintText: {
    ...regular,
    fontSize: 14,
    color: colors.text,
  },
  btnRow: {
    flexDirection: 'row',
    gap: 12,
    width: '100%',
    marginTop: 10,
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
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: NOTEBOOK_ACTION,
    borderRadius: 14,
    paddingVertical: 14,
    shadowColor: colors.accent,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.4,
    shadowRadius: 8,
    elevation: 6,
  },
  confirmBtnText: { ...bold, color: NOTEBOOK_INK, fontSize: 15, },
  });
}