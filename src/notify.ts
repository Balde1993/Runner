import * as Notifications from 'expo-notifications';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { Platform } from 'react-native';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

export type PermissionResult = 'granted' | 'denied' | 'undetermined';

export async function getPermission(): Promise<PermissionResult> {
  const p = await Notifications.getPermissionsAsync();
  return p.granted ? 'granted' : p.status === 'denied' ? 'denied' : 'undetermined';
}

/** Android: the channel the server's push notifications use (channelId "default"). */
async function ensureChannel(channelName: string) {
  if (Platform.OS !== 'android') return;
  // AndroidImportance is an enum declared in a .d.ts re-export the import plugin cannot follow.
  // eslint-disable-next-line import/namespace
  await Notifications.setNotificationChannelAsync('default', { name: channelName, importance: Notifications.AndroidImportance.HIGH });
}

/** Shows the system prompt. On iOS it appears only once: after a refusal, only Settings can change it. */
export async function requestPermission(channelName: string): Promise<PermissionResult> {
  // Android 13+ shows the prompt only once a channel exists.
  await ensureChannel(channelName);
  const p = await Notifications.requestPermissionsAsync();
  return p.granted ? 'granted' : p.status === 'denied' ? 'denied' : 'undetermined';
}

/**
 * This phone's Expo push token, for the server to send notifications with the app closed.
 * Null when push is not possible: permission not granted, project not linked to EAS yet
 * (no projectId before `eas init`), Expo Go on Android, or offline. The app then falls back to
 * local notifications while it is open.
 */
export async function getPushToken(channelName: string): Promise<string | null> {
  try {
    if ((await getPermission()) !== 'granted') return null;
    if (Platform.OS === 'android' && Constants.executionEnvironment === ExecutionEnvironment.StoreClient) return null;
    const projectId = Constants.easConfig?.projectId ?? (Constants.expoConfig?.extra?.eas as { projectId?: string } | undefined)?.projectId;
    if (!projectId) return null;
    await ensureChannel(channelName);
    return (await Notifications.getExpoPushTokenAsync({ projectId })).data;
  } catch {
    return null;
  }
}

/**
 * Local notification, shown right away: used while the app is open when push is not available.
 * `url` is the route to open when the notification is tapped.
 */
export async function notifyNow(title: string, body: string, url: string): Promise<boolean> {
  if ((await getPermission()) !== 'granted') return false;
  await Notifications.scheduleNotificationAsync({ content: { title, body, data: { url } }, trigger: null });
  return true;
}
