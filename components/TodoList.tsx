import { generateId } from '../utils/storage';
import React, { useState, useMemo } from 'react';
import { View, Text, TextInput, TouchableOpacity, FlatList, StyleSheet } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { TodoItem } from '../utils/storage';
import { Colors } from '../constants/Colors';
import { notebookTypography, NOTEBOOK_ACTION, NOTEBOOK_INK } from '../context/NotebookTheme';

interface TodoListProps {
  tasks: TodoItem[];
  colors: ThemeColors;
  fontsLoaded: boolean;
  onTasksChange: (tasks: TodoItem[]) => void;
}

export default function TodoList({ tasks, onTasksChange, colors, fontsLoaded }: TodoListProps) {
  const [newTaskText, setNewTaskText] = useState('');
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const styles = useMemo(() => makeStyles(colors, fontsLoaded), [colors, fontsLoaded]);
  const completed = useMemo(() => tasks.filter(task => task.completed).length, [tasks]);

  const addTask = () => {
    if (!newTaskText.trim()) return;
    const newTask: TodoItem = {
      id: generateId(),
      text: newTaskText.trim(),
      completed: false,
    };
    onTasksChange([...tasks, newTask]);
    setNewTaskText('');
  };

  const toggleTask = (taskId: string) => {
    onTasksChange(tasks.map(t => t.id === taskId ? { ...t, completed: !t.completed } : t));
  };

  const deleteTask = (taskId: string) => {
    onTasksChange(tasks.filter(t => t.id !== taskId));
  };

  const startEditing = (taskId: string, taskText: string) => {
    setEditingTaskId(taskId);
    setEditingText(taskText);
  };

  const saveEdit = () => {
    if (!editingTaskId) return;
    setEditingTaskId(null);
    setEditingText('');
    if (!editingText.trim()) return;
    onTasksChange(tasks.map(t =>
      t.id === editingTaskId ? { ...t, text: editingText.trim() } : t
    ));
  };

  const renderItem = ({ item }: { item: TodoItem }) => (
    <View style={styles.taskItem}>
      <TouchableOpacity
        style={[styles.checkbox, item.completed && styles.checkboxChecked]}
        accessibilityRole="checkbox"
        accessibilityLabel={item.text}
        accessibilityState={{ checked: item.completed }}
        hitSlop={8}
        onPress={() => toggleTask(item.id)}
      >
        {item.completed && <Ionicons name="checkmark" size={14} color={NOTEBOOK_INK} />}
      </TouchableOpacity>

      {editingTaskId === item.id ? (
        <TextInput
          style={[styles.taskText, styles.editInput]}
          accessibilityLabel="Edit task"
          value={editingText}
          onChangeText={setEditingText}
          onBlur={saveEdit}
          onSubmitEditing={saveEdit}
          autoFocus
          returnKeyType="done"
        />
      ) : (
        <TouchableOpacity accessibilityRole="button" accessibilityLabel={'Edit ' + item.text} onPress={() => startEditing(item.id, item.text)} style={styles.taskTextWrap}>
          <Text style={[styles.taskText, item.completed && styles.taskCompleted]}>
            {item.text}
          </Text>
        </TouchableOpacity>
      )}

      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={'Delete ' + item.text}
        onPress={() => deleteTask(item.id)}
        style={styles.deleteBtn}
        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
      >
        <Ionicons name="close" size={19} color={colors.icon} />
      </TouchableOpacity>
    </View>
  );

  return (
    <View style={styles.container}>
      <View style={styles.summary}>
        <View style={styles.summaryRow}>
          <Text accessibilityRole="header" style={styles.summaryTitle}>Tasks</Text>
          <Text style={styles.summaryCount}>{completed} of {tasks.length} done</Text>
        </View>
        {tasks.length > 0 && (
          <View style={styles.progress}>
            <View style={[styles.progressFill, { width: `${completed / tasks.length * 100}%` }]} />
          </View>
        )}
      </View>
      <View style={styles.inputRow}>
        <TextInput
          style={styles.input}
          value={newTaskText}
          onChangeText={setNewTaskText}
          placeholder="Add a task"
          accessibilityLabel="New task"
          placeholderTextColor={colors.icon}
          onSubmitEditing={addTask}
          returnKeyType="done"
        />
        <TouchableOpacity
          style={[styles.addBtn, !newTaskText.trim() && { opacity: 0.4 }]}
          accessibilityRole="button"
          accessibilityLabel="Add task"
          onPress={addTask}
          disabled={!newTaskText.trim()}
        >
          <Text style={styles.addText}>Add</Text>
        </TouchableOpacity>
      </View>

      <FlatList
        data={tasks}
        renderItem={renderItem}
        keyExtractor={item => item.id}
        style={styles.list}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        automaticallyAdjustKeyboardInsets={true}
        ListEmptyComponent={
          <View style={styles.emptyWrap}>
            <Text style={styles.emptyText}>Add your first task above.</Text>
          </View>
        }
      />
    </View>
  );
}

