import { Redirect } from 'expo-router';
import { useApp } from '@/state/AppState';
import { Loading } from '@/ui/kit';

/** Entry: sign-in, completing the profile, or the app. */
export default function Index() {
  const { ready, me } = useApp();
  if (!ready) return <Loading />;
  if (!me) return <Redirect href="/login" />;
  if (!me.name || !me.city || !me.phoneVerified) return <Redirect href="/onboarding" />;
  return <Redirect href="/home" />;
}
