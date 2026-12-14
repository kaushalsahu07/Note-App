import React, { act } from 'react';
import { createRoot } from 'test-renderer';
import TodoList from './components/TodoList';
import { restoreFromBackup } from './utils/backupRestore';
import { verifyPassword } from './utils/passwordUtils';
import { getDocumentAsync } from 'expo-document-picker';
import { CustomAlert } from './components/CustomAlert';

jest.mock('react-native', () => Object.create(jest.requireActual('react-native'), {
  View: { value: 'View' },
  Text: { value: 'Text' },
  StyleSheet: { value: { create: styles => styles } },
  FlatList: { value: ({ data, renderItem }) => data.length ? renderItem({ item: data[0] }) : null },
  TouchableOpacity: { value: 'TouchableOpacity' },
  TextInput: { value: 'TextInput' },
}));
jest.mock('./utils/storage', () => ({
  isE2EEEnabled: async () => true,
  getSessionPassphrase: () => null,
}));
jest.mock('./utils/encryption', () => ({}));
jest.mock('./utils/nativeScrypt', () => ({}));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('./components/CustomAlert', () => ({ CustomAlert: { alert: jest.fn() } }));
jest.mock('./context/NotebookTheme', () => ({ notebookTypography: () => ({}) }));
jest.mock('@expo/vector-icons/Ionicons', () => 'Icon');

test('locked restore stops before the document picker', async () => {
  expect(await restoreFromBackup()).toBe(false);
  expect(CustomAlert.alert).toHaveBeenCalledWith('Vault Locked', expect.any(String));
  expect(getDocumentAsync).not.toHaveBeenCalled();
});

test('a malformed verifier cannot be used as a password', async () => {
  expect(await verifyPassword('pw:v2:broken', 'pw:v2:broken')).toBe(false);
  expect(await verifyPassword('legacy', 'legacy')).toBe(true);
});

test('blank task edits revert and exit editing', async () => {
  const root = createRoot();
  const changed = jest.fn();
  const task = { id: 'one', text: 'Original', completed: false };
  const byLabel = label => root.container.queryAll(node => node.props.accessibilityLabel === label)[0];
  await act(async () => {
    root.render(<TodoList tasks={[task]} onTasksChange={changed} colors={{}} fontsLoaded={false} />);
  });
  await act(async () => { byLabel('Edit Original').props.onPress(); });
  await act(async () => { byLabel('Edit task').props.onChangeText('   '); });
  await act(async () => { byLabel('Edit task').props.onBlur(); });
  expect(changed).not.toHaveBeenCalled();
  expect(byLabel('Edit Original')).toBeDefined();
  await act(async () => { root.unmount(); });
});