type ThemeColors = typeof Colors.dark;

function makeStyles(colors: ThemeColors, fontsLoaded: boolean) {
  const { bold, regular } = notebookTypography(fontsLoaded);
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.background,
    },

    summary: {
      marginHorizontal: 20,
      marginBottom: 12,
      padding: 14,
      borderRadius: 18,
      backgroundColor: NOTEBOOK_ACTION,
      gap: 10,
    },
    summaryRow: { flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 },
    summaryTitle: { ...bold, fontSize: 16, color: NOTEBOOK_INK },
    summaryCount: { ...regular, fontSize: 14, color: NOTEBOOK_INK },
    progress: { height: 5, borderRadius: 4, backgroundColor: '#24202326', overflow: 'hidden' },
    progressFill: { height: '100%', borderRadius: 4, backgroundColor: NOTEBOOK_INK },

    // ─── Input row ───────────────────────────────────────────────
    inputRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      marginHorizontal: 20,
      marginBottom: 12,
      backgroundColor: colors.surfaceSolid,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.border,
      paddingHorizontal: 14,
      paddingVertical: 6,
    },
    input: {
      flex: 1,
      fontSize: 15,
      color: colors.text,
      ...regular,
    },
    addBtn: {
      minHeight: 42,
      paddingHorizontal: 14,
      borderRadius: 13,
      backgroundColor: NOTEBOOK_ACTION,
      justifyContent: 'center',
      alignItems: 'center',
    },

    addText: { ...bold, color: NOTEBOOK_INK, fontSize: 14 },

    // ─── List ────────────────────────────────────────────────────
    list: { flex: 1 },
    listContent: {
      paddingHorizontal: 20,
      paddingBottom: 20,
    },

    // ─── Task item ───────────────────────────────────────────────
    taskItem: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.surfaceSolid,
      marginBottom: 10,
      minHeight: 58,
      paddingVertical: 8,
      paddingHorizontal: 14,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.border,
      gap: 12,
    },
    checkbox: {
      width: 22,
      height: 22,
      borderRadius: 11,
      borderWidth: 1.5,
      borderColor: colors.accent,
      justifyContent: 'center',
      alignItems: 'center',
      flexShrink: 0,
    },
    checkboxChecked: {
      backgroundColor: NOTEBOOK_ACTION,
      borderColor: colors.border,
    },
    taskTextWrap: { flex: 1 },
    taskText: {
      flex: 1,
      fontSize: 15,
      color: colors.text,
      ...regular,
    },
    taskCompleted: {
      textDecorationLine: 'line-through',
      color: colors.icon,
    },
    editInput: {
      backgroundColor: colors.background,
      borderRadius: 8,
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderWidth: 1,
      borderColor: colors.border,
      color: colors.text,
    },
    deleteBtn: { minWidth: 34, minHeight: 36, alignItems: 'center', justifyContent: 'center' },

    // ─── Empty ───────────────────────────────────────────────────
    emptyWrap: {
      alignItems: 'center',
      paddingTop: 40,
      gap: 10,
    },
    emptyText: {
      color: colors.icon,
      fontSize: 14,
      ...regular,
    },
  });
}