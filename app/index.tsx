import { CustomAlert as Alert } from '../components/CustomAlert';
import React, { useMemo } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, RefreshControl, Modal, TextInput, BackHandler, KeyboardAvoidingView, Platform } from 'react-native';
import { useRouter } from 'expo-router';
import { useState, useEffect, useCallback } from 'react';
import NoteCard from '../components/NoteCard';
import SearchBar from '../components/SearchBar';
import { loadNotes, togglePinNotes, Note, deleteNotes, updateNote, setNotesChangeListener, archiveNotes } from '../utils/storage';
import Settings from '../components/Settings';
import Ionicons from '@expo/vector-icons/Ionicons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Animated, {
  FadeInDown, FadeInUp, FadeOutDown, LinearTransition, ZoomIn,
  useSharedValue, useAnimatedStyle, withSpring,
} from 'react-native-reanimated';
import { useTheme } from '../context/ThemeContext';
import { Colors } from '../constants/Colors';
import { StatusBar } from 'expo-status-bar';

const USERNAME_KEY = 'user_name';

export default function NotesScreen() {
  const router = useRouter();
  const { colors, isDark } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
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
  }, []);

  // Exit selection mode on hardware back
  useEffect(() => {
    if (!isSelectionMode) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      clearSelection();
      return true;
    });
    return () => sub.remove();
  }, [isSelectionMode]);

  const checkUsername = async () => {
    try {
      const saved = await AsyncStorage.getItem(USERNAME_KEY);
      if (saved) setUsername(saved);
      else setShowUsernameModal(true);
    } catch (e) { console.error(e); }
  };

  const saveUsername = async () => {
    if (!tempUsername.trim()) return;
    try {
      await AsyncStorage.setItem(USERNAME_KEY, tempUsername.trim());
      setUsername(tempUsername.trim());
      setShowUsernameModal(false);
    } catch (e) { console.error(e); }
  };

  const loadStoredNotes = async () => {
    try {
      const storedNotes = await loadNotes();
      setNotes(storedNotes);
    } catch (e) {
      Alert.alert('Error', 'Failed to load notes');
    }
  };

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

  const clearSelection = () => {
    setSelectedIds([]);
    setIsSelectionMode(false);
  };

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

  const { orderedNotes, listCount } = useMemo(() => {
    const pinned: Note[] = [];
    const unpinned: Note[] = [];
    let listCount = 0;
    for (const note of notes) {
      (note.pinned ? pinned : unpinned).push(note);
      if (note.tasks) listCount++;
    }
    return { orderedNotes: pinned.concat(unpinned), listCount };
  }, [notes]);
  const noteCount = notes.length - listCount;
  const filteredNotes = useMemo(() => {
    const query = searchQuery.toLowerCase();
    if (!query) return orderedNotes;
    return orderedNotes.filter(note =>
      note.title.toLowerCase().includes(query) || note.content.toLowerCase().includes(query)
    );
  }, [orderedNotes, searchQuery]);

  const handleFabPressIn = () => { fabScale.value = withSpring(0.88); };
  const handleFabPressOut = () => { fabScale.value = withSpring(1); };

  const getGreeting = () => {
    const hour = new Date().getHours();
    if (hour < 12) return 'Good morning';
    if (hour < 17) return 'Good afternoon';
    return 'Good evening';
  };

  return (
    <View style={styles.container}>
      <StatusBar style={isDark ? 'light' : 'dark'} />

      {/* Header */}
      <Animated.View entering={FadeInDown.duration(700)} style={styles.header}>
        <View style={styles.greetingRow}>
          <View>
            <Text style={styles.greetingLabel}>{getGreeting()}</Text>
            <TouchableOpacity onPress={() => { setTempUsername(username); setShowUsernameModal(true); }} activeOpacity={0.7}>
              <Text style={styles.greetingName}>{username || 'Friend'}</Text>
            </TouchableOpacity>
          </View>
          <View style={styles.headerBtns}>
            <TouchableOpacity style={styles.archiveHeaderBtn} onPress={() => router.push('/archive')} activeOpacity={0.85}>
              <Ionicons name="archive-outline" size={20} color={colors.icon} />
            </TouchableOpacity>
            <TouchableOpacity style={styles.settingsBtn} onPress={() => setShowSettings(true)} activeOpacity={0.85}>
              <Ionicons name="settings-outline" size={22} color={colors.icon} />
            </TouchableOpacity>
          </View>
        </View>

        {/* Stats pill */}
        <Animated.View entering={FadeInDown.delay(150).duration(600)} style={styles.statsPill}>
          <Ionicons name="document-text" size={14} color={colors.accent} />
          <Text style={styles.statsText}>{noteCount} note{noteCount !== 1 ? 's' : ''}</Text>
          <View style={styles.statsDivider} />
          <Ionicons name="checkmark-circle" size={14} color={colors.accentSecondary} />
          <Text style={styles.statsText}>
            {listCount} list{listCount !== 1 ? 's' : ''}
          </Text>
        </Animated.View>
      </Animated.View>

      {/* Notes Grid */}
      <Animated.FlatList
        itemLayoutAnimation={LinearTransition}
        data={filteredNotes}
        renderItem={({ item, index }) => (
          <NoteCard
            note={item}
            index={index}
            onPress={handleCardPress}
            onLongPress={handleLongPress}
            isSelectionMode={isSelectionMode}
            isSelected={selectedIds.includes(item.id)}
            onTaskToggle={handleTaskToggle}
          />
        )}
        keyExtractor={item => item.id}
        numColumns={2}
        contentContainerStyle={styles.notesList}
        ListHeaderComponent={
          <Animated.View entering={FadeInDown.delay(200).duration(600)}>
            <SearchBar value={searchQuery} onChangeText={setSearchQuery} />
          </Animated.View>
        }
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.accent}
            colors={[colors.accent]}
          />
        }
        ListEmptyComponent={
          <Animated.View entering={FadeInUp.delay(300).duration(600)} style={styles.emptyState}>
            <View style={styles.emptyIconWrapper}>
              <Ionicons name={searchQuery ? 'search-outline' : 'journal-outline'} size={48} color={colors.accent} />
            </View>
            <Text style={styles.emptyTitle}>
              {searchQuery ? 'Nothing found' : 'No notes yet'}
            </Text>
            <Text style={styles.emptySubtitle}>
              {searchQuery ? 'Try a different search term' : 'Tap + to create your first note or list'}
            </Text>
          </Animated.View>
        }
      />

      {/* FAB — hide in selection mode */}
      {!isSelectionMode && (
        <Animated.View entering={ZoomIn.delay(400)} style={styles.fabWrapper}>
          <Animated.View style={fabAnimStyle}>
            <TouchableOpacity
              style={styles.fab}
              onPress={() => router.push('/select-type')}
              onPressIn={handleFabPressIn}
              onPressOut={handleFabPressOut}
              activeOpacity={1}
            >
              <View style={styles.fabInner}>
                <Ionicons name="add" size={30} color="#fff" />
              </View>
            </TouchableOpacity>
          </Animated.View>
        </Animated.View>
      )}

      {/* Selection action bar */}
      {isSelectionMode && (
        <Animated.View entering={FadeInDown.duration(300)} exiting={FadeOutDown.duration(200)} style={styles.actionBar}>
          {/* Top row: close + count */}
          <View style={styles.actionBarTopRow}>
            <TouchableOpacity style={styles.actionBarCancel} onPress={clearSelection}>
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
        <KeyboardAvoidingView style={styles.overlay} behavior={Platform.OS === 'ios' ? 'padding' : 'padding'}>
          <Animated.View entering={ZoomIn.duration(400)} style={styles.modal}>
            <View style={styles.modalIconRow}>
              <View style={styles.modalIconBg}>
                <Ionicons name="person" size={28} color={colors.accent} />
              </View>
            </View>
            <Text style={styles.modalTitle}>{username ? 'Change Name' : 'Welcome! 🎉'}</Text>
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
        <Modal visible={showSettings} animationType="slide" presentationStyle="pageSheet">
          <Settings onClose={() => {
            setShowSettings(false);
            loadStoredNotes();
          }} />
        </Modal>
      )}
    </View>
  );
}

