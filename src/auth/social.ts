import { Platform } from 'react-native';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as AppleAuthentication from 'expo-apple-authentication';

/**
 * "Continue with Apple / Google": the provider signs the person in on the phone and gives an ID
 * token, which the server checks (POST /auth/social). Null means the person cancelled.
 */
export type SocialResult = { idToken: string; name: string | null } | null;

/** Google's "Web" OAuth client id: its tokens are the ones the server accepts. */
const GOOGLE_WEB_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;
const GOOGLE_IOS_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID;

/** Sign in with Apple: iPhone only (it also works in Expo Go). */
export async function appleAvailable(): Promise<boolean> {
  if (Platform.OS !== 'ios') return false;
  return AppleAuthentication.isAvailableAsync().catch(() => false);
}

export async function signInWithApple(): Promise<SocialResult> {
  try {
    const c = await AppleAuthentication.signInAsync({
      requestedScopes: [AppleAuthentication.AppleAuthenticationScope.FULL_NAME, AppleAuthentication.AppleAuthenticationScope.EMAIL],
    });
    if (!c.identityToken) throw new Error('Apple non ha restituito un token.');
    // Apple gives the name only the first time: the server keeps it.
    const name = [c.fullName?.givenName, c.fullName?.familyName].filter(Boolean).join(' ') || null;
    return { idToken: c.identityToken, name };
  } catch (e) {
    if ((e as { code?: string }).code === 'ERR_REQUEST_CANCELED') return null;
    throw e;
  }
}

/**
 * Google needs its native module, absent from Expo Go (development build or store build only),
 * and the client ids from Google Cloud (EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID, and on iPhone
 * EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID). Without them the button is not shown.
 */
export function googleAvailable(): boolean {
  if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) return false;
  if (!GOOGLE_WEB_CLIENT_ID) return false;
  return Platform.OS === 'android' || (Platform.OS === 'ios' && !!GOOGLE_IOS_CLIENT_ID);
}

let configured = false;

export async function signInWithGoogle(): Promise<SocialResult> {
  // Loaded only here: importing it where the native module is missing (Expo Go) would crash.
  const { GoogleSignin, isCancelledResponse, isErrorWithCode, statusCodes } = await import('@react-native-google-signin/google-signin');
  if (!configured) {
    GoogleSignin.configure({ webClientId: GOOGLE_WEB_CLIENT_ID, iosClientId: GOOGLE_IOS_CLIENT_ID });
    configured = true;
  }
  try {
    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    const r = await GoogleSignin.signIn();
    if (isCancelledResponse(r)) return null;
    if (!r.data.idToken) throw new Error('Google non ha restituito un token.');
    // Signed in here only to get the token: the app's own session is the server's.
    GoogleSignin.signOut().catch(() => {});
    return { idToken: r.data.idToken, name: r.data.user.name };
  } catch (e) {
    if (isErrorWithCode(e) && e.code === statusCodes.IN_PROGRESS) return null;
    throw e;
  }
}
