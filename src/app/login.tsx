import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import * as AppleAuthentication from 'expo-apple-authentication';
import { router } from 'expo-router';
import { api, errorText } from '@/api/client';
import { appleAvailable, googleAvailable } from '@/auth/social';
import { useApp } from '@/state/AppState';
import { Button, C, ErrorText, P, Screen, Small } from '@/ui/kit';

type DemoAccount = { id: string; name: string; runner: boolean; city: string | null };

/**
 * Sign-in with Google or Apple only (spec): no passwords. In development the server also offers
 * demo accounts, to try the app from Expo Go where Google sign-in is not available.
 */
export default function Login() {
  const { socialLogin, demoLogin } = useApp();
  const [apple, setApple] = useState(false);
  const google = googleAvailable();
  const [demo, setDemo] = useState<DemoAccount[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    appleAvailable().then(setApple);
    if (__DEV__) api.demoAccounts().then((r) => setDemo(r.accounts)).catch((e) => setErr(errorText(e)));
  }, []);

  const go = async (fn: () => Promise<unknown>) => {
    setErr('');
    setBusy(true);
    try {
      const r = await fn();
      if (r === null) return setBusy(false); // cancelled
      router.replace('/');
    } catch (e) {
      setErr(errorText(e));
      setBusy(false);
    }
  };

  return (
    <Screen bg={C.brand} style={{ padding: 0, gap: 0 }}>
      <View style={{ padding: 24, paddingTop: 40, gap: 14 }}>
        <Text style={{ color: C.white, fontSize: 22, fontWeight: '800' }}>Runner</Text>
        <Text accessibilityRole="header" style={{ color: C.white, fontSize: 34, lineHeight: 38, fontWeight: '800' }}>Una commissione da fare? Qualcuno vicino a te la fa.</Text>
        <Text style={{ color: '#d7efe5', fontSize: 16, lineHeight: 23 }}>Pubblica cosa ti serve e il compenso massimo. I runner propongono il loro prezzo, tu scegli. Paghi solo lo scontrino reale.</Text>
      </View>
      <View style={{ flex: 1, backgroundColor: C.white, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 24, gap: 12 }}>
        {apple ? (
          <AppleAuthentication.AppleAuthenticationButton
            buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
            buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
            cornerRadius={12} style={{ width: '100%', height: 52 }}
            onPress={() => { if (!busy) go(() => socialLogin('apple')); }} />
        ) : null}
        {google ? <Button label="Continua con Google" variant="outline" disabled={busy} onPress={() => go(() => socialLogin('google'))} /> : null}
        {!apple && !google ? (
          <P style={{ color: C.mute }}>L’accesso con Google richiede una build dell’app (non funziona in Expo Go). Apple funziona su iPhone anche in Expo Go.</P>
        ) : null}
        <ErrorText>{err}</ErrorText>

        {demo.length ? (
          <View style={{ gap: 10, marginTop: 8, padding: 14, borderRadius: 14, backgroundColor: C.accentSoft }}>
            <Text style={{ fontWeight: '800', color: C.ink }}>Prova con un profilo demo</Text>
            <Small>Solo in sviluppo. Altri profili di prova (Marco, Sara, Luca) rispondono da soli: fanno offerte, consegnano e pagano.</Small>
            {demo.map((a) => (
              <Pressable key={a.id} accessibilityRole="button" disabled={busy} onPress={() => go(() => demoLogin(a.id))}
                style={({ pressed }) => ({ padding: 14, borderRadius: 12, backgroundColor: C.white, opacity: pressed ? 0.8 : 1, borderWidth: 1, borderColor: C.line })}>
                <Text style={{ fontWeight: '700', fontSize: 16, color: C.ink }}>{a.name}</Text>
                <Small>{a.city} · user{a.runner ? ' e runner' : ''}</Small>
              </Pressable>
            ))}
          </View>
        ) : null}
        <Small style={{ marginTop: 'auto', textAlign: 'center' }}>Continuando accetti i termini d’uso. Runner mette in contatto utenti e runner e protegge il pagamento: il servizio è un accordo tra voi.</Small>
      </View>
    </Screen>
  );
}
