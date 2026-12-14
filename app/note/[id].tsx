import { CustomAlert as Alert } from '../../components/CustomAlert';
import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { View, TextInput, TouchableOpacity, Text, StyleSheet, ScrollView, Keyboard, KeyboardAvoidingView, Platform } from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { loadAllNotes, updateNote, Note, upsertNotePasswordInManager, deleteNotePasswordFromManager, archiveNotes, unarchiveNotes } from '../../utils/storage';
import { hashPassword, verifyPassword } from '../../utils/passwordUtils';
import Ionicons from '@expo/vector-icons/Ionicons';
import AccessPasswordDialog from '../../components/AccessPasswordDialog';
import PasswordProtectionDialog from '../../components/PasswordProtectionDialog';
import NoteLabels from '../../components/NoteLabels';
import Animated, { useSharedValue, useAnimatedStyle, withSpring } from 'react-native-reanimated';
import { Colors } from '../../constants/Colors';
import { useNotebookTheme, notebookTypography, NOTEBOOK_ACTION, NOTEBOOK_INK } from '../../context/NotebookTheme';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';


export default function NoteViewScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors, isDark, fontsLoaded } = useNotebookTheme();
  const { top, bottom } = useSafeAreaInsets();
  const styles = useMemo(() => makeStyles(colors, fontsLoaded, top, bottom), [colors, fontsLoaded, top, bottom]);
  const [title, setTitle] = useState('');
  const [labels, setLabels] = useState<string[]>([]);
  const contentRef = useRef('');
  const [initialContent, setInitialContent] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [originalNote, setOriginalNote] = useState<Note | null>(null);
  const [showPasswordDialog, setShowPasswordDialog] = useState(false);
  const [showSetPasswordDialog, setShowSetPasswordDialog] = useState(false);
  const [isLocked, setIsLocked] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [isContentFocused, setIsContentFocused] = useState(false);
  const contentInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);

  const btnScale = useSharedValue(1);
  const btnStyle = useAnimatedStyle(() => ({ transform: [{ scale: btnScale.value }] }));

  const handleContentChange = useCallback((text: string) => {
    contentRef.current = text;
  }, []);

  const handleContentFocus = useCallback(() => {
    setIsEditing(true);
    setInitialContent(contentRef.current);
    setIsContentFocused(true);
  }, []);

  useEffect(() => {
    async function loadNoteData() {
      try {
        const notes = await loadAllNotes();
        const note = notes.find(n => n.id === id);
        if (note) {
          setLabels(note.labels ?? []);
          if (note.isPasswordProtected) {
            setIsLocked(true);
            setShowPasswordDialog(true);
            setOriginalNote(note);
          } else {
            setTitle(note.title);
            contentRef.current = note.content;
            setInitialContent(contentRef.current);
            setOriginalNote(note);
          }
        } else {
          Alert.alert('Error', 'Note not found');
          router.back();
        }
      } catch {
        Alert.alert('Error', 'Failed to load note');
        router.back();
      }
    }
    if (id) void loadNoteData();
  }, [id, router]);

  useEffect(() => {
    if (isContentFocused) {
      const timer = setTimeout(() => contentInputRef.current?.focus(), 50);
      return () => clearTimeout(timer);
    }
  }, [isContentFocused]);

  const handleVerifyPassword = async (password: string) => {
    const isValid = await verifyPassword(password, originalNote?.password);
    if (isValid) {
      setIsLocked(false);
      setShowPasswordDialog(false);
      setTitle(originalNote?.title || '');
      contentRef.current = originalNote?.content || '';
      setInitialContent(contentRef.current);
    } else {
      Alert.alert('Wrong Password', 'Please try again.');
    }
  };

  const handleSave = async () => {
    if (isSaving) return;
    if (!title.trim() && !contentRef.current.trim()) {
      Alert.alert('Empty Note', 'Please enter a title and content before saving.');
      return;
    }
    if (!title.trim()) {
      Alert.alert('Title Required', 'Please enter a title for your note.');
      return;
    }
    if (!contentRef.current.trim()) {
      Alert.alert('Content Required', 'Please enter some content for your note.');
      return;
    }

    btnScale.set(withSpring(0.93));
    setTimeout(() => { btnScale.set(withSpring(1)); }, 150);
    setIsSaving(true);
    try {
      const updated: Note = {
        ...originalNote!,
        title: title.trim(),
        content: contentRef.current.trim(),
        labels,
        lastModified: new Date().toISOString(),
      };
      const success = await updateNote(updated);
      if (success) {
        setIsEditing(false);
        setTitle(updated.title);
        setInitialContent(updated.content);
        contentRef.current = updated.content;
        setIsContentFocused(false);
        setOriginalNote(updated);
        Keyboard.dismiss();
      } else {
        Alert.alert('Error', 'Failed to save changes');
      }
    } catch {
      Alert.alert('Error', 'An unexpected error occurred');
    } finally {
      setIsSaving(false);
    }
  };

  const handleSetPassword = async (password: string, hint: string) => {
    if (!originalNote) return;
    const hashedPassword = await hashPassword(password);
    const updated: Note = {
      ...originalNote,
      isPasswordProtected: true,
      password: hashedPassword,
      passwordHint: hint,
      lastModified: new Date().toISOString(),
    };
    const success = await updateNote(updated);
    if (success) {
      setOriginalNote(updated);
      Alert.alert('Note locked', 'Save a copy of this password in Password Manager?', [
        { text: 'Skip', style: 'cancel' },
        { text: 'Save password', onPress: () => upsertNotePasswordInManager(originalNote.id, originalNote.title, password) },
      ]);
    } else {
      Alert.alert('Error', 'Failed to set password.');
    }
  };

  const handleRemovePassword = () => {
    Alert.alert(
      'Remove Protection',
      'This note will no longer require a password to open. Continue?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove', style: 'destructive',
          onPress: async () => {
            if (!originalNote) return;
            const updated: Note = {
              ...originalNote,
              isPasswordProtected: false,
              password: undefined,
              passwordHint: undefined,
              lastModified: new Date().toISOString(),
            };
            const success = await updateNote(updated);
            if (success) {
              await deleteNotePasswordFromManager(originalNote.id);
              setOriginalNote(updated);
              Alert.alert('🔓 Unlocked', 'Password protection removed.');
            }
          },
        },
      ]
    );
  };

  const handleLockPress = () => {
    if (originalNote?.isPasswordProtected) {
      handleRemovePassword();
    } else {
      setShowSetPasswordDialog(true);
    }
  };

  const isArchived = originalNote?.archived === true;

  const handleArchiveToggle = () => {
    if (isArchived) {
      Alert.alert(
        'Unarchive Note',
        'This note will be restored to your main notes.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Unarchive',
            onPress: async () => {
              if (!id) return;
              await unarchiveNotes([id]);
              router.back();
            },
          },
        ]
      );
    } else {
      Alert.alert(
        'Archive Note',
        'This note will be moved to your archive. You can restore it anytime.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Archive',
            onPress: async () => {
              if (!id) return;
              await archiveNotes([id]);
              router.back();
            },
          },
        ]
      );
    }
  };

  const handleBack = () => {
    // If content is focused, just unfocus and show title/meta again
    if (isContentFocused) {
      Keyboard.dismiss();
      setInitialContent(contentRef.current);
      setIsContentFocused(false);
      return;
    }

    const hasChanges = title.trim() !== originalNote?.title.trim() || contentRef.current.trim() !== originalNote?.content.trim() ||
      JSON.stringify(labels) !== JSON.stringify(originalNote?.labels ?? []);
    if (isEditing && hasChanges) {
      Alert.alert('Discard Changes', 'Are you sure?', [
        { text: 'Keep Editing', style: 'cancel' },
        { text: 'Discard', style: 'destructive', onPress: () => router.back() },
      ]);
    } else {
      router.back();
    }
  };

  if (isLocked) {
    return (
      <View style={styles.container}>
        <StatusBar style={isDark ? 'light' : 'dark'} />
        <View style={styles.lockedScreen}>
          <View style={styles.lockIcon}>
            <Ionicons name="lock-closed" size={40} color={colors.accent} />
          </View>
          <Text style={styles.lockedTitle}>Protected Note</Text>
          <Text style={styles.lockedSub}>Enter password to open note</Text>
          <TouchableOpacity style={styles.backFromLock} onPress={() => router.back()}>
            <Ionicons name="arrow-back" size={18} color={colors.icon} />
            <Text style={styles.backFromLockText}>Go Back</Text>
          </TouchableOpacity>
        </View>
        <AccessPasswordDialog
          visible={showPasswordDialog}
          onClose={() => { setShowPasswordDialog(false); router.back(); }}
          onVerifyPassword={handleVerifyPassword}
          hint={originalNote?.passwordHint}
        />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <StatusBar style={isDark ? 'light' : 'dark'} />

      {/* Header — always visible */}
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={handleBack} activeOpacity={0.8}>
          <Ionicons name="chevron-back" size={20} color={colors.icon} />
          <Text style={styles.backText}>{isContentFocused ? 'Finish typing' : 'Notes'}</Text>
        </TouchableOpacity>

        <View style={styles.headerRight}>
          {!isContentFocused && (
            <>
              <TouchableOpacity style={styles.iconBtn} accessibilityRole="button" accessibilityLabel={isArchived ? 'Restore from archive' : 'Archive note'} onPress={handleArchiveToggle} activeOpacity={0.8}>
                <Ionicons
                  name={isArchived ? 'arrow-undo-outline' : 'archive-outline'}
                  size={18}
                  color={isArchived ? colors.accentSecondary : colors.icon}
                />
              </TouchableOpacity>
              <TouchableOpacity style={styles.iconBtn} accessibilityRole="button" accessibilityLabel={originalNote?.isPasswordProtected ? 'Note protection options' : 'Protect note'} onPress={handleLockPress} activeOpacity={0.8}>
                <Ionicons
                  name={originalNote?.isPasswordProtected ? 'lock-closed' : 'lock-open-outline'}
                  size={18}
                  color={originalNote?.isPasswordProtected ? colors.accentTertiary : colors.icon}
                />
              </TouchableOpacity>
            </>
          )}

          {isEditing ? (
            <Animated.View style={btnStyle}>
              <TouchableOpacity
                style={styles.saveBtn}
                onPress={handleSave}
                disabled={isSaving}
                activeOpacity={0.9}
              >
                <Ionicons name="checkmark" size={16} color={NOTEBOOK_INK} />
                <Text style={styles.saveBtnText}>{isSaving ? 'Saving…' : 'Save'}</Text>
              </TouchableOpacity>
            </Animated.View>
          ) : (
            <TouchableOpacity style={styles.editBtn} onPress={() => setIsEditing(true)} activeOpacity={0.8}>
              <Ionicons name="pencil" size={16} color={colors.accent} />
              <Text style={styles.editBtnText}>Edit</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* VIEW / EDIT MODE — title + meta + content in a scrollview */}
      {!isContentFocused && (
        <ScrollView
          style={styles.scroll}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: 100 }}
        >
          <TextInput
            style={styles.titleInput}
            accessibilityLabel="Note title"
            value={title}
            onChangeText={setTitle}
            placeholder="Title..."
            placeholderTextColor={colors.icon}
            maxLength={100}
            editable={isEditing}
            onFocus={() => setIsEditing(true)}
          />

          <View style={styles.metaRow}>
            <Ionicons name="calendar-outline" size={13} color={colors.icon} />
            <Text style={styles.metaText}>{originalNote?.date || ''}</Text>
            {originalNote?.lastModified && (
              <>
                <View style={styles.metaDot} />
                <Ionicons name="time-outline" size={13} color={colors.icon} />
                <Text style={styles.metaText}>
                  {new Date(originalNote.lastModified).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </Text>
              </>
            )}
          </View>

          <NoteLabels labels={labels} onChange={isEditing ? setLabels : undefined} />

          <View style={styles.divider} />

          <TextInput
            style={styles.contentInputView}
            defaultValue={initialContent}
            onChangeText={handleContentChange}
            placeholder="Your note content..."
            placeholderTextColor={colors.icon}
            multiline
            textAlignVertical="top"
            editable={isEditing}
            onFocus={handleContentFocus}
            scrollEnabled={false}
          />
        </ScrollView>
      )}

      {/* FULL-SCREEN CONTENT EDIT — only mounted when focused */}
      {isContentFocused && (
        <TextInput
          ref={contentInputRef}
          style={styles.contentInput}
          defaultValue={initialContent}
          onChangeText={handleContentChange}
          placeholder="Your note content..."
          placeholderTextColor={colors.icon}
          multiline
          textAlignVertical="top"
          scrollEnabled
          autoFocus
        />
      )}

      <PasswordProtectionDialog
        visible={showSetPasswordDialog}
        onClose={() => setShowSetPasswordDialog(false)}
        onSetPassword={handleSetPassword}
      />
    </KeyboardAvoidingView>
  );
}

