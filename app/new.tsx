import { generateId } from '../utils/storage';
import { CustomAlert as Alert } from '../components/CustomAlert';
import React, { useState, useMemo, useRef, useCallback } from 'react';
import { View, TextInput, TouchableOpacity, Text, StyleSheet, KeyboardAvoidingView, Platform } from 'react-native';
import { useRouter } from 'expo-router';
import { saveNote } from '../utils/storage';
import Ionicons from '@expo/vector-icons/Ionicons';
import Animated, { FadeInDown, FadeInUp, useSharedValue, useAnimatedStyle, withSpring } from 'react-native-reanimated';
import { Colors, NOTE_COLORS } from '../constants/Colors';
import { useNotebookTheme, notebookTypography, NOTEBOOK_ACTION, NOTEBOOK_INK, NOTEBOOK_COLORS } from '../context/NotebookTheme';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import NoteLabels from '../components/NoteLabels';

export default function NewNoteScreen() {
    const router = useRouter();
    const { colors, isDark, fontsLoaded } = useNotebookTheme();
    const { top, bottom } = useSafeAreaInsets();
    const styles = useMemo(() => makeStyles(colors, fontsLoaded, top, bottom), [colors, fontsLoaded, top, bottom]);
    const [title, setTitle] = useState('');
    const [labels, setLabels] = useState<string[]>([]);
    const [hasContent, setHasContent] = useState(false);
    const contentRef = useRef('');
    const [selectedColorIndex, setSelectedColorIndex] = useState(0);
    const [isSaving, setIsSaving] = useState(false);

    const saveBtnScale = useSharedValue(1);
    const saveBtnStyle = useAnimatedStyle(() => ({ transform: [{ scale: saveBtnScale.value }] }));

    const canSave = title.trim().length > 0 && hasContent;

    const handleContentChange = useCallback((text: string) => {
        contentRef.current = text;
        const nonEmpty = text.trim().length > 0;
        setHasContent(prev => prev !== nonEmpty ? nonEmpty : prev);
    }, []);

    const handleSave = async () => {
        if (isSaving || !canSave) return;
        saveBtnScale.value = withSpring(0.93);
        setTimeout(() => { saveBtnScale.value = withSpring(1); }, 150);

        setIsSaving(true);
        try {
            const newNote = {
                id: generateId(),
                title: title.trim(),
                content: contentRef.current.trim(),
                labels,
                date: new Date().toLocaleDateString(),
                lastModified: new Date().toISOString(),
                color: NOTE_COLORS[selectedColorIndex],
            };
            const success = await saveNote(newNote);
            if (success) router.replace('/');
            else Alert.alert('Error', 'Failed to save note');
        } catch (e) {
            Alert.alert('Error', 'An unexpected error occurred');
        } finally {
            setIsSaving(false);
        }
    };

    const handleBack = () => {
        if (title.trim() || contentRef.current.trim() || labels.length > 0) {
            Alert.alert('Discard Changes', 'Are you sure?', [
                { text: 'Keep Editing', style: 'cancel' },
                { text: 'Discard', style: 'destructive', onPress: () => router.back() },
            ]);
        } else {
            router.back();
        }
    };

    return (
        <KeyboardAvoidingView
            style={styles.container}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
            <StatusBar style={isDark ? 'light' : 'dark'} />

            {/* Header */}
            <Animated.View entering={FadeInDown.duration(500)} style={styles.header}>
                <TouchableOpacity style={styles.backBtn} onPress={handleBack} activeOpacity={0.8}>
                    <Ionicons name="chevron-back" size={20} color={colors.icon} />
                    <Text style={styles.backText}>Back</Text>
                </TouchableOpacity>

                <Animated.View style={saveBtnStyle}>
                    <TouchableOpacity
                        style={[styles.saveBtn, !canSave && { opacity: 0.55 }]}
                        onPress={handleSave}
                        disabled={!canSave || isSaving}
                        activeOpacity={0.9}
                    >
                        <Ionicons name="checkmark" size={18} color={NOTEBOOK_INK} />
                        <Text style={styles.saveBtnText}>{isSaving ? 'Saving…' : 'Save'}</Text>
                    </TouchableOpacity>
                </Animated.View>
            </Animated.View>

            {/* Title */}
            <TextInput
                style={styles.titleInput}
                accessibilityLabel="Note title"
                value={title}
                onChangeText={setTitle}
                placeholder="Note title..."
                placeholderTextColor={colors.icon}
                maxLength={100}
                returnKeyType="next"
            />

            <NoteLabels labels={labels} onChange={setLabels} />

            {/* Content — flex:1 fills remaining space, handles its own scroll */}
            <TextInput
                style={styles.contentInput}
                defaultValue=""
                onChangeText={handleContentChange}
                placeholder="Start writing..."
                placeholderTextColor={colors.icon}
                multiline
                textAlignVertical="top"
                scrollEnabled
            />

            {/* Color Picker */}
            <Animated.View entering={FadeInUp.delay(200).duration(500)} style={styles.colorBar}>
                <Text style={styles.colorLabel}>Card Color</Text>
                <View style={styles.colorRow}>
                    {NOTEBOOK_COLORS.map((color, i) => (
                        <TouchableOpacity
                            key={i}
                            style={[
                                styles.colorSwatch,
                                { backgroundColor: color },
                                selectedColorIndex === i && styles.swatchSelected,
                            ]}
                            accessibilityRole="button"
                            accessibilityLabel={'Card color ' + (i + 1)}
                            accessibilityState={{ selected: selectedColorIndex === i }}
                            onPress={() => setSelectedColorIndex(i)}
                            activeOpacity={0.8}
                        >
                            {selectedColorIndex === i && (
                                <Ionicons name="checkmark" size={14} color={NOTEBOOK_INK} />
                            )}
                        </TouchableOpacity>
                    ))}
                </View>
            </Animated.View>
        </KeyboardAvoidingView>
    );
}