type ThemeColors = typeof Colors.dark;

function makeStyles(colors: ThemeColors) {
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.background,
    },
    header: {
      paddingHorizontal: 22,
      paddingTop: 64,
      paddingBottom: 8,
    },
    greetingRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'flex-start',
    },
    greetingLabel: {
      fontSize: 15,
      color: colors.icon,
      fontWeight: '500',
      marginBottom: 2,
      letterSpacing: 0.3,
    },
    greetingName: {
      fontSize: 36,
      fontWeight: '800',
      color: colors.text,
      letterSpacing: -1.2,
    },
    headerBtns: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      marginTop: 4,
    },
    archiveHeaderBtn: {
      width: 46,
      height: 46,
      borderRadius: 23,
      backgroundColor: colors.surfaceSolid,
      borderWidth: 1,
      borderColor: colors.border,
      justifyContent: 'center',
      alignItems: 'center',
    },
    settingsBtn: {
      width: 46,
      height: 46,
      borderRadius: 23,
      backgroundColor: colors.surfaceSolid,
      borderWidth: 1,
      borderColor: colors.border,
      justifyContent: 'center',
      alignItems: 'center',
    },
    statsPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginTop: 12,
      backgroundColor: colors.glassLight,
      alignSelf: 'flex-start',
      paddingHorizontal: 14,
      paddingVertical: 7,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: colors.border,
    },
    statsText: {
      fontSize: 13,
      color: colors.icon,
      fontWeight: '500',
    },
    statsDivider: {
      width: 1,
      height: 12,
      backgroundColor: colors.border,
      marginHorizontal: 8,
    },
    notesList: {
      paddingHorizontal: 10,
      paddingBottom: 120,
      paddingTop: 6,
    },
    fabWrapper: {
      position: 'absolute',
      bottom: 36,
      right: 24,
      zIndex: 99,
    },
    fab: {
      width: 64,
      height: 64,
      borderRadius: 32,
      shadowColor: colors.accent,
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: 0.55,
      shadowRadius: 16,
      elevation: 12,
    },
    fabInner: {
      width: 64,
      height: 64,
      borderRadius: 32,
      backgroundColor: colors.accent,
      justifyContent: 'center',
      alignItems: 'center',
      borderWidth: 1.5,
      borderColor: 'rgba(255,255,255,0.2)',
    },
    emptyState: {
      alignItems: 'center',
      paddingTop: 80,
      paddingHorizontal: 40,
    },
    emptyIconWrapper: {
      width: 96,
      height: 96,
      borderRadius: 48,
      backgroundColor: colors.glassLight,
      borderWidth: 1,
      borderColor: colors.border,
      justifyContent: 'center',
      alignItems: 'center',
      marginBottom: 20,
    },
    emptyTitle: {
      fontSize: 22,
      fontWeight: '700',
      color: colors.text,
      marginBottom: 8,
      letterSpacing: -0.5,
    },
    emptySubtitle: {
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
      backgroundColor: colors.accent,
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
      color: '#fff',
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
      paddingBottom: 32,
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
    actionBarBtnEmoji: {
      fontSize: 15,
    },
    actionBarBtnText: {
      fontSize: 14,
      fontWeight: '700',
    },
  });
}