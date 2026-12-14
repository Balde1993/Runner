import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useFocusEffect } from 'expo-router';
import { api, errorText } from '@/api/client';

/**
 * Loads data when the screen is shown, and again every `everyMs` while it stays in front (the
 * other party's changes appear without notifications). `reload` refreshes on demand.
 */
export function useLive<T>(load: () => Promise<T>, everyMs = 0) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const loadRef = useRef(load);
  // The latest `load` (it may close over new state), kept without restarting the polling.
  useEffect(() => { loadRef.current = load; });
  const reload = useCallback(async () => {
    try {
      setData(await loadRef.current());
      setError('');
    } catch (e) {
      setError(errorText(e));
    }
  }, []);
  useFocusEffect(useCallback(() => {
    reload();
    if (!everyMs) return;
    const id = setInterval(reload, everyMs);
    return () => clearInterval(id);
  }, [reload, everyMs]));
  return { data, setData, error, reload };
}

/** Asks camera or gallery, then uploads the photo. Resolves with its id, or null if cancelled. */
export function pickAndUpload(title: string): Promise<string | null> {
  return new Promise((resolve) => {
    const run = async (camera: boolean) => {
      try {
        const perm = camera ? await ImagePicker.requestCameraPermissionsAsync() : { granted: true };
        if (!perm.granted) {
          Alert.alert('Fotocamera non consentita', 'Puoi attivarla nelle Impostazioni, oppure scegliere una foto dalla galleria.');
          return resolve(null);
        }
        const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], base64: true, quality: 0.4 };
        const r = camera ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
        const b64 = r.canceled ? null : r.assets[0]?.base64;
        if (!b64) return resolve(null);
        resolve((await api.upload(b64)).id);
      } catch (e) {
        Alert.alert('Foto non caricata', errorText(e));
        resolve(null);
      }
    };
    Alert.alert(title, undefined, [
      { text: 'Scatta una foto', onPress: () => run(true) },
      { text: 'Scegli dalla galleria', onPress: () => run(false) },
      { text: 'Annulla', style: 'cancel', onPress: () => resolve(null) },
    ]);
  });
}