type ThemeColors = typeof Colors.dark;

function makeStyles(colors: ThemeColors, fontsLoaded: boolean, top: number, bottom: number) {
  const { bold, regular } = notebookTypography(fontsLoaded);
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background, paddingBottom: bottom },
    header: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingHorizontal: 20,
      paddingTop: top + 12,
      paddingBottom: 12,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    backBtn: {
      flexDirection: 'row', alignItems: 'center', gap: 4,
      minHeight: 44, paddingVertical: 6, paddingHorizontal: 4,
    },
    backText: { color: colors.icon, fontSize: 16, ...regular },
    headerRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    iconBtn: {
      width: 44, height: 44, borderRadius: 16,
      backgroundColor: colors.surfaceSolid,
      borderWidth: 1, borderColor: colors.border,
      justifyContent: 'center', alignItems: 'center',
    },
    saveBtn: {
      flexDirection: 'row', alignItems: 'center', gap: 6,
      backgroundColor: NOTEBOOK_ACTION,
      paddingVertical: 9, paddingHorizontal: 16,
      borderRadius: 20,
    },
    saveBtnText: { color: NOTEBOOK_INK, fontSize: 14, ...bold },
    editBtn: {
      flexDirection: 'row', alignItems: 'center', gap: 6,
      backgroundColor: colors.glassLight,
      paddingVertical: 9, paddingHorizontal: 16,
      borderRadius: 20, borderWidth: 1, borderColor: colors.border,
    },
    editBtnText: { color: colors.accent, fontSize: 14, ...bold },
    titleInput: {
      fontSize: 34, ...bold, color: colors.text,
      paddingHorizontal: 22, paddingTop: 24, paddingBottom: 8,
      letterSpacing: -1.2,
    },
    metaRow: {
      flexDirection: 'row', alignItems: 'center', gap: 6,
      paddingHorizontal: 22, paddingBottom: 16,
    },
    metaText: { fontSize: 12, color: colors.icon, ...regular },
    metaDot: {
      width: 3, height: 3, borderRadius: 2,
      backgroundColor: colors.icon, opacity: 0.4, marginHorizontal: 2,
    },
    divider: {
      height: 1, backgroundColor: colors.border,
      marginHorizontal: 22, marginBottom: 4,
    },
    contentInput: {
      flex: 1,
      fontSize: 17, color: colors.text,
      paddingHorizontal: 22, paddingTop: 16, paddingBottom: 40,
      lineHeight: 28, ...regular,
    },
    contentInputView: {
      fontSize: 17, color: colors.text,
      padding: 16, marginHorizontal: 20, marginTop: 10,
      backgroundColor: colors.surfaceSolid, borderWidth: 1, borderColor: colors.border, borderRadius: 20,
      lineHeight: 28, minHeight: 300, ...regular,
    },
    scroll: { flex: 1 },
    // Locked screen
    lockedScreen: {
      flex: 1, justifyContent: 'center', alignItems: 'center',
      padding: 40, gap: 12,
    },
    lockIcon: {
      width: 96, height: 96, borderRadius: 48,
      backgroundColor: colors.glassLight,
      borderWidth: 1, borderColor: colors.border,
      justifyContent: 'center', alignItems: 'center', marginBottom: 8,
    },
    lockedTitle: { fontSize: 24, ...bold, color: colors.text, letterSpacing: -0.5 },
    lockedSub: { ...regular, fontSize: 15, color: colors.icon, textAlign: 'center' },
    backFromLock: {
      flexDirection: 'row', alignItems: 'center', gap: 8,
      marginTop: 24, paddingVertical: 12, paddingHorizontal: 24,
      backgroundColor: colors.surfaceSolid,
      borderRadius: 20, borderWidth: 1, borderColor: colors.border,
    },
    backFromLockText: { color: colors.icon, fontSize: 15, ...bold },
  });
}
