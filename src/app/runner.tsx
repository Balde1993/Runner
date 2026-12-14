import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { api, errorText } from '@/api/client';
import { useApp } from '@/state/AppState';
import { Button, C, Card, ErrorText, Field, Header, P, Screen, Small } from '@/ui/kit';

/** "Diventa runner": adult, PayPal account to be paid, runner terms (spec, Ruoli e account). */
export default function BecomeRunner() {
  const { me, setMe } = useApp();
  const [birth, setBirth] = useState('');
  const [paypal, setPaypal] = useState(me?.email ?? '');
  const [terms, setTerms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  // "16/04/1993" → "1993-04-16"
  const iso = () => {
    const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(birth.trim());
    return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : birth.trim();
  };

  const submit = async () => {
    setErr('');
    setBusy(true);
    try {
      setMe((await api.becomeRunner({ birthDate: iso(), paypalEmail: paypal, acceptTerms: terms })).user);
      router.back();
    } catch (e) {
      setErr(errorText(e));
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Header title="Diventa runner" />
      <P>Vedi i task aperti nella tua città, proponi il tuo prezzo e vieni pagato su PayPal quando l’utente conferma la consegna.</P>
      <Field label="Data di nascita" value={birth} onChangeText={setBirth} placeholder="GG/MM/AAAA" keyboardType="numbers-and-punctuation" hint="Devi essere maggiorenne." />
      <Field label="Email del conto PayPal" value={paypal} onChangeText={setPaypal} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} hint="Lì ricevi compenso e rimborso della spesa." />
      <Card>
        <Text style={{ fontWeight: '700', color: C.ink, fontSize: 16 }}>Termini per i runner</Text>
        <Small>• Sei un lavoratore indipendente: Runner non ti assegna task, non fissa il prezzo e non ti chiede disponibilità.</Small>
        <Small>• Il servizio è un accordo tra te e l’utente. Tasse, contributi ed eventuale assicurazione sono a tuo carico, così come i danni che causi.</Small>
        <Small>• Non anticipi soldi non garantiti: compra solo dopo che l’utente ha autorizzato il pagamento, e mai oltre il budget senza la sua approvazione in chat.</Small>
        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: terms }} onPress={() => setTerms(!terms)} style={{ flexDirection: 'row', gap: 10, alignItems: 'center', paddingTop: 4 }}>
          <View style={{ width: 24, height: 24, borderRadius: 6, borderWidth: 2, borderColor: C.brand, backgroundColor: terms ? C.brand : C.white, alignItems: 'center', justifyContent: 'center' }}>
            {terms ? <Text style={{ color: C.white, fontWeight: '900' }}>✓</Text> : null}
          </View>
          <Text style={{ flex: 1, color: C.ink, fontWeight: '600' }}>Ho letto e accetto i termini per i runner</Text>
        </Pressable>
      </Card>
      <Small>La verifica dell’identità con documento arriverà in una versione successiva.</Small>
      <ErrorText>{err}</ErrorText>
      <Button label="Attiva il profilo runner" busy={busy} disabled={!terms} onPress={submit} />
    </Screen>
  );
}
