import React, { useMemo } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Pressable } from 'react-native';
import { useRouter } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import Animated, {
    FadeInDown,
    useSharedValue, useAnimatedStyle, withSpring
} from 'react-native-reanimated';
import { Colors } from '../constants/Colors';
import { useNotebookTheme, notebookTypography, NOTEBOOK_COLORS, NOTEBOOK_INK } from '../context/NotebookTheme';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';

type OptionConfig = {
    icon: string;
    label: string;
    description: string;
    route: string;
    bg: string;
};

const OPTIONS: OptionConfig[] = [
    {
        icon: 'document-text',
        label: 'Note',
        description: 'Write a note',
        route: '/new',
        bg: NOTEBOOK_COLORS[2],
    },
    {
        icon: 'checkbox',
        label: 'To-Do List',
        description: 'Add tasks you can check off',
        route: '/new-todo',
        bg: NOTEBOOK_COLORS[1],
    },
];

function OptionItem({ option, delay, onPress, styles }: { option: OptionConfig; delay: number; onPress: () => void; styles: ReturnType<typeof makeStyles> }) {
    const scale = useSharedValue(1);
    const animStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
    return (
        <Animated.View
            entering={FadeInDown.delay(delay).duration(500)}
            style={styles.optionCardWrapper}
        >
            <Animated.View style={animStyle}>
                <Pressable
                    style={[styles.optionCard, { backgroundColor: option.bg }]}
                    accessibilityRole="button"
                    onPressIn={() => { scale.value = withSpring(0.97, { damping: 15 }); }}
                    onPressOut={() => { scale.value = withSpring(1, { damping: 12 }); }}
                    onPress={onPress}
                >
                    {/* Icon */}
                    <View style={styles.optionIconWrap}>
                        <Ionicons name={option.icon as any} size={28} color={NOTEBOOK_INK} />
                    </View>

                    {/* Text */}
                    <View style={styles.optionText}>
                        <Text style={styles.optionLabel}>{option.label}</Text>
                        <Text style={styles.optionDesc}>{option.description}</Text>
                    </View>

                    {/* Arrow */}
                    <View style={styles.arrowWrap}>
                        <Ionicons name="arrow-forward" size={16} color={NOTEBOOK_INK} />
                    </View>
                </Pressable>
            </Animated.View>
        </Animated.View>
    );
}

export default function SelectTypeScreen() {
    const router = useRouter();
    const { colors, isDark, fontsLoaded } = useNotebookTheme();
    const { top } = useSafeAreaInsets();
    const styles = useMemo(() => makeStyles(colors, fontsLoaded, top), [colors, fontsLoaded, top]);

    return (
        <View style={styles.container}>
            <StatusBar style={isDark ? 'light' : 'dark'} />

            {/* Header */}
            <Animated.View entering={FadeInDown.duration(500)} style={styles.header}>
                <TouchableOpacity style={styles.closeBtn} accessibilityRole="button" accessibilityLabel="Close" onPress={() => router.back()} activeOpacity={0.85}>
                    <Ionicons name="close" size={20} color={colors.icon} />
                </TouchableOpacity>
            </Animated.View>

            {/* Title */}
            <Animated.View entering={FadeInDown.delay(100).duration(600)} style={styles.titleSection}>
                <Text accessibilityRole="header" style={styles.titleMain}>Create new</Text>
            </Animated.View>

            {/* Options */}
            <View style={styles.optionsContainer}>
                {OPTIONS.map((opt, i) => (
                    <OptionItem
                        key={opt.label}
                        option={opt}
                        styles={styles}
                        delay={200 + i * 100}
                        onPress={() => router.push(opt.route as any)}
                    />
                ))}
            </View>

        </View>
    );
}

type ThemeColors = typeof Colors.dark;

function makeStyles(colors: ThemeColors, fontsLoaded: boolean, top: number) {
  const { bold, regular } = notebookTypography(fontsLoaded);
  return StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: colors.background,
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'flex-end',
        paddingHorizontal: 22,
        paddingTop: top + 12,
        paddingBottom: 8,
    },
    closeBtn: {
        width: 42,
        height: 42,
        borderRadius: 21,
        backgroundColor: colors.surfaceSolid,
        borderWidth: 1,
        borderColor: colors.border,
        justifyContent: 'center',
        alignItems: 'center',
    },
    titleSection: {
        paddingHorizontal: 24,
        paddingBottom: 36,
        paddingTop: 16,
    },
    titleMain: {
        fontSize: 40,
        ...bold,
        color: colors.text,
        letterSpacing: -1.5,
        lineHeight: 48,
    },
    optionsContainer: {
        paddingHorizontal: 20,
        gap: 14,
    },
    optionCardWrapper: {
        borderRadius: 24,
        overflow: 'hidden',
    },
    optionCard: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: colors.surfaceSolid,
        borderRadius: 24,
        padding: 18,
        gap: 16,
        overflow: 'hidden',
    },
    optionIconWrap: {
        backgroundColor: '#2420230E',
        width: 48,
        height: 48,
        borderRadius: 18,
        justifyContent: 'center',
        alignItems: 'center',
    },
    optionText: {
        flex: 1,
    },
    optionLabel: {
        fontSize: 20,
        ...bold,
        color: NOTEBOOK_INK,
        marginBottom: 4,
        letterSpacing: -0.5,
    },
    optionDesc: {
        ...regular,
        fontSize: 13,
        color: '#50464C',
        lineHeight: 19,
    },
    arrowWrap: {
        width: 36,
        height: 36,
        borderRadius: 18,
        justifyContent: 'center',
        alignItems: 'center',
    },
  });
}
