import { CustomAlert as Alert } from '../components/CustomAlert';
import React, { useMemo } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, BackHandler } from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import { useState, useEffect, useCallback } from 'react';
import NotebookGrid from '../components/NotebookGrid';
import SearchBar from '../components/SearchBar';
import { loadArchivedNotes, unarchiveNotes, deleteNotes, Note, updateNote } from '../utils/storage';
import Ionicons from '@expo/vector-icons/Ionicons';
import Animated, {
  FadeInDown, FadeInUp, FadeOutDown,
} from 'react-native-reanimated';
import { notebookTypography, useNotebookTheme } from '../context/NotebookTheme';
import { Colors } from '../constants/Colors';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export default function ArchiveScreen() {
  const router = useRouter();
  const { colors, isDark, fontsLoaded } = useNotebookTheme();
  const { top, bottom } = useSafeAreaInsets();
  const styles = useMemo(() => makeStyles(colors, fontsLoaded, top, bottom), [colors, fontsLoaded, top, bottom]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [query, setQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isSelectionMode, setIsSelectionMode] = useState(false);

  // Auto-reload whenever this screen comes into focus
  useFocusEffect(
    useCallback(() => {
      loadArchive();
    }, [])
  );

  // Exit selection mode on hardware back
  useEffect(() => {
    if (!isSelectionMode) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      clearSelection();
      return true;
    });
    return () => sub.remove();
  }, [isSelectionMode]);

  const loadArchive = async () => {
    try {
      const archived = await loadArchivedNotes();
      setNotes(archived);
    } catch (e) {
      Alert.alert('Error', 'Failed to load archived notes');
    }
  };

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try { await loadArchive(); }
    finally { setRefreshing(false); }
  }, []);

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

  const handleTaskToggle = useCallback(async (noteId: string, taskId: string) => {
    const noteToUpdate = notes.find(n => n.id === noteId);
    if (!noteToUpdate?.tasks) return;
    const updatedTasks = noteToUpdate.tasks.map(t =>
      t.id === taskId ? { ...t, completed: !t.completed } : t
    );
    const updatedNote = { ...noteToUpdate, tasks: updatedTasks, lastModified: new Date().toISOString() };
    const success = await updateNote(updatedNote);
    if (success) setNotes(current => current.map(n => n.id === noteId ? updatedNote : n));
  }, [notes]);

  const handleUnarchiveSelected = async () => {
    await unarchiveNotes(selectedIds);
    clearSelection();
    loadArchive();
  };

  const handleDeleteSelected = () => {
    Alert.alert(
      `Delete ${selectedIds.length} item${selectedIds.length > 1 ? 's' : ''} permanently?`,
      'This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete', style: 'destructive',
          onPress: async () => {
            await deleteNotes(selectedIds);
            clearSelection();
            loadArchive();
          },
        },
      ]
    );
  };

  const visibleNotes = useMemo(() => {
    const search = query.toLowerCase();
    if (!search) return notes;
    return notes.filter(note =>
      note.title.toLowerCase().includes(search) || note.content.toLowerCase().includes(search)
    );
  }, [notes, query]);

  return (
    <View style={styles.container}>
      <StatusBar style={isDark ? 'light' : 'dark'} />

      <View style={styles.workspace}>
        <View style={styles.header}>
          <TouchableOpacity style={styles.backBtn} accessibilityRole="button" accessibilityLabel="Back to My Notes"
            onPress={() => router.back()} activeOpacity={0.8}>
            <Ionicons name="chevron-back" size={20} color={colors.text} />
            <Text style={styles.backText}>My Notes</Text>
          </TouchableOpacity>

          <Text accessibilityRole="header" style={styles.heading}>Archive</Text>
          <SearchBar value={query} onChangeText={setQuery} palette={colors} placeholder="Search archive"
            fontFamily={fontsLoaded ? 'DMSans_400Regular' : undefined} />

          <View style={styles.countPill}>
            <Text style={styles.countText}>
              {query ? visibleNotes.length + ' results' : notes.length + ' archived'}
            </Text>
          </View>
        </View>

        <NotebookGrid
          notes={visibleNotes}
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
            <Animated.View entering={FadeInUp.duration(300)} style={styles.emptyState}>
              <View style={styles.emptyIconWrapper}>
                <Ionicons name={query ? 'search-outline' : 'archive-outline'} size={26} color={colors.accent} />
              </View>
              <Text style={styles.emptyTitle}>{query ? 'Nothing found' : 'No archived notes'}</Text>
              <Text style={styles.emptySubtitle}>
                {query ? 'Try a different search term.' : 'Touch and hold a note on My Notes to archive it.'}
              </Text>
            </Animated.View>
          }
        />
      </View>

      {/* Selection action bar */}
      {isSelectionMode && (
        <Animated.View entering={FadeInDown.duration(300)} exiting={FadeOutDown.duration(200)} style={styles.actionBar}>
          <TouchableOpacity style={styles.actionBarCancel} accessibilityRole="button" accessibilityLabel="Close selection" onPress={clearSelection}>
            <Ionicons name="close" size={20} color={colors.icon} />
          </TouchableOpacity>

          <Text style={styles.actionBarCount}>
            {selectedIds.length} selected
          </Text>

          <View style={styles.actionBarBtns}>
            <TouchableOpacity
              style={[styles.actionBarBtn, { backgroundColor: `${colors.accentSecondary}15`, borderColor: `${colors.accentSecondary}40` }]}
              accessibilityRole="button"
              accessibilityLabel="Restore selected items"
              onPress={handleUnarchiveSelected}
              disabled={selectedIds.length === 0}
            >
              <Ionicons name="arrow-undo" size={16} color={colors.text} />
              <Text style={[styles.actionBarBtnText, { color: colors.text }]}>Restore</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.actionBarBtn, { backgroundColor: 'rgba(248,113,113,0.12)', borderColor: 'rgba(248,113,113,0.3)' }]}
              accessibilityRole="button"
              accessibilityLabel="Delete selected items"
              onPress={handleDeleteSelected}
              disabled={selectedIds.length === 0}
            >
              <Ionicons name="trash" size={16} color={colors.danger} />
              <Text style={[styles.actionBarBtnText, { color: colors.danger }]}>Delete</Text>
            </TouchableOpacity>
          </View>
        </Animated.View>
      )}
    </View>
  );
}

