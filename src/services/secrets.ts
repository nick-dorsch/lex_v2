import * as SecureStore from 'expo-secure-store';

/** Secrets never touch SQLite: they live in the Android Keystore-backed secure store. */
const ANTHROPIC_KEY = 'anthropic_api_key';
const sourceSecretKey = (sourceId: number) => `source_secret_${sourceId}`;

export const getAnthropicKey = () => SecureStore.getItemAsync(ANTHROPIC_KEY);

export async function setAnthropicKey(key: string): Promise<void> {
  if (key.trim()) await SecureStore.setItemAsync(ANTHROPIC_KEY, key.trim());
  else await SecureStore.deleteItemAsync(ANTHROPIC_KEY);
}

export const getSourceSecret = (sourceId: number) => SecureStore.getItemAsync(sourceSecretKey(sourceId));
export const setSourceSecret = (sourceId: number, secret: string) =>
  SecureStore.setItemAsync(sourceSecretKey(sourceId), secret);
export const deleteSourceSecret = (sourceId: number) => SecureStore.deleteItemAsync(sourceSecretKey(sourceId));
