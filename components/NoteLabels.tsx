import React, { useEffect, useRef, useState } from 'react';
import {
  Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView,
  StyleSheet, Text, TextInput, View,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { NOTEBOOK_ACTION, NOTEBOOK_INK, notebookTypography, useNotebookTheme } from '../context/NotebookTheme';
import { createNoteLabel, deleteNoteLabel, loadNoteLabels, moveNoteLabel, noteLabelKey } from '../utils/storage';

type LabelDialogProps = {
  onClose: () => void;
} & (
  | { labels: string[]; onChange: (labels: string[]) => void; onCreate?: never; onCatalogChange?: never }
  | { onCreate: (label: string) => void; onCatalogChange: (labels: string[], deletedLabel?: string) => void; labels?: never; onChange?: never }
);

export function LabelDialog({ onClose, labels, onChange, onCreate, onCatalogChange }: LabelDialogProps) {
  const { colors, fontsLoaded } = useNotebookTheme();
  const { bold, regular } = notebookTypography(fontsLoaded);
  const [name, setName] = useState('');
  const [available, setAvailable] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const submitting = useRef(false);

  useEffect(() => {
    let active = true;
    loadNoteLabels().then(result => {
      if (active) setAvailable(result);
    }).catch(() => {
      if (active) setError('Could not load labels.');
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, []);

  const options = new Map([...available, ...(labels ?? [])].map(label => [noteLabelKey(label), label]));
  const entries = [...options];
  const selected = new Set(labels?.map(noteLabelKey));
  const key = noteLabelKey(name);
  const existing = options.get(key);
  const canSubmit = !!key && !selected.has(key) && !loading && !saving;

  const submit = async () => {
    if (!canSubmit || submitting.current) return;
    submitting.current = true;
    setSaving(true);
    setError('');
    try {
      const label = onChange && existing ? existing : await createNoteLabel(existing ?? name);
      if (onCreate) {
        onCreate(label);
      } else {
        setAvailable(current => current.some(item => noteLabelKey(item) === key) ? current : [...current, label]);
        onChange?.([...(labels ?? []), label]);
        setName('');
      }
    } catch {
      setError('Could not create the label. Try again.');
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };

  const close = () => {
    if (submitting.current) return;
    if (deleteTarget !== null) {
      setDeleteTarget(null);
      setError('');
    } else {
      onClose();
    }
  };

  const updateCatalog = async (label: string, direction?: -1 | 1) => {
    if (!onCatalogChange || submitting.current) return;
    submitting.current = true;
    setSaving(true);
    setError('');
    try {
      if (direction === undefined) {
        const catalog = await deleteNoteLabel(label);
        const deletedKey = noteLabelKey(label);
        setAvailable(current => current.filter(item => noteLabelKey(item) !== deletedKey));
        onCatalogChange(catalog, label);
        setDeleteTarget(null);
      } else {
        const catalog = await moveNoteLabel(label, direction);
        setAvailable(catalog);
        onCatalogChange(catalog);
      }
    } catch {
      setError(direction === undefined ? 'Could not delete the label. Try again.' : 'Could not move the label. Try again.');
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };

  if (deleteTarget !== null) {
    return (
      <Modal transparent visible animationType="fade" onRequestClose={close}>
        <View style={styles.backdrop}>
          <View style={[styles.dialog, { backgroundColor: colors.surfaceSolid }]} accessibilityViewIsModal>
            <Text style={[styles.title, bold, { color: colors.text }]} accessibilityRole="header">Delete label?</Text>
            <Text style={[regular, { color: colors.text, fontSize: 15 }]}>
              {`“${deleteTarget}” will be removed from every note and to-do list. The items themselves will be kept.`}
            </Text>
            {!!error && <Text accessibilityRole="alert" style={[regular, { color: colors.text }]}>{error}</Text>}
            <View style={styles.confirmActions}>
              <Pressable onPress={close} disabled={saving} style={styles.done} accessibilityRole="button">
                <Text style={[styles.buttonText, bold, { color: colors.text }]}>Cancel</Text>
              </Pressable>
              <Pressable onPress={() => updateCatalog(deleteTarget)} disabled={saving} style={styles.done} accessibilityRole="button">
                <Text style={[styles.buttonText, bold, { color: colors.danger }]}>{saving ? 'Deleting…' : 'Delete label'}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    );
  }

  return (
    <Modal transparent visible animationType="fade" onRequestClose={close}>
      <KeyboardAvoidingView style={styles.backdrop} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={[styles.dialog, { backgroundColor: colors.surfaceSolid }]} accessibilityViewIsModal>
          <View style={styles.heading}>
            <Text style={[styles.title, bold, { color: colors.text }]} accessibilityRole="header">Labels</Text>
            <Pressable onPress={close} disabled={saving} style={styles.done} accessibilityRole="button">
              <Text style={[styles.buttonText, bold, { color: colors.accent }]}>Done</Text>
            </Pressable>
          </View>
          <View style={styles.inputRow}>
            <TextInput
              style={[styles.input, regular, { color: colors.text, borderColor: colors.border }]}
              accessibilityLabel="Label name"
              placeholder="Label name"
              placeholderTextColor={colors.icon}
              value={name}
              onChangeText={setName}
              onSubmitEditing={submit}
              editable={!saving}
              returnKeyType="done"
              maxLength={40}
            />
            <Pressable onPress={submit} disabled={!canSubmit} accessibilityRole="button" style={[styles.create, !canSubmit && styles.dimmed]}>
              <Text style={[styles.buttonText, bold, { color: NOTEBOOK_INK }]}>{onChange && existing ? 'Add' : 'Create'}</Text>
            </Pressable>
          </View>
          {!!error && <Text accessibilityRole="alert" style={[regular, { color: colors.text }]}>{error}</Text>}
          {entries.length > 0 && (
            <ScrollView style={styles.options} keyboardShouldPersistTaps="handled">
              {entries.map(([optionKey, label], index) => {
                if (!onChange) {
                  const upDisabled = saving || index === 0;
                  const downDisabled = saving || index === entries.length - 1;
                  return (
                    <View key={optionKey} style={styles.manageOption}>
                      <Text style={[styles.optionText, regular, { color: colors.text }]}>{label}</Text>
                      <Pressable onPress={() => updateCatalog(label, -1)} disabled={upDisabled} accessibilityRole="button" accessibilityLabel={`Move ${label} up`} style={[styles.iconButton, upDisabled && styles.dimmed]}>
                        <Ionicons name="chevron-up" size={20} color={colors.icon} />
                      </Pressable>
                      <Pressable onPress={() => updateCatalog(label, 1)} disabled={downDisabled} accessibilityRole="button" accessibilityLabel={`Move ${label} down`} style={[styles.iconButton, downDisabled && styles.dimmed]}>
                        <Ionicons name="chevron-down" size={20} color={colors.icon} />
                      </Pressable>
                      <Pressable onPress={() => { Keyboard.dismiss(); setError(''); setDeleteTarget(label); }} disabled={saving} accessibilityRole="button" accessibilityLabel={`Delete ${label}`} style={styles.iconButton}>
                        <Ionicons name="trash-outline" size={19} color={colors.danger} />
                      </Pressable>
                    </View>
                  );
                }
                const checked = selected.has(optionKey);
                return (
                  <Pressable
                    key={optionKey}
                    onPress={() => onChange(checked ? (labels ?? []).filter(item => noteLabelKey(item) !== optionKey) : [...(labels ?? []), label])}
                    style={styles.option}
                    disabled={saving}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked }}
                  >
                    <Ionicons name={checked ? 'checkbox' : 'square-outline'} size={21} color={checked ? colors.accent : colors.icon} />
                    <Text style={[styles.optionText, regular, { color: colors.text }]}>{label}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export default function NoteLabels({ labels, onChange }: { labels: string[]; onChange?: (labels: string[]) => void }) {
  const { colors, fontsLoaded } = useNotebookTheme();
  const { regular } = notebookTypography(fontsLoaded);
  const [open, setOpen] = useState(false);
  const summary = (
    <>
      <Ionicons name="pricetag-outline" size={16} color={colors.icon} />
      <Text style={[styles.summaryText, regular, { color: colors.text }]} numberOfLines={onChange ? 1 : undefined}>
        {labels.length ? labels.join(', ') : 'Add labels'}
      </Text>
    </>
  );

  if (!onChange) return labels.length ? <View style={[styles.container, styles.summary]}>{summary}</View> : null;

  return (
    <View style={styles.container}>
      <Pressable
        style={styles.summary}
        onPress={() => { Keyboard.dismiss(); setOpen(true); }}
        accessibilityRole="button"
        accessibilityLabel={labels.length ? `Edit labels, ${labels.join(', ')}` : 'Add labels'}
      >
        {summary}
        <Ionicons name="chevron-down" size={15} color={colors.icon} />
      </Pressable>
      {open && <LabelDialog labels={labels} onChange={onChange} onClose={() => setOpen(false)} />}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: 22, marginBottom: 6 },
  summary: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', maxWidth: '100%', gap: 8, minHeight: 44 },
  summaryText: { flexShrink: 1, fontSize: 14 },
  backdrop: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20, backgroundColor: '#0008' },
  dialog: { width: '100%', maxWidth: 420, maxHeight: '90%', borderRadius: 24, padding: 20, gap: 12 },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: 22 },
  done: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 6 },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: { flex: 1, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8, minHeight: 44, fontSize: 15 },
  create: { backgroundColor: NOTEBOOK_ACTION, borderRadius: 12, minHeight: 44, justifyContent: 'center', paddingHorizontal: 14 },
  buttonText: { fontSize: 15 },
  dimmed: { opacity: 0.55 },
  options: { maxHeight: 260, flexShrink: 1 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, paddingVertical: 6 },
  optionText: { flex: 1, fontSize: 15 },
  manageOption: { flexDirection: 'row', alignItems: 'center', minHeight: 44 },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  confirmActions: { flexDirection: 'row', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 12 },
});