type ThemeColors = typeof Colors.dark;

function makeStyles(colors: ThemeColors, fontsLoaded: boolean, top: number, bottom: number) {
    const { bold, regular } = notebookTypography(fontsLoaded);
    return StyleSheet.create({
        container: {
            flex: 1,
            backgroundColor: colors.background,
        },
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
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            minHeight: 44, paddingVertical: 6,
            paddingHorizontal: 4,
        },
        backText: {
            color: colors.icon,
            fontSize: 16,
            ...regular,
        },
        saveBtn: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            backgroundColor: NOTEBOOK_ACTION,
            paddingVertical: 10,
            paddingHorizontal: 18,
            borderRadius: 22,
            borderWidth: 1,
            borderColor: colors.border,
        },
        saveBtnText: {
            color: NOTEBOOK_INK,
            fontSize: 15,
            ...bold,
        },
        titleInput: {
            fontSize: 34,
            ...bold,
            color: colors.text,
            paddingHorizontal: 22,
            paddingTop: 24,
            paddingBottom: 8,
            letterSpacing: -1.2,
        },
        contentInput: {
            flex: 1,
            fontSize: 17,
            color: colors.text,
            backgroundColor: colors.surfaceSolid,
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: 20,
            marginHorizontal: 20,
            marginBottom: 14,
            padding: 16,
            lineHeight: 27,
            ...regular,
            textAlignVertical: 'top',
        },
        colorBar: {
            backgroundColor: colors.surfaceSolid,
            borderTopWidth: 1,
            borderTopColor: colors.border,
            paddingHorizontal: 22,
            paddingVertical: 16,
            paddingBottom: bottom + 12,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 16,
        },
        colorLabel: {
            fontSize: 13,
            color: colors.icon,
            ...bold,
            letterSpacing: 0.3,
        },
        colorRow: {
            flexDirection: 'row',
            gap: 10,
            flex: 1,
        },
        colorSwatch: {
            width: 32,
            height: 32,
            borderRadius: 16,
            justifyContent: 'center',
            alignItems: 'center',
        },
        swatchSelected: { borderWidth: 2, borderColor: NOTEBOOK_INK },
    });
}
