import { CustomAlert as Alert } from '../../../components/CustomAlert';
import React, { useState, useEffect, useMemo } from 'react';
import { TextInput, TouchableOpacity, Text, StyleSheet, KeyboardAvoidingView, Platform } from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { loadAllNotes, updateNote, Note, TodoItem } from '../../../utils/storage';
import Ionicons from '@expo/vector-icons/Ionicons';
import TodoList from '../../../components/TodoList';
import NoteLabels from '../../../components/NoteLabels';
import Animated, { FadeInDown, useSharedValue, useAnimatedStyle, withSpring } from 'react-native-reanimated';
import { Colors } from '../../../constants/Colors';
import { useNotebookTheme, notebookTypography, NOTEBOOK_ACTION, NOTEBOOK_INK } from '../../../context/NotebookTheme';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export default function EditTodoScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors, isDark, fontsLoaded } = useNotebookTheme();
  const { top, bottom } = useSafeAreaInsets();
  const styles = useMemo(() => makeStyles(colors, fontsLoaded, top, bottom), [colors, fontsLoaded, top, bottom]);
  const [title, setTitle] = useState('');
  const [tasks, setTasks] = useState<TodoItem[]>([]);
  const [labels, setLabels] = useState<string[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [originalNote, setOriginalNote] = useState<Note | null>(null);

  const btnScale = useSharedValue(1);
  const btnStyle = useAnimatedStyle(() => ({ transform: [{ scale: btnScale.value }] }));


  useEffect(() => {
    async function loadTodoData() {
      try {
        const notes = await loadAllNotes();
        const todo = notes.find(n => n.id === id);
        if (todo && todo.tasks) {
          setTitle(todo.title);
          setTasks(todo.tasks);
          setLabels(todo.labels ?? []);
          setOriginalNote(todo);
        } else {
          Alert.alert('Error', 'Todo not found');
          router.back();
        }
      } catch {
        Alert.alert('Error', 'Failed to load todo');
        router.back();
      }
    }
    if (id) void loadTodoData();
  }, [id, router]);

  const canSave = title.trim().length > 0;

  const handleSave = async () => {
    if (isSaving || !canSave) return;
    btnScale.set(withSpring(0.93));
    setTimeout(() => { btnScale.set(withSpring(1)); }, 150);
    setIsSaving(true);
    try {
      const updatedTodo: Note = {
        ...originalNote!,
        title: title.trim(),
        tasks,
        labels,
        lastModified: new Date().toISOString(),
      };
      const success = await updateNote(updatedTodo);
      if (success) router.back();
      else Alert.alert('Error', 'Failed to update todo');
    } catch {
      Alert.alert('Error', 'An unexpected error occurred');
    } finally {
      setIsSaving(false);
    }
  };

  const handleCancel = () => {
    const hasChanges =
      title !== originalNote?.title ||
      JSON.stringify(tasks) !== JSON.stringify(originalNote?.tasks) ||
      JSON.stringify(labels) !== JSON.stringify(originalNote?.labels ?? []);
    if (hasChanges) {
      Alert.alert('Discard Changes', 'Are you sure?', [
        { text: 'Keep Editing', style: 'cancel' },
        { text: 'Discard', style: 'destructive', onPress: () => router.back() },
      ]);
    } else {
      router.back();
    }
  };

  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={0}>
      <StatusBar style={isDark ? 'light' : 'dark'} />

      <Animated.View entering={FadeInDown.duration(500)} style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={handleCancel} activeOpacity={0.8}>
          <Ionicons name="chevron-back" size={20} color={colors.icon} />
          <Text style={styles.backText}>Cancel</Text>
        </TouchableOpacity>

        <Animated.View style={btnStyle}>
          <TouchableOpacity
            style={[styles.saveBtn, !canSave && { opacity: 0.55 }]}
            onPress={handleSave}
            disabled={!canSave || isSaving}
            activeOpacity={0.9}
          >
            <Ionicons name="checkmark" size={18} color={NOTEBOOK_INK} />
            <Text style={styles.saveBtnText}>{isSaving ? 'Saving…' : 'Save List'}</Text>
          </TouchableOpacity>
        </Animated.View>
      </Animated.View>

      <Animated.View entering={FadeInDown.delay(100).duration(500)}>
        <TextInput
          style={styles.titleInput}
          accessibilityLabel="List title"
          value={title}
          onChangeText={setTitle}
          placeholder="List title..."
          placeholderTextColor={colors.icon}
          maxLength={100}
        />
      </Animated.View>

      <NoteLabels labels={labels} onChange={setLabels} />

      <Animated.View entering={FadeInDown.delay(180).duration(500)} style={{ flex: 1 }}>
        <TodoList tasks={tasks} onTasksChange={setTasks} colors={colors} fontsLoaded={fontsLoaded} />
      </Animated.View>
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
      paddingBottom: 16,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    backBtn: {
      flexDirection: 'row', alignItems: 'center', gap: 4,
      minHeight: 44, paddingVertical: 6, paddingHorizontal: 4,
    },
    backText: { color: colors.icon, fontSize: 16, ...regular },
    saveBtn: {
      flexDirection: 'row', alignItems: 'center', gap: 6,
      backgroundColor: NOTEBOOK_ACTION,
      paddingVertical: 10, paddingHorizontal: 18,
      borderRadius: 22, borderWidth: 1, borderColor: colors.border,
    },
    saveBtnText: { color: NOTEBOOK_INK, fontSize: 15, ...bold },
    titleInput: {
      fontSize: 34, ...bold, color: colors.text,
      paddingHorizontal: 22, paddingTop: 22, paddingBottom: 8,
      letterSpacing: -1.2,
    },
  });
}
