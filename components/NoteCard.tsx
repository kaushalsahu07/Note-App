import React, { useMemo } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Pressable } from 'react-native';
import { Note } from '../utils/storage';
import Ionicons from '@expo/vector-icons/Ionicons';
import Animated, {
  FadeInDown,
  useAnimatedStyle, useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { Colors, NOTE_COLORS, NOTE_BORDER_COLORS, NOTE_ACCENT_COLORS, NOTEBOOK_COLORS, getNoteColorIndex } from '../constants/Colors';
import { useTheme } from '../context/ThemeContext';

import { NOTEBOOK_INK, notebookTypography } from '../context/NotebookTheme';

interface NoteCardProps {
  note: Note;
  onPress: (note: Note) => void;
  onLongPress?: (id: string) => void;
  isSelected?: boolean;
  isSelectionMode?: boolean;
  onTaskToggle?: (noteId: string, taskId: string) => void;
  index?: number;
  variant?: 'notebook';
  fontsLoaded?: boolean;
  wide?: boolean;
}

function NoteCard({
  note, onPress, onLongPress,
  isSelected = false, isSelectionMode = false,
  onTaskToggle, index = 0, variant, fontsLoaded = false, wide = false,
}: NoteCardProps) {
  const { colors: theme } = useTheme();
  const notebook = variant === 'notebook';
  const colors = useMemo(() => notebook ? {
    ...theme, text: NOTEBOOK_INK, icon: '#50464C', border: '#24202326', success: '#315C40',
  } : theme, [notebook, theme]);
  const customFont = notebook && fontsLoaded;
  const styles = useMemo(() => makeStyles(colors, customFont), [colors, customFont]);
  // ─── Animation values ──────────────────────────────────────
  const scale = useSharedValue(1);

  const cardAnimStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  const handlePressIn = () => {
    scale.value = withTiming(0.94, { duration: 150 });
  };
  const handlePressOut = () => {
    scale.value = withTiming(1, { duration: 200 });
  };

  // ─── Colors ────────────────────────────────────────────────
  const colorIndex = getNoteColorIndex(note.color, note.id);

  const cardBg = NOTE_COLORS[colorIndex];
  const cardBorder = NOTE_BORDER_COLORS[colorIndex];
  const accent = notebook ? NOTEBOOK_INK : NOTE_ACCENT_COLORS[colorIndex];
  const paper = NOTEBOOK_COLORS[colorIndex];

  // ─── Task stats ────────────────────────────────────────────
  const totalCount = note.tasks?.length ?? 0;
  const completedCount = note.tasks?.filter(task => task.completed).length ?? 0;
  const progressPct = totalCount > 0 ? completedCount / totalCount : 0;
  const allDone = totalCount > 0 && completedCount === totalCount;

  // ─── Word / char count for notes ───────────────────────────
  const wordCount = useMemo(() => note.content
    ? note.content.trim().split(/\s+/).filter(Boolean).length
    : 0, [note.content]);

  return (
    <Animated.View
      entering={FadeInDown.delay(Math.min(index, 5) * 70).duration(480)}
      style={styles.wrapper}
    >
      <Animated.View style={[cardAnimStyle, { borderRadius: 20, flex: 1 }]}>
        <Pressable
          style={[
            styles.card,
            { borderColor: isSelected ? accent : note.pinned ? accent : cardBorder },
            note.pinned && styles.pinnedCard,
            notebook && styles.notebookCard,
            notebook && { backgroundColor: paper, borderColor: isSelected ? NOTEBOOK_INK : 'transparent' },
            notebook && wide && styles.wideCard,
          ]}
          accessibilityState={{ selected: isSelectionMode ? isSelected : undefined }}
          onPress={() => onPress(note)}
          onPressIn={handlePressIn}
          onPressOut={handlePressOut}
          onLongPress={() => onLongPress?.(note.id)}
          delayLongPress={350}
        >
          {/* Solid base + subtle color tint overlay */}
          {!notebook && <View style={[styles.colorOverlay, { backgroundColor: cardBg }]} />}

          {/* ── Header row: icon badge + pin + delete ─────────── */}
          {(!notebook || note.pinned) && <View style={styles.headerRow}>
            <View style={styles.headerLeft}>
              {!notebook && <View style={[styles.typePill, { backgroundColor: `${accent}20`, borderColor: `${accent}40` }]}>
                <Ionicons
                  name={note.tasks ? 'checkbox' : 'document-text'}
                  size={11}
                  color={accent}
                />
                <Text style={[styles.typePillText, { color: accent }]}>
                  {note.tasks ? 'List' : 'Note'}
                </Text>
              </View>}
              {note.pinned && (
                <View style={[styles.pinnedBadgeWrap, { backgroundColor: `${accent}20`, borderColor: `${accent}40` }]}>
                  <Ionicons name="pin" size={10} color={accent} />
                </View>
              )}
              {note.isPasswordProtected && (
                <View style={[styles.lockBadge, { backgroundColor: `${accent}20`, borderColor: `${accent}40` }]}>
                  <Ionicons name="lock-closed" size={10} color={accent} />
                </View>
              )}
            </View>
          </View>}

          {/* ── Title ─────────────────────────────────────────── */}
          <Text style={[styles.title, notebook && styles.notebookTitle]} numberOfLines={2}>{note.title}</Text>

          {!note.isPasswordProtected && !!note.labels?.length && (
            <View style={styles.labelRow}>
              <Ionicons name="pricetag-outline" size={12} color={colors.icon} />
              <Text style={styles.labelText} numberOfLines={1}>{note.labels.join(', ')}</Text>
            </View>
          )}

          {/* ── Body: note content OR task list ───────────────── */}
          {note.isPasswordProtected ? (
            <View style={styles.lockedPreview}>
              <Ionicons name="lock-closed" size={20} color={accent} />
              <Text style={[styles.lockedPreviewText, { color: accent }]}>Protected Note</Text>
            </View>
          ) : note.tasks ? (
            <View style={styles.tasksWrap}>
              {notebook && (
                <Text style={styles.notebookProgress}>
                  {totalCount ? completedCount + ' of ' + totalCount + ' done' : 'No tasks'}
                </Text>
              )}
              {note.tasks.slice(0, 4).map((task) => (
                <TouchableOpacity
                  key={task.id}
                  style={[styles.taskRow, notebook && styles.notebookTask]}
                  onPress={(e) => { e?.stopPropagation?.(); onTaskToggle?.(note.id, task.id); }}
                  activeOpacity={0.7}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: task.completed }}
                  accessibilityLabel={task.text}
                >
                  {/* Custom checkbox */}
                  <View style={[
                    styles.taskCheck,
                    notebook && styles.notebookCheck,
                    { borderColor: task.completed ? accent : `${accent}60` },
                    task.completed && { backgroundColor: accent },
                  ]}>
                    {task.completed && <Ionicons name="checkmark" size={9} color="#fff" />}
                  </View>
                  <Text
                    style={[styles.taskText, task.completed && { color: colors.icon, textDecorationLine: 'line-through' }]}
                    numberOfLines={1}
                  >
                    {task.text}
                  </Text>
                </TouchableOpacity>
              ))}

              {totalCount > 4 && (
                <Text style={[styles.moreText, { color: accent }]}>
                  +{totalCount - 4} more
                </Text>
              )}

              {/* Progress bar */}
              {totalCount > 0 && (
                <View style={styles.progressWrap}>
                  <View style={styles.progressBg}>
                    <Animated.View
                      style={[
                        styles.progressFill,
                        {
                          width: `${progressPct * 100}%` as any,
                          backgroundColor: allDone ? colors.success : accent,
                        },
                      ]}
                    />
                  </View>
                  {!notebook && (
                    <Text style={[styles.progressLabel, { color: allDone ? colors.success : accent }]}>
                      {completedCount}/{totalCount}
                    </Text>
                  )}
                </View>
              )}
            </View>
          ) : (
            <Text style={styles.body} numberOfLines={notebook && wide ? 3 : 5}>{note.content}</Text>
          )}

          {/* ── Footer ────────────────────────────────────────── */}
          <View style={styles.footer}>
            <View style={styles.footerLeft}>
              <Ionicons name="calendar-outline" size={10} color={colors.icon} />
              <Text style={styles.dateText}>{note.date}</Text>
            </View>

            {/* Word count badge for text notes */}
            {!note.tasks && !note.isPasswordProtected && wordCount > 0 && (
              <View style={[styles.wordBadge, { backgroundColor: `${accent}18` }]}>
                <Text style={[styles.wordBadgeText, { color: accent }]}>
                  {wordCount} words
                </Text>
              </View>
            )}

            {/* Done badge for completed lists */}
            {allDone && (
              <View style={[styles.doneBadge]}>
                <Ionicons name="checkmark-circle" size={11} color={colors.success} />
                <Text style={styles.doneBadgeText}>Done</Text>
              </View>
            )}
          </View>

          {isSelectionMode && (
            <View
              pointerEvents="none"
              style={[styles.checkbox, notebook && styles.notebookCheckbox, isSelected && { backgroundColor: accent, borderColor: accent }]}
            >
              {isSelected && <Ionicons name="checkmark" size={12} color="#fff" />}
            </View>
          )}
        </Pressable>
      </Animated.View>
    </Animated.View>
  );
}