type ThemeColors = typeof Colors.dark;

function makeStyles(colors: ThemeColors, fontsLoaded: boolean, top: number, bottom: number) {
  const { bold, regular } = notebookTypography(fontsLoaded);

  return StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    workspace: { flex: 1, width: '100%', maxWidth: 760, alignSelf: 'center' },
    header: { paddingTop: top + 12, paddingHorizontal: 22 },
    backBtn: {
      minHeight: 44,
      alignSelf: 'flex-start',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginBottom: 22,
    },
    backText: { ...bold, color: colors.text, fontSize: 14 },
    heading: { ...bold, color: colors.text, fontSize: 42, letterSpacing: -1.9, marginBottom: 14 },
    countPill: {
      alignSelf: 'flex-start',
      justifyContent: 'center',
      backgroundColor: colors.text,
      borderRadius: 22,
      minHeight: 40,
      marginTop: 12,
      marginBottom: 8,
      paddingHorizontal: 13,
    },
    countText: { ...bold, color: colors.background, fontSize: 13 },
    notesList: { paddingHorizontal: 16, paddingBottom: bottom + 120 },
    emptyState: { alignItems: 'center', paddingTop: 34, paddingHorizontal: 40 },
    emptyIconWrapper: {
      width: 54, height: 54, borderRadius: 17,
      backgroundColor: colors.glassLight,
      borderWidth: 1, borderColor: colors.border,
      justifyContent: 'center', alignItems: 'center', marginBottom: 20,
    },
    emptyTitle: { ...bold, color: colors.text, fontSize: 22, letterSpacing: -0.5, marginBottom: 8 },
    emptySubtitle: { ...regular, color: colors.icon, fontSize: 15, lineHeight: 22, textAlign: 'center' },
    actionBar: {
      position: 'absolute',
      bottom: 0,
      left: 0,
      right: 0,
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingTop: 14,
      paddingBottom: bottom + 12,
      backgroundColor: colors.surfaceSolid,
      borderTopWidth: 1,
      borderTopColor: colors.border,
      gap: 12,
    },
    actionBarCancel: {
      width: 44, height: 44, borderRadius: 17,
      backgroundColor: colors.background,
      borderWidth: 1, borderColor: colors.border,
      justifyContent: 'center', alignItems: 'center',
    },
    actionBarCount: { ...bold, flex: 1, color: colors.text, fontSize: 15 },
    actionBarBtns: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
    actionBarBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      minHeight: 44,
      paddingHorizontal: 12,
      borderRadius: 14,
      borderWidth: 1,
    },
    actionBarBtnText: { ...bold, fontSize: 14 },
  });
}
