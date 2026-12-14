import { CustomAlert as Alert } from '../components/CustomAlert';
import React, { useMemo, useRef, useState, useEffect, useCallback } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Modal, TextInput, BackHandler, KeyboardAvoidingView, ScrollView, Keyboard } from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import SearchBar from '../components/SearchBar';
import NotebookGrid from '../components/NotebookGrid';
import { LabelDialog } from '../components/NoteLabels';
import {
  matchesNoteSearch, loadNotes, togglePinNotes, Note, deleteNotes, updateNote, setNotesChangeListener, removeNotesChangeListener,
  archiveNotes, loadNoteLabelCatalog, noteLabelKey, isE2EEEnabled, getSessionPassphrase,
} from '../utils/storage';
import Settings from '../components/Settings';
import Ionicons from '@expo/vector-icons/Ionicons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Animated, {
  FadeInDown, FadeInUp, FadeOutDown, ZoomIn,
  useSharedValue, useAnimatedStyle, withSpring,
} from 'react-native-reanimated';
import { useNotebookTheme, notebookTypography } from '../context/NotebookTheme';
import { Colors } from '../constants/Colors';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

type NoteFilter = 'All' | 'Pinned' | 'Lists' | `label:${string}`;

const USERNAME_KEY = 'user_name';

export default function NotesScreen() {
  const router = useRouter();
  const { colors, isDark, fontsLoaded } = useNotebookTheme();
  const { top, bottom } = useSafeAreaInsets();
  const styles = useMemo(() => makeStyles(colors, top, bottom, fontsLoaded), [colors, top, bottom, fontsLoaded]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [filter, setFilter] = useState<NoteFilter>('All');
  const [query, setQuery] = useState('');
  const [labelCatalog, setLabelCatalog] = useState<string[]>([]);
  const [showLabelDialog, setShowLabelDialog] = useState(false);
  const filterScrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const revealNewLabel = useRef<string | null>(null);
  const catalogRevision = useRef(0);
  const [refreshing, setRefreshing] = useState(false);
  const [username, setUsername] = useState('');
  const [showUsernameModal, setShowUsernameModal] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [tempUsername, setTempUsername] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isSelectionMode, setIsSelectionMode] = useState(false);

  const fabScale = useSharedValue(1);
  const fabAnimStyle = useAnimatedStyle(() => ({
    transform: [{ scale: fabScale.value }],
  }));

  useEffect(() => {
    checkUsername();
    loadStoredNotes();
    setNotesChangeListener(setNotes);
    return removeNotesChangeListener;
  }, []);

  useFocusEffect(useCallback(() => {
    let active = true;
    const revision = catalogRevision.current;
    const loadLabels = async () => {
      if (await isE2EEEnabled() && !getSessionPassphrase()) return;
      if (!active) return;
      const labels = await loadNoteLabelCatalog();
      if (active && revision === catalogRevision.current) setLabelCatalog(labels);
    };
    void loadLabels().catch(error => console.error('Failed to load labels:', error));
    return () => { active = false; };
    // Sync and restore publish a fresh notes array even for catalog-only changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes]));

  // Exit selection mode on hardware back
  useEffect(() => {
    if (!isSelectionMode) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      clearSelection();
      return true;
    });
    return () => sub.remove();
  }, [isSelectionMode]);

  async function checkUsername() {
    try {
      const saved = await AsyncStorage.getItem(USERNAME_KEY);
      if (saved) setUsername(saved);
      else setShowUsernameModal(true);
    } catch (e) { console.error(e); }
  }

  const saveUsername = async () => {
    if (!tempUsername.trim()) return;
    try {
      await AsyncStorage.setItem(USERNAME_KEY, tempUsername.trim());
      setUsername(tempUsername.trim());
      setShowUsernameModal(false);
    } catch (e) { console.error(e); }
  };

  async function loadStoredNotes() {
    try {
      const storedNotes = await loadNotes();
      setNotes(storedNotes);
    } catch {
      Alert.alert('Error', 'Failed to load notes');
    }
  }

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try { await loadStoredNotes(); }
    finally { setRefreshing(false); }
  }, []);

  const handleTaskToggle = useCallback(async (noteId: string, taskId: string) => {
    const noteToUpdate = notes.find(n => n.id === noteId);
    if (!noteToUpdate?.tasks) return;
    const updatedTasks = noteToUpdate.tasks.map(t =>
      t.id === taskId ? { ...t, completed: !t.completed } : t
    );
    const updatedNote = { ...noteToUpdate, tasks: updatedTasks, lastModified: new Date().toISOString() };
    await updateNote(updatedNote);
  }, [notes]);

  function clearSelection() {
    setSelectedIds([]);
    setIsSelectionMode(false);
  }

  const handleLongPress = useCallback((id: string) => {
    setIsSelectionMode(true);
    setSelectedIds([id]);
  }, []);

  const handleCardPress = useCallback((item: Note) => {
    if (isSelectionMode) {
      setSelectedIds(prev =>
        prev.includes(item.id) ? prev.filter(i => i !== item.id) : [...prev, item.id]
      );
    } else {
      router.push(item.tasks ? `/edit/todo/${item.id}` : `/note/${item.id}`);
    }
  }, [isSelectionMode, router]);

  const allSelectedPinned = selectedIds.length > 0 &&
    selectedIds.every(id => notes.find(n => n.id === id)?.pinned);

  const handlePinSelected = async () => {
    if (selectedIds.length > 0) {
      await togglePinNotes(selectedIds);
      clearSelection();
    }
  };

  const handleDeleteSelected = () => {
    Alert.alert(
      `Delete ${selectedIds.length} item${selectedIds.length > 1 ? 's' : ''}?`,
      'This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete', style: 'destructive',
          onPress: async () => {
            await deleteNotes(selectedIds);
            clearSelection();
            loadStoredNotes();
          },
        },
      ]
    );
  };

  const handleArchiveSelected = async () => {
    await archiveNotes(selectedIds);
    clearSelection();
    loadStoredNotes();
  };

  const { orderedNotes, listCount, pinnedCount, labelCounts, labels } = useMemo(() => {
    const pinned: Note[] = [];
    const unpinned: Note[] = [];
    const labels = new Map(labelCatalog.map(label => [noteLabelKey(label), label]));
    const labelCounts = new Map<string, number>();
    let listCount = 0;
    for (const note of notes) {
      (note.pinned ? pinned : unpinned).push(note);
      if (note.tasks) listCount++;
      if (note.isPasswordProtected) continue;
      const noteKeys = new Set<string>();
      for (const label of note.labels ?? []) {
        const key = noteLabelKey(label);
        if (!labels.has(key)) labels.set(key, label);
        noteKeys.add(key);
      }
      for (const key of noteKeys) labelCounts.set(key, (labelCounts.get(key) ?? 0) + 1);
    }
    return { orderedNotes: pinned.concat(unpinned), listCount, pinnedCount: pinned.length, labelCounts, labels };
  }, [notes, labelCatalog]);

  const selectedLabelKey = filter.startsWith('label:') ? filter.slice('label:'.length) : null;
  const search = query.trim().toLowerCase();
  const filteredNotes = useMemo(() => orderedNotes.filter(note => {
    if (search && !matchesNoteSearch(note, search)) return false;
    if (filter === 'Pinned') return note.pinned;
    if (filter === 'Lists') return !!note.tasks;
    if (selectedLabelKey === null) return true;
    return !note.isPasswordProtected && note.labels?.some(label => noteLabelKey(label) === selectedLabelKey);
  }), [orderedNotes, filter, selectedLabelKey, search]);

  const handleLabelCreated = (label: string) => {
    const key = noteLabelKey(label);
    catalogRevision.current++;
    revealNewLabel.current = labels.has(key) ? null : key;
    setLabelCatalog(current => current.some(item => noteLabelKey(item) === key) ? current : [...current, label]);
    setFilter(`label:${key}`);
    setShowLabelDialog(false);
  };

  const handleCatalogChange = (catalog: string[], deletedLabel?: string) => {
    catalogRevision.current++;
    setLabelCatalog(catalog);
    if (deletedLabel !== undefined && selectedLabelKey === noteLabelKey(deletedLabel)) {
      setFilter('All');
      filterScrollRef.current?.scrollTo({ x: 0, animated: true });
    }
  };

  const renderFilter = (value: NoteFilter, label: string, count: number) => {
    const selected = filter === value;
    const custom = value.startsWith('label:');
    return (
      <TouchableOpacity
        key={value}
        accessibilityRole="button"
        accessibilityLabel={`${label} (${count})`}
        accessibilityState={{ selected }}
        disabled={isSelectionMode}
        onPress={() => setFilter(value)}
        onLayout={event => {
          if (custom && revealNewLabel.current === value.slice('label:'.length)) {
            revealNewLabel.current = null;
            filterScrollRef.current?.scrollTo({ x: event.nativeEvent.layout.x, animated: true });
          }
        }}
        style={[styles.filter, custom && styles.labelFilter, selected && styles.activeFilter]}
      >
        <Text numberOfLines={1} style={[styles.filterText, selected && styles.activeFilterText]}>{label} ({count})</Text>
      </TouchableOpacity>
    );
  };

  const closeSettings = () => {
    setShowSettings(false);
    loadStoredNotes();
  };

  return (
    <View style={styles.container}>
      <StatusBar style={isDark ? 'light' : 'dark'} />

      <View style={styles.workspace}>
        <View style={styles.header}>
          <View style={styles.toolbar}>
            <TouchableOpacity
              style={styles.profile}
              accessibilityRole="button"
              accessibilityLabel="Change your name"
              onPress={() => { setTempUsername(username); setShowUsernameModal(true); }}
            >
              <View style={styles.avatar}>
                <Text style={styles.initial}>{Array.from(username || 'Friend')[0].toUpperCase()}</Text>
              </View>
              <Text numberOfLines={1} style={styles.profileName}>{username ? 'Hi, ' + username : 'Hi there'}</Text>
            </TouchableOpacity>
            <View style={styles.headerBtns}>
              <TouchableOpacity style={styles.iconBtn} accessibilityRole="button" accessibilityLabel="Archive" onPress={() => router.push('/archive')}>
                <Ionicons name="archive-outline" size={21} color={colors.text} />
              </TouchableOpacity>
              <TouchableOpacity style={styles.iconBtn} accessibilityRole="button" accessibilityLabel="Settings" onPress={() => setShowSettings(true)}>
                <Ionicons name="settings-outline" size={21} color={colors.text} />
              </TouchableOpacity>
            </View>
          </View>

          <Text accessibilityRole="header" style={styles.heading}>My Notes</Text>
          <SearchBar value={query} onChangeText={setQuery} palette={colors} placeholder="Search notes and tasks"
            fontFamily={fontsLoaded ? 'DMSans_400Regular' : undefined} />
          <View style={styles.filterRow}>
            <ScrollView
              ref={filterScrollRef}
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.filters}
            >
              {renderFilter('All', 'All', notes.length)}
              {[...labels].map(([key, label]) => renderFilter(`label:${key}`, label, labelCounts.get(key) ?? 0))}
              {renderFilter('Pinned', 'Pinned', pinnedCount)}
              {renderFilter('Lists', 'Lists', listCount)}
            </ScrollView>
            <TouchableOpacity
              style={[styles.filter, styles.addLabelFilter]}
              disabled={isSelectionMode}
              accessibilityRole="button"
              accessibilityLabel="Manage labels"
              onPress={() => { Keyboard.dismiss(); setShowLabelDialog(true); }}
            >
              <Ionicons name="pricetag-outline" size={16} color={colors.text} />
              <Text style={styles.filterText}>Labels</Text>
            </TouchableOpacity>
          </View>
        </View>

        <NotebookGrid
          notes={filteredNotes}
          fontsLoaded={fontsLoaded}
          selectedIds={selectedIds}
          isSelectionMode={isSelectionMode}
          onCardPress={handleCardPress}
          onCardLongPress={handleLongPress}
          onTaskToggle={handleTaskToggle}
          refreshing={refreshing}
          onRefresh={onRefresh}
          refreshColor={colors.accent}
          contentStyle={styles.notesList}
          emptyState={
            <Animated.View entering={FadeInUp.delay(300).duration(600)} style={styles.emptyState}>
              <View style={styles.emptyIconWrapper}>
                <Ionicons name="journal-outline" size={26} color={colors.accent} />
              </View>
              <Text style={styles.emptyTitle}>
                {search ? 'No matches' : selectedLabelKey !== null ? 'No items with this label' : filter === 'All' ? 'No notes yet' : filter === 'Pinned' ? 'No pinned notes yet' : 'No lists yet'}
              </Text>
              <Text style={styles.emptySubtitle}>
                {search ? 'Try another search or filter.' : selectedLabelKey !== null ? 'Add this label when creating or editing a note or list.' : filter === 'Pinned' ? 'Touch and hold a note to pin it.' : 'Tap New to create a note or list.'}
              </Text>
            </Animated.View>
          }
        />
      </View>

      {showLabelDialog && <LabelDialog onCreate={handleLabelCreated} onCatalogChange={handleCatalogChange} onClose={() => setShowLabelDialog(false)} />}

      {!isSelectionMode && (
        <Animated.View entering={ZoomIn.delay(400)} style={styles.fabWrapper}>
          <Animated.View style={fabAnimStyle}>
            <TouchableOpacity
              style={styles.fab}
              accessibilityRole="button"
              accessibilityLabel="Create a note or list"
              onPress={() => router.push('/select-type')}
              onPressIn={() => { fabScale.set(withSpring(0.88)); }}
              onPressOut={() => { fabScale.set(withSpring(1)); }}
              activeOpacity={1}
            >
              <Ionicons name="add" size={24} color="#272018" />
              <Text style={styles.fabText}>New</Text>
            </TouchableOpacity>
          </Animated.View>
        </Animated.View>
      )}

      {/* Selection action bar */}
      {isSelectionMode && (
        <Animated.View entering={FadeInDown.duration(300)} exiting={FadeOutDown.duration(200)} style={styles.actionBar}>
          {/* Top row: close + count */}
          <View style={styles.actionBarTopRow}>
            <TouchableOpacity style={styles.actionBarCancel} accessibilityRole="button" accessibilityLabel="Close selection" onPress={clearSelection}>
              <Ionicons name="close" size={20} color={colors.icon} />
            </TouchableOpacity>
            <View style={styles.actionBarCountWrap}>
              <View style={styles.actionBarCountBadge}>
                <Text style={styles.actionBarCountNum}>{selectedIds.length}</Text>
              </View>
              <Text style={styles.actionBarCountLabel}>selected</Text>
            </View>
          </View>

          {/* Bottom row: action buttons */}
          <View style={styles.actionBarBtns}>
            <TouchableOpacity
              style={[
                styles.actionBarBtn,
                { backgroundColor: `${colors.accent}18`, borderColor: `${colors.accent}35` },
                selectedIds.length === 0 && { opacity: 0.4 }
              ]}
              onPress={handlePinSelected}
              disabled={selectedIds.length === 0}
            >
              <Ionicons name="pin" size={15} color={colors.accent} />
              <Text style={[styles.actionBarBtnText, { color: colors.accent }]}>
                {allSelectedPinned ? 'Unpin' : 'Pin'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.actionBarBtn,
                { flex: 1, justifyContent: 'center', backgroundColor: `${colors.warning}18`, borderColor: `${colors.warning}35` },
                selectedIds.length === 0 && { opacity: 0.4 }
              ]}
              onPress={handleArchiveSelected}
              disabled={selectedIds.length === 0}
            >
              <Ionicons name="archive" size={16} color={colors.warning} />
              <Text style={[styles.actionBarBtnText, { color: colors.warning }]}>Archive</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.actionBarBtn,
                { flex: 1, justifyContent: 'center', backgroundColor: `${colors.danger}18`, borderColor: `${colors.danger}35` },
                selectedIds.length === 0 && { opacity: 0.4 }
              ]}
              onPress={handleDeleteSelected}
              disabled={selectedIds.length === 0}
            >
              <Ionicons name="trash" size={16} color={colors.danger} />
              <Text style={[styles.actionBarBtnText, { color: colors.danger }]}>Delete</Text>
            </TouchableOpacity>
          </View>
        </Animated.View>
      )}

      {/* Username Modal */}
      <Modal visible={showUsernameModal} transparent animationType="fade"
        onRequestClose={() => { if (username) setShowUsernameModal(false); }}>
        <KeyboardAvoidingView style={styles.overlay} behavior="padding">
          <Animated.View entering={ZoomIn.duration(400)} style={styles.modal}>
            <View style={styles.modalIconRow}>
              <View style={styles.modalIconBg}>
                <Ionicons name="person" size={28} color={colors.accent} />
              </View>
            </View>
            <Text style={styles.modalTitle}>{username ? 'Change Name' : 'Welcome'}</Text>
            <Text style={styles.modalSub}>{username ? 'Enter your new name' : "What should we call you?"}</Text>
            <TextInput
              style={styles.modalInput}
              value={tempUsername}
              onChangeText={setTempUsername}
              placeholder="Your name..."
              placeholderTextColor={colors.icon}
              autoFocus
              onSubmitEditing={saveUsername}
            />
            <View style={styles.modalBtns}>
              {username && (
                <TouchableOpacity style={styles.cancelBtn} onPress={() => setShowUsernameModal(false)}>
                  <Text style={styles.cancelBtnText}>Cancel</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                style={[styles.confirmBtn, !tempUsername.trim() && { opacity: 0.4 }]}
                onPress={saveUsername}
                disabled={!tempUsername.trim()}
              >
                <Text style={styles.confirmBtnText}>{username ? 'Save' : 'Let\'s go →'}</Text>
              </TouchableOpacity>
            </View>
          </Animated.View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Settings Modal */}
      {showSettings && (
        <Modal visible={showSettings} animationType="slide" presentationStyle="pageSheet" onRequestClose={closeSettings}>
          <Settings onClose={closeSettings} />
        </Modal>
      )}
    </View>
  );
}