export default React.memo(NoteCard);

type ThemeColors = typeof Colors.dark;

function makeStyles(colors: ThemeColors, customFont: boolean) {
  const { bold, regular } = notebookTypography(customFont);
  return StyleSheet.create({
    wrapper: {
      flex: 1,
      margin: 6,
    },

    // Separate layer for scale/shadow animation — no layout animation here
    scaleLayer: {
      flex: 1,
      borderRadius: 20,
      overflow: 'hidden',
    },

    card: {
      flex: 1,
      borderRadius: 20,
      minHeight: 180,
      borderWidth: 1.5,
      overflow: 'hidden',
      padding: 14,
      paddingTop: 18,
      backgroundColor: colors.cardBase,
    },

    notebookCard: {
      borderRadius: 22,
      padding: 14,
      paddingTop: 15,
      borderWidth: 1,
    },

    wideCard: { minHeight: 118 },

    notebookTitle: {
      fontSize: 17,
      ...bold,
      fontWeight: customFont ? 'normal' : '700',
      lineHeight: 23,
      marginEnd: 28,
    },

    colorOverlay: {
      ...StyleSheet.absoluteFill,
      borderRadius: 20,
    },

    // ─── Header ─────────────────────────────────────────────────
    headerRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 10,
    },

    headerLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },

    pinnedBadge: {
      fontSize: 12,
    },

    lockBadge: {
      width: 20,
      height: 20,
      borderRadius: 10,
      borderWidth: 1,
      justifyContent: 'center',
      alignItems: 'center',
    },

    typePill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 20,
      borderWidth: 1,
    },
    typePillText: {
      fontSize: 10,
      fontWeight: '600',
    },
    pinnedBadgeWrap: {
      width: 18,
      height: 18,
      borderRadius: 9,
      borderWidth: 1,
      justifyContent: 'center',
      alignItems: 'center',
    },

    deleteBtn: {
      width: 26,
      height: 26,
      borderRadius: 13,
      backgroundColor: 'rgba(248, 113, 113, 0.1)',
      borderWidth: 1,
      justifyContent: 'center',
      alignItems: 'center',
    },

    headerBtns: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
    },

    pinnedCard: {
      borderWidth: 2,
    },

    pinBtn: {
      width: 26,
      height: 26,
      borderRadius: 13,
      backgroundColor: colors.border + '30',
      borderWidth: 1,
      borderColor: colors.border,
      justifyContent: 'center',
      alignItems: 'center',
    },

    pinEmoji: {
      fontSize: 13,
      lineHeight: 16,
    },

    checkbox: {
      position: 'absolute',
      top: 18,
      end: 14,
      width: 22,
      height: 22,
      borderRadius: 11,
      borderWidth: 2,
      borderColor: colors.border,
      justifyContent: 'center',
      alignItems: 'center',
    },

    notebookCheckbox: { top: 15 },

    // ─── Title ──────────────────────────────────────────────────
    title: {
      fontSize: 15,
      fontWeight: '800',
      color: colors.text,
      marginBottom: 9,
      letterSpacing: -0.4,
      lineHeight: 21,
    },

    labelRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginBottom: 8 },
    labelText: { ...regular, flexShrink: 1, fontSize: 11, color: colors.icon },

    // ─── Note body ──────────────────────────────────────────────
    body: {
      ...regular,
      fontSize: 12.5,
      color: colors.icon,
      lineHeight: 19,
      flex: 1,
    },

    // ─── Locked preview ─────────────────────────────────────────
    lockedPreview: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      gap: 8,
      paddingVertical: 16,
    },
    lockedPreviewText: {
      fontSize: 12,
      fontWeight: '700',
      letterSpacing: 0.3,
    },

    // ─── Task list ──────────────────────────────────────────────
    tasksWrap: {
      flex: 1,
      gap: 6,
    },

    taskRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },

    notebookProgress: { ...regular, fontSize: 12, color: colors.icon, marginBottom: 3 },
    notebookCheck: { borderRadius: 8 },

    notebookTask: {
      backgroundColor: '#2420230E',
      borderRadius: 16,
      paddingVertical: 5,
      minHeight: 34,
      paddingHorizontal: 8,
    },

    taskCheck: {
      width: 15,
      height: 15,
      borderRadius: 4,
      borderWidth: 1.5,
      justifyContent: 'center',
      alignItems: 'center',
      flexShrink: 0,
    },

    taskText: {
      ...regular,
      fontSize: 12,
      color: colors.text,
      flex: 1,
      fontWeight: customFont ? 'normal' : '500',
      lineHeight: 17,
    },

    moreText: {
      fontSize: 11,
      fontWeight: '700',
      marginTop: 1,
      letterSpacing: 0.2,
    },

    // ─── Progress ───────────────────────────────────────────────
    progressWrap: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginTop: 8,
    },

    progressBg: {
      flex: 1,
      height: 4,
      backgroundColor: colors.border,
      borderRadius: 3,
      overflow: 'hidden',
    },

    progressFill: {
      height: 4,
      borderRadius: 3,
    },

    progressLabel: {
      fontSize: 10,
      fontWeight: '700',
      minWidth: 24,
      textAlign: 'right',
    },

    // ─── Footer ─────────────────────────────────────────────────
    footer: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginTop: 12,
      paddingTop: 10,
      borderTopWidth: 1,
      borderTopColor: colors.border,
    },

    footerLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },

    dateText: {
      ...regular,
      fontSize: 10,
      color: colors.icon,
      fontWeight: customFont ? 'normal' : '500',
      opacity: 0.75,
    },

    wordBadge: {
      paddingHorizontal: 7,
      paddingVertical: 3,
      borderRadius: 8,
    },

    wordBadgeText: {
      fontSize: 10,
      fontWeight: '600',
    },

    doneBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },

    doneBadgeText: {
      fontSize: 10,
      fontWeight: '600',
      color: colors.success,
    },
  });
}
