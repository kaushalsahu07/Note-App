import React, { useMemo } from 'react';
import { RefreshControl, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';
import type { Note } from '../utils/storage';
import NoteCard from './NoteCard';

interface NotebookGridProps {
  notes: Note[];
  fontsLoaded: boolean;
  selectedIds: string[];
  isSelectionMode: boolean;
  onCardPress: (note: Note) => void;
  onCardLongPress: (id: string) => void;
  onTaskToggle: (noteId: string, taskId: string) => void;
  onRefresh: () => void;
  refreshing: boolean;
  refreshColor: string;
  contentStyle: StyleProp<ViewStyle>;
  emptyState: React.ReactElement;
}

export default function NotebookGrid({
  notes, fontsLoaded, selectedIds, isSelectionMode, onCardPress,
  onCardLongPress, onTaskToggle, onRefresh, refreshing, refreshColor, contentStyle, emptyState,
}: NotebookGridProps) {
  const rows = useMemo(() => {
    const groups: { cards: Note[]; offset: number }[] = [];
    for (let offset = 0; offset < notes.length;) {
      const columns = offset % 3 === 2 ? 1 : 2;
      groups.push({ cards: notes.slice(offset, offset + columns), offset });
      offset += columns;
    }
    return groups;
  }, [notes]);

  return (
    <Animated.FlatList
      data={rows}
      renderItem={({ item }) => (
        <View style={styles.row}>
          {item.cards.map((note, cardIndex) => (
            <NoteCard
              key={note.id}
              note={note}
              index={item.offset + cardIndex}
              variant="notebook"
              fontsLoaded={fontsLoaded}
              wide={item.cards.length === 1}
              onPress={onCardPress}
              onLongPress={onCardLongPress}
              isSelectionMode={isSelectionMode}
              isSelected={selectedIds.includes(note.id)}
              onTaskToggle={onTaskToggle}
            />
          ))}
        </View>
      )}
      keyExtractor={item => item.cards[0].id}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerStyle={contentStyle}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={onRefresh}
          tintColor={refreshColor}
          colors={[refreshColor]}
        />
      }
      ListEmptyComponent={emptyState}
    />
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row' },
});