type ThemeColors = typeof Colors.dark;

function makeStyles(colors: ThemeColors, top: number, bottom: number, fontsLoaded: boolean) {
  const { bold, regular } = notebookTypography(fontsLoaded);
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.background,
    },
    workspace: {
      flex: 1,
      width: '100%',
      maxWidth: 760,
      alignSelf: 'center',
    },
    header: {
      paddingTop: top + 12,
      paddingHorizontal: 22,
    },
    toolbar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 16,
      marginBottom: 22,
    },
    profile: {
      flexShrink: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 9,
      minHeight: 44,
    },
    avatar: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.glassLight,
    },
    initial: { color: colors.accent, fontSize: 15, ...bold },
    profileName: { flexShrink: 1, color: colors.text, fontSize: 14, ...bold },
    heading: {
      color: colors.text,
      fontSize: 42,
      letterSpacing: -1.9,
      ...bold,
      marginBottom: 14,
    },
    headerBtns: { flexDirection: 'row', gap: 8 },
    iconBtn: {
      width: 44,
      height: 44,
      borderRadius: 15,
      backgroundColor: colors.surfaceSolid,
      borderWidth: 1,
      borderColor: colors.border,
      justifyContent: 'center',
      alignItems: 'center',
    },
    filterRow: {
      flexDirection: 'row',
      marginTop: 12,
      gap: 7,
      paddingBottom: 12,
    },
    filters: { gap: 7 },
    labelFilter: { maxWidth: 190 },
    addLabelFilter: { flexDirection: 'row', alignItems: 'center', gap: 3 },
    filter: {
      borderRadius: 22,
      borderWidth: 1,
      borderColor: colors.border,
      minHeight: 40,
      paddingHorizontal: 12,
      justifyContent: 'center',
    },
    activeFilter: { backgroundColor: colors.text, borderColor: colors.text },
    filterText: { ...regular, color: colors.icon, fontSize: 13 },
    activeFilterText: { ...bold, color: colors.background },
    notesList: { paddingHorizontal: 16, paddingBottom: bottom + 150 },
    fabWrapper: {
      position: 'absolute',
      bottom: bottom + 16,
      right: 22,
      zIndex: 99,
    },
    fab: {
      flexDirection: 'row',
      gap: 6,
      paddingHorizontal: 17,
      minHeight: 52,
      borderRadius: 18,
      backgroundColor: '#FEF8AB',
      justifyContent: 'center',
      alignItems: 'center',
      elevation: 4,
      shadowColor: '#462B0F',
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.20,
      shadowRadius: 9,
    },
    fabText: { color: '#272018', fontSize: 15, ...bold },
    emptyState: {
      alignItems: 'center',
      paddingTop: 34,
      paddingHorizontal: 40,
    },
    emptyIconWrapper: {
      width: 54,
      height: 54,
      borderRadius: 17,
      backgroundColor: colors.glassLight,
      borderWidth: 1,
      borderColor: colors.border,
      justifyContent: 'center',
      alignItems: 'center',
      marginBottom: 20,
    },
    emptyTitle: {
      fontSize: 22,
      ...bold,
      color: colors.text,
      marginBottom: 8,
      letterSpacing: -0.5,
    },
    emptySubtitle: {
      ...regular,
      fontSize: 15,
      color: colors.icon,
      textAlign: 'center',
      lineHeight: 22,
    },

    // Modal
    overlay: {
      flex: 1,
      backgroundColor: 'rgba(8, 12, 20, 0.85)',
      justifyContent: 'center',
      alignItems: 'center',
      padding: 24,
    },
    modal: {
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
    modalIconRow: {
      marginBottom: 16,
    },
    modalIconBg: {
      width: 68,
      height: 68,
      borderRadius: 34,
      backgroundColor: colors.glassLight,
      borderWidth: 1,
      borderColor: colors.border,
      justifyContent: 'center',
      alignItems: 'center',
    },
    modalTitle: {
      fontSize: 26,
      fontWeight: '800',
      color: colors.text,
      letterSpacing: -0.8,
      marginBottom: 6,
    },
    modalSub: {
      fontSize: 15,
      color: colors.icon,
      marginBottom: 24,
      textAlign: 'center',
    },
    modalInput: {
      width: '100%',
      backgroundColor: colors.background,
      borderRadius: 16,
      padding: 16,
      fontSize: 17,
      color: colors.text,
      marginBottom: 20,
      borderWidth: 1.5,
      borderColor: colors.border,
      fontWeight: '500',
    },
    modalBtns: {
      flexDirection: 'row',
      gap: 12,
      width: '100%',
    },
    cancelBtn: {
      flex: 1,
      backgroundColor: colors.background,
      borderRadius: 16,
      padding: 16,
      alignItems: 'center',
      borderWidth: 1,
      borderColor: colors.border,
    },
    cancelBtnText: {
      color: colors.icon,
      fontSize: 16,
      fontWeight: '600',
    },
    confirmBtn: {
      flex: 1,
      backgroundColor: '#FEF8AB',
      borderRadius: 16,
      padding: 16,
      alignItems: 'center',
      shadowColor: colors.accent,
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.4,
      shadowRadius: 10,
      elevation: 6,
    },
    confirmBtnText: {
      color: '#272018',
      fontSize: 16,
      fontWeight: '700',
    },
    // Action bar
    actionBar: {
      position: 'absolute',
      bottom: 0,
      left: 0,
      right: 0,
      paddingHorizontal: 16,
      paddingTop: 14,
      paddingBottom: bottom + 12,
      backgroundColor: colors.surfaceSolid,
      borderTopWidth: 1,
      borderTopColor: colors.border,
      gap: 12,
    },
    actionBarTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
    },
    actionBarCancel: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: colors.background,
      borderWidth: 1,
      borderColor: colors.border,
      justifyContent: 'center',
      alignItems: 'center',
    },
    actionBarCountWrap: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    actionBarCountBadge: {
      width: 30,
      height: 30,
      borderRadius: 15,
      backgroundColor: `${colors.accent}20`,
      borderWidth: 1,
      borderColor: `${colors.accent}40`,
      justifyContent: 'center',
      alignItems: 'center',
    },
    actionBarCountNum: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.accent,
      fontVariant: ['tabular-nums'],
    },
    actionBarCountLabel: {
      fontSize: 14,
      fontWeight: '600',
      color: colors.icon,
      letterSpacing: -0.2,
    },
    actionBarBtns: {
      flexDirection: 'row',
      gap: 10,
    },
    actionBarBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderRadius: 14,
      borderWidth: 1,
    },
    actionBarBtnText: {
      fontSize: 14,
      fontWeight: '700',
    },
  });
}
