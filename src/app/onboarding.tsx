import { useState } from 'react';
import { router } from 'expo-router';
import { api, errorText } from '@/api/client';
import { useApp } from '@/state/AppState';
import { Button, ErrorText, Field, P, Screen, Small, Title } from '@/ui/kit';

/** After the first sign-in: name, city and phone verification (spec: required for everyone). */
export default function Onboarding() {
  const { me, setMe, logout } = useApp();
  const [name, setName] = useState(me?.name ?? '');
  const [city, setCity] = useState(me?.city ?? '');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const run = async (fn: () => Promise<void>) => {
    setErr('');
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const saveProfile = () => run(async () => setMe((await api.updateMe({ name, city })).user));
  const sendCode = () => run(async () => { await api.phoneStart(phone); setSent(true); });
  const verify = () => run(async () => { setMe((await api.phoneVerify(code)).user); router.replace('/'); });

  if (!me) return null;
  const profileDone = !!me.name && !!me.city;

  return (
    <Screen>
      <Title>{profileDone ? 'Verifica il tuo numero' : 'Benvenuto su Runner'}</Title>
      {!profileDone ? (
        <>
          <P>Come ti chiami e dove ti trovi? Gli altri vedranno il nome e l’iniziale del cognome.</P>
          <Field label="Nome e cognome" value={name} onChangeText={setName} autoComplete="name" textContentType="name" />
          <Field label="Città" value={city} onChangeText={setCity} placeholder="es. Milano" hint="I runner vedono i task della loro città." />
          <ErrorText>{err}</ErrorText>
          <Button label="Continua" busy={busy} onPress={saveProfile} />
        </>
      ) : (
        <>
          <P>Il telefono verificato è obbligatorio per pubblicare e per candidarsi. Nessuno lo vede, a meno che tu non decida di condividerlo con il runner o l’utente di un task.</P>
          <Field label="Numero di cellulare" value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="333 123 4567" autoComplete="tel" textContentType="telephoneNumber" editable={!sent} />
          {sent ? (
            <>
              <Field label="Codice ricevuto via SMS" value={code} onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" textContentType="oneTimeCode" maxLength={6} autoFocus />
              {__DEV__ ? <Small>In sviluppo l’SMS non parte: il codice compare nel terminale del server.</Small> : null}
              <ErrorText>{err}</ErrorText>
              <Button label="Verifica" busy={busy} onPress={verify} />
              <Button label="Cambia numero" variant="ghost" onPress={() => { setSent(false); setCode(''); }} />
            </>
          ) : (
            <>
              <ErrorText>{err}</ErrorText>
              <Button label="Invia il codice" busy={busy} onPress={sendCode} />
            </>
          )}
        </>
      )}
      <Button label="Esci" variant="ghost" style={{ marginTop: 'auto' }} onPress={async () => { await logout(); router.replace('/login'); }} />
    </Screen>
  );
}
