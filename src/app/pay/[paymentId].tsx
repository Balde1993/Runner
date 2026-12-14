import { useState } from 'react';
import { Linking, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { api, errorText } from '@/api/client';
import { useLive } from '@/ui/hooks';
import { Button, C, Card, ErrorText, Header, Loading, P, Row, Screen, Small } from '@/ui/kit';
import { euro } from '@/ui/format';

/**
 * Authorizing a payment: the amount is blocked on PayPal, and only the real amount is captured at
 * the end. In development the provider is simulated: nothing is charged.
 */
export default function Pay() {
  const { paymentId, task: taskId } = useLocalSearchParams<{ paymentId: string; task: string }>();
  const live = useLive(() => api.task(taskId).then((r) => r.task));
  const [busy, setBusy] = useState(false);
  const [opened, setOpened] = useState(false);
  const [err, setErr] = useState('');
  const t = live.data;
  const p = t?.payments.find((x) => x.id === Number(paymentId));

  const confirm = async () => {
    setErr('');
    setBusy(true);
    try {
      await api.confirmPayment(Number(paymentId));
      router.back();
    } catch (e) {
      setErr(errorText(e));
      setBusy(false);
    }
  };

  if (!t || !p) return <Screen><Header title="Pagamento" /><ErrorText>{live.error}</ErrorText>{live.error ? null : <Loading />}</Screen>;
  const simulated = p.provider === 'simulated';

  return (
    <Screen>
      <Header title="Pagamento" />
      <Card>
        <Text style={{ fontSize: 15, color: C.mute }}>{t.title}</Text>
        {p.kind === 'main' && t.money ? (
          <>
            <Row label="Compenso del runner" value={euro(t.money.feeCents)} />
            <Row label="Budget massimo prodotti" value={euro(p.amountCents - t.money.feeCents)} />
          </>
        ) : <Row label="Aumento del budget prodotti" value={euro(p.amountCents)} />}
        <Row strong label="Da autorizzare" value={euro(p.amountCents)} />
        <Small>Non è un addebito: l’importo viene bloccato. A consegna confermata paghi solo lo scontrino reale più il compenso, il resto torna disponibile.</Small>
      </Card>

      {p.status !== 'pending_approval' ? (
        <Card><P>Pagamento già {p.status === 'authorized' ? 'autorizzato' : 'chiuso'}.</P><Button label="Torna al task" onPress={() => router.back()} /></Card>
      ) : simulated ? (
        <View style={{ gap: 12, padding: 16, borderRadius: 16, backgroundColor: '#eef4ff', borderWidth: 1, borderColor: '#c9d8f7' }}>
          <Text style={{ fontSize: 22, fontWeight: '900', color: '#003087' }}>Pay<Text style={{ color: '#009cde' }}>Pal</Text> <Text style={{ fontSize: 14, fontWeight: '600', color: C.mute }}>· simulato</Text></Text>
          <P>Ambiente di sviluppo: nessun addebito reale. In produzione qui si apre PayPal.</P>
          <ErrorText>{err}</ErrorText>
          <Button label={`Autorizza ${euro(p.amountCents)}`} busy={busy} onPress={confirm} style={{ backgroundColor: '#0070ba', borderColor: '#0070ba' }} />
        </View>
      ) : (
        <Card>
          <P>Approva il pagamento sulla pagina di PayPal, poi torna qui.</P>
          <Button label="Apri PayPal" onPress={() => { if (p.approveUrl) Linking.openURL(p.approveUrl); setOpened(true); }} />
          {opened ? <Button label="Ho approvato su PayPal" variant="outline" busy={busy} onPress={confirm} /> : null}
          <ErrorText>{err}</ErrorText>
        </Card>
      )}
    </Screen>
  );
}
