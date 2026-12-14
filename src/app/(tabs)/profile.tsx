import { useState } from 'react';
import { Alert, ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, errorText } from '@/api/client';
import { useApp } from '@/state/AppState';
import { useLive } from '@/ui/hooks';
import { Button, C, Card, ErrorText, Field, H2, P, Row, Small, Title } from '@/ui/kit';
import { ProfileHeader, ReviewItem } from '@/ui/Reviews';

/** My public profile and reviews, runner activation, settings. */
export default function Profile() {
  const { me, setMe, logout, deleteAccount } = useApp();
  const pub = useLive(() => api.user(me!.id));
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(me?.name ?? '');
  const [city, setCity] = useState(me?.city ?? '');
  const [err, setErr] = useState('');
  if (!me) return null;

  const save = async () => {
    setErr('');
    try {
      setMe((await api.updateMe({ name, city })).user);
      setEditing(false);
      pub.reload();
    } catch (e) {
      setErr(errorText(e));
    }
  };

  const confirmDelete = () => Alert.alert('Eliminare l’account?', 'Profilo, recensioni e chat vengono cancellati. Non si può annullare.', [
    { text: 'Annulla', style: 'cancel' },
    { text: 'Elimina', style: 'destructive', onPress: async () => {
      try {
        await deleteAccount();
        router.replace('/login');
      } catch (e) {
        Alert.alert('Non eliminato', errorText(e));
      }
    } },
  ]);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.panel }} edges={['top']}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 14 }}>
        <Title>Profilo</Title>
        {pub.data ? <ProfileHeader u={pub.data.user} /> : null}

        <Card>
          <H2>I tuoi dati</H2>
          {editing ? (
            <>
              <Field label="Nome e cognome" value={name} onChangeText={setName} />
              <Field label="Città" value={city} onChangeText={setCity} />
              <ErrorText>{err}</ErrorText>
              <Button label="Salva" onPress={save} />
            </>
          ) : (
            <>
              <Row label="Nome" value={me.name ?? '—'} />
              <Row label="Città" value={me.city ?? '—'} />
              <Row label="Telefono" value={me.phone ?? 'non verificato'} />
              {me.email ? <Row label="Email" value={me.email} /> : null}
              <Small>Indirizzo e telefono non sono mai visibili agli altri.</Small>
              <Button label="Modifica" variant="outline" onPress={() => setEditing(true)} />
            </>
          )}
        </Card>

        <Card>
          <H2>Runner</H2>
          {me.runnerActive ? (
            <>
              <P>Profilo runner attivo. Ricevi i pagamenti sul conto PayPal {me.paypalEmail}.</P>
              <Small>Sei indipendente: decidi tu a quali task candidarti e a che prezzo.</Small>
            </>
          ) : (
            <>
              <P>Candidati ai task della tua città e proponi il tuo compenso.</P>
              <Button label="Diventa runner" variant="outline" onPress={() => router.push('/runner')} />
            </>
          )}
        </Card>

        {pub.data?.reviews.length ? <H2>Recensioni ricevute</H2> : null}
        {pub.data?.reviews.map((r) => <ReviewItem key={r.id} r={r} />)}

        <View style={{ gap: 8, marginTop: 8 }}>
          {me.demo ? <Small style={{ textAlign: 'center' }}>Profilo demo (solo sviluppo)</Small> : null}
          <Button label="Esci" variant="outline" onPress={async () => { await logout(); router.replace('/login'); }} />
          <Button label="Elimina account" variant="danger" onPress={confirmDelete} />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
