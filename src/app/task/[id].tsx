import { useState, type ReactNode } from 'react';
import { Alert, Linking, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import type { OfferView, TaskView } from '@shared/types';
import { api, errorText } from '@/api/client';
import { useApp } from '@/state/AppState';
import { pickAndUpload, useLive } from '@/ui/hooks';
import { Button, C, Card, Chip, ErrorText, Field, H2, Header, Loading, P, Pills, RatingText, Row, Screen, Small, StatusChip, s } from '@/ui/kit';
import { MoneyCard, ProofList } from '@/ui/Money';
import { categoryLabel, euro, fromNow, parseEuro, when } from '@/ui/format';

/**
 * One task, as its owner, its runner, a candidate or someone browsing the board. What can be done
 * depends on the state (spec, ciclo di vita del task); the server checks every step again.
 */
export default function TaskScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const live = useLive(() => api.task(id).then((r) => r.task), 5000);
  const t = live.data;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  /** Runs an action that returns the updated task. */
  const act = async (fn: () => Promise<{ task: TaskView }>) => {
    setErr('');
    setBusy(true);
    try {
      live.setData((await fn()).task);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const confirmAct = (title: string, body: string, label: string, fn: () => Promise<{ task: TaskView }>) =>
    Alert.alert(title, body, [{ text: 'Indietro', style: 'cancel' }, { text: label, style: 'destructive', onPress: () => act(fn) }]);

  if (!t) {
    return <Screen><Header title="Task" /><ErrorText>{live.error}</ErrorText>{live.error ? null : <Loading />}</Screen>;
  }
  const pendingPayments = t.payments.filter((p) => p.status === 'pending_approval');
  const finalStates = t.status === 'completed' || t.status === 'cancelled';

  return (
    <Screen>
      <Header title={categoryLabel(t.category)} right={<StatusChip status={t.status} />} />
      <Text accessibilityRole="header" style={{ fontSize: 24, fontWeight: '800', color: C.ink }}>{t.title}</Text>

      <Card>
        <P>{t.description}</P>
        {t.items ? <View style={{ gap: 4 }}><Text style={s.label}>Lista prodotti</Text><P>{t.items}</P></View> : null}
        {t.pickupAddress ? <Row label="Dove andare" value={t.pickupAddress} /> : null}
        <Row label="Consegna" value={t.deliveryAddress ?? `${t.city} (indirizzo visibile al runner scelto)`} />
        <Row label="Entro" value={`${when(t.deadline)}${t.status === 'open' ? ` · ${fromNow(t.deadline)}` : ''}`} />
        <Row label={t.feeCents !== null ? 'Compenso concordato' : 'Compenso massimo'} value={euro(t.feeCents ?? t.maxFeeCents)} />
        {t.instantAccept && t.status === 'open' ? <Chip label="Accetta subito: il primo al compenso massimo ottiene il task" color={C.accent} bg={C.accentSoft} /> : null}
      </Card>

      {t.role !== 'owner' ? <PersonCard label="Pubblicato da" id={t.owner.id} name={t.owner.name} rating={<RatingText r={t.owner.asUser} />} /> : null}
      {t.role === 'owner' && t.runner ? <PersonCard label="Runner" id={t.runner.id} name={t.runner.name} rating={<RatingText r={t.runner.asRunner} />} /> : null}
      {t.role === 'owner' && t.status === 'in_progress' ? (
        <Small>{t.pickedUpAt ? `Ritirato alle ${when(t.pickedUpAt)}: il runner sta arrivando.` : `Il runner è partito alle ${when(t.startedAt ?? 0)}.`}</Small>
      ) : null}
      {t.contact ? <ContactCard t={t} act={act} busy={busy} /> : null}

      {t.dispute ? (
        <Card style={{ borderColor: '#f0c4bd', backgroundColor: C.redSoft }}>
          <H2>Contestazione aperta</H2>
          <P>{t.dispute.reason}</P>
          <Small>Il pagamento è sospeso finché Runner decide sulle prove (chat, scontrino, foto).</Small>
        </Card>
      ) : null}

      {/* Payments waiting for the user's approval */}
      {t.role === 'owner' && pendingPayments.map((p) => (
        <Card key={p.id} style={{ borderColor: C.accent, backgroundColor: C.accentSoft }}>
          <H2>{p.kind === 'main' ? 'Autorizza il pagamento' : 'Autorizza l’aumento di budget'}</H2>
          <P>{p.kind === 'main' ? 'Il runner parte solo dopo la tua autorizzazione. ' : ''}Blocchi {euro(p.amountCents)} su PayPal: verrà incassato solo l’importo reale.</P>
          <Button label="Paga con PayPal" variant="accent" onPress={() => router.push(`/pay/${p.id}?task=${t.id}`)} />
        </Card>
      ))}

      {t.money ? <MoneyCard m={t.money} role={t.role} final={t.status === 'completed'} /> : null}
      <ProofList proofs={t.proofs} />

      {t.role === 'owner' ? <OwnerActions t={t} busy={busy} act={act} confirmAct={confirmAct} /> : null}
      {t.role === 'runner' ? <RunnerActions t={t} busy={busy} act={act} confirmAct={confirmAct} /> : null}
      {(t.role === 'candidate' || t.role === 'viewer') && t.status === 'open' ? <OfferForm t={t} act={act} busy={busy} /> : null}

      {t.chatWith.length && t.role !== 'owner' ? (
        <Button label={`Chatta con ${t.chatWith[0].name}${t.chatWith[0].unread ? ` (${t.chatWith[0].unread})` : ''}`} variant="outline" onPress={() => router.push(`/chat/${t.id}/${t.chatWith[0].id}`)} />
      ) : null}
      {t.role === 'owner' && t.runner ? (
        <Button label={`Chatta con ${t.runner.name}`} variant="outline" onPress={() => router.push(`/chat/${t.id}/${t.runner!.id}`)} />
      ) : null}

      {t.canDispute ? <DisputeBox t={t} act={act} busy={busy} /> : null}

      {t.canReview ? <Button label="Lascia una recensione" onPress={() => router.push(`/review/${t.id}`)} /> : null}
      {t.myReview ? <Small>La tua recensione: {'★'.repeat(t.myReview.stars)}{t.myReview.text ? ` — ${t.myReview.text}` : ''}. È visibile quando anche l’altra parte avrà recensito, o dopo 7 giorni.</Small> : null}

      <ErrorText>{err}</ErrorText>
      {!finalStates && t.role !== 'owner' ? (
        <Button label="Segnala questo task" variant="ghost" onPress={() => report(t.id)} />
      ) : null}
    </Screen>
  );
}

function report(taskId: string) {
  Alert.alert('Segnalare il task?', 'Lo segnaliamo come vietato o inappropriato: lo controlleremo.', [
    { text: 'Annulla', style: 'cancel' },
    { text: 'Segnala', onPress: () => api.report('task', taskId, 'Segnalato dall’app come vietato o inappropriato').then(() => Alert.alert('Grazie', 'Segnalazione inviata.')).catch((e) => Alert.alert('Non inviata', errorText(e))) },
  ]);
}

/**
 * "Contatta il runner / l'utente": each party chooses whether to give their number; the other can
 * then call, text or write on WhatsApp. Only between acceptance and the end of the task.
 */
function ContactCard({ t, act, busy }: { t: TaskView; act: ActProps['act']; busy: boolean }) {
  const c = t.contact!;
  const who = t.role === 'owner' ? 'il runner' : 'l’utente';
  const contact = () => {
    const n = c.otherPhone!;
    const open = (url: string) => Linking.openURL(url).catch(() => Alert.alert('Non disponibile', 'Su questo telefono non si può aprire.'));
    Alert.alert(`Contatta ${c.otherName}`, n, [
      { text: 'Chiama', onPress: () => open(`tel:${n}`) },
      { text: 'WhatsApp', onPress: () => open(`https://wa.me/${n.replace(/\D/g, '')}`) },
      // Android shows at most three buttons.
      { text: 'Annulla', style: 'cancel' },
    ]);
  };
  const toggle = (share: boolean) => act(() => api.shareContact(t.id, share));
  return (
    <Card>
      <H2>Contatti</H2>
      {c.otherPhone ? (
        <Button label={`Contatta ${who}`} onPress={contact} />
      ) : (
        <Small>{c.otherName} non ha condiviso il numero: scrivigli in chat.</Small>
      )}
      {c.myPhoneShared ? (
        <View style={{ gap: 6 }}>
          <Small>{c.otherName} vede il tuo numero fino alla chiusura del task.</Small>
          <Button label="Smetti di condividere il mio numero" variant="ghost" busy={busy} onPress={() => toggle(false)} />
        </View>
      ) : (
        <Button label={`Condividi il mio numero con ${c.otherName}`} variant="outline" busy={busy}
          onPress={() => Alert.alert('Condividere il numero?', `${c.otherName} potrà chiamarti o scriverti fino alla chiusura del task.`, [
            { text: 'Annulla', style: 'cancel' }, { text: 'Condividi', onPress: () => toggle(true) },
          ])} />
      )}
    </Card>
  );
}

function PersonCard({ label, id, name, rating }: { label: string; id: string; name: string; rating: ReactNode }) {
  return (
    <Card onPress={() => router.push(`/user/${id}`)}>
      <Small>{label}</Small>
      <View style={[s.row, { justifyContent: 'space-between' }]}>
        <Text style={s.h2}>{name}</Text>
        {rating}
      </View>
    </Card>
  );
}

type ActProps = {
  t: TaskView;
  busy: boolean;
  act: (fn: () => Promise<{ task: TaskView }>) => Promise<void>;
  confirmAct: (title: string, body: string, label: string, fn: () => Promise<{ task: TaskView }>) => void;
};

// ---------- Owner ----------

type Sort = 'price' | 'eta' | 'rating';

function OwnerActions({ t, busy, act, confirmAct }: ActProps) {
  const [sort, setSort] = useState<Sort>('price');
  const [choosing, setChoosing] = useState<OfferView | null>(null);
  const [budget, setBudget] = useState('');
  const [err, setErr] = useState('');
  const hasProducts = t.category !== 'ritiro';

  if (t.status === 'open') {
    const offers = t.offers.filter((o) => o.status === 'active').sort((a, b) =>
      sort === 'price' ? a.feeCents - b.feeCents : sort === 'eta' ? a.etaAt - b.etaAt : (b.runner.asRunner.avg ?? 0) - (a.runner.asRunner.avg ?? 0));

    const accept = async () => {
      if (!choosing) return;
      const b = hasProducts ? parseEuro(budget) : 0;
      if (b === null) return setErr('Indica il budget massimo per i prodotti (anche 0).');
      setErr('');
      try {
        const r = await api.accept(t.id, choosing.id, b);
        setChoosing(null);
        router.push(`/pay/${r.paymentId}?task=${t.id}`);
      } catch (e) {
        setErr(errorText(e));
      }
    };

    return (
      <>
        <H2>Offerte ({offers.length})</H2>
        {offers.length ? (
          <Pills label="Ordina" value={sort} onChange={setSort} options={[{ id: 'price', label: 'Prezzo' }, { id: 'eta', label: 'Orario' }, { id: 'rating', label: 'Valutazione' }]} />
        ) : (
          <Card><P>Ancora nessuna offerta. I runner della tua città vedono il task nella loro bacheca.</P></Card>
        )}
        {offers.map((o) => (
          <Card key={o.id} style={choosing?.id === o.id ? { borderColor: C.brand, borderWidth: 2 } : undefined}>
            <View style={[s.row, { justifyContent: 'space-between' }]}>
              <Text onPress={() => router.push(`/user/${o.runner.id}`)} style={[s.h2, { textDecorationLine: 'underline' }]}>{o.runner.name}</Text>
              <Text style={{ fontSize: 20, fontWeight: '800', color: C.brand }}>{euro(o.feeCents)}</Text>
            </View>
            <View style={s.row}><RatingText r={o.runner.asRunner} /><Small>{o.runner.asRunner.completed} task · consegna {when(o.etaAt)}</Small></View>
            {o.message ? <P>“{o.message}”</P> : null}
            {choosing?.id === o.id ? (
              <View style={{ gap: 10 }}>
                {hasProducts ? (
                  <Field label="Budget massimo per i prodotti (€)" value={budget} onChangeText={setBudget} keyboardType="decimal-pad" placeholder="es. 40"
                    hint="Il runner non può spendere di più senza chiederti in chat. Paghi solo lo scontrino reale." />
                ) : null}
                <Row strong label="Autorizzerai al massimo" value={euro((hasProducts ? parseEuro(budget) ?? 0 : 0) + o.feeCents)} />
                <ErrorText>{err}</ErrorText>
                <Button label="Accetta e paga" onPress={accept} />
                <Button label="Annulla" variant="ghost" onPress={() => setChoosing(null)} />
              </View>
            ) : (
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Button label="Chatta" variant="outline" style={{ flex: 1 }} onPress={() => router.push(`/chat/${t.id}/${o.runner.id}`)} />
                <Button label="Accetta" style={{ flex: 1 }} onPress={() => { setChoosing(o); setErr(''); }} />
              </View>
            )}
          </Card>
        ))}
        <Button label="Annulla il task" variant="danger" disabled={busy} onPress={() => confirmAct('Annullare il task?', 'Le offerte vengono chiuse. Nessun addebito.', 'Annulla task', () => api.cancel(t.id))} />
      </>
    );
  }

  if (t.status === 'assigned' || t.status === 'in_progress') {
    const receipt = t.money?.receiptCents !== null && t.money?.receiptCents !== undefined;
    const cost = t.status === 'assigned' ? 'Nessun addebito.' : receipt ? 'Il runner ha già comprato: paghi scontrino e compenso.' : 'Il runner è già partito: paghi il solo compenso.';
    return (
      <>
        <Card>
          <P>{t.status === 'assigned'
            ? (t.payments.some((p) => p.kind === 'main' && p.status === 'authorized') ? 'Pagamento autorizzato: il runner sta per partire.' : 'Autorizza il pagamento per far partire il runner.')
            : 'Il runner è al lavoro. Ti scriverà in chat se serve aumentare il budget o sostituire un prodotto.'}</P>
        </Card>
        <Button label="Annulla il task" variant="danger" disabled={busy} onPress={() => confirmAct('Annullare il task?', cost, 'Annulla task', () => api.cancel(t.id))} />
      </>
    );
  }

  if (t.status === 'delivered') {
    return (
      <Card>
        <H2>Consegna effettuata</H2>
        <P>Controlla scontrino e foto. Se è tutto a posto, conferma: il pagamento parte subito.</P>
        {t.autoCaptureAt ? <Small>Se non fai nulla, il pagamento parte da solo {when(t.autoCaptureAt)}.</Small> : null}
        <Button label="Conferma la consegna" busy={busy} onPress={() => act(() => api.confirm(t.id))} />
      </Card>
    );
  }
  return null;
}

// ---------- Runner (chosen) ----------

function RunnerActions({ t, busy, act, confirmAct }: ActProps) {
  const [amount, setAmount] = useState('');
  const [waitNote, setWaitNote] = useState('');
  const [showWait, setShowWait] = useState(false);
  const paid = t.payments.some((p) => p.kind === 'main' && p.status === 'authorized');
  const hasReceipt = t.proofs.some((p) => p.kind === 'receipt');
  const hasDelivery = t.proofs.some((p) => p.kind === 'delivery' || p.kind === 'wait');
  const needsReceipt = (t.money?.budgetCents ?? 0) > 0;

  const uploadProof = async (kind: 'receipt' | 'delivery') => {
    let cents: number | undefined;
    if (kind === 'receipt') {
      const c = parseEuro(amount);
      if (c === null) return Alert.alert('Importo mancante', 'Scrivi prima il totale dello scontrino.');
      cents = c;
    }
    const imageId = await pickAndUpload(kind === 'receipt' ? 'Foto dello scontrino' : 'Foto della consegna');
    if (imageId) act(() => api.proof(t.id, { kind, imageId, amountCents: cents }));
  };

  if (t.status === 'assigned') {
    return (
      <>
        <Card>
          <H2>{paid ? 'Puoi partire' : 'In attesa del pagamento'}</H2>
          <P>{paid ? 'L’utente ha autorizzato il pagamento: i soldi per la spesa sono garantiti.' : 'Non comprare nulla finché l’utente non autorizza il pagamento: ti avvisiamo noi.'}</P>
          <Button label="Parto" disabled={!paid} busy={busy} onPress={() => act(() => api.start(t.id))} />
        </Card>
        <Button label="Rinuncia al task" variant="danger" onPress={() => confirmAct('Rinunciare?', 'Il task torna aperto alle offerte e l’autorizzazione viene annullata.', 'Rinuncia', () => api.cancel(t.id))} />
      </>
    );
  }

  if (t.status === 'in_progress') {
    return (
      <>
        <Card>
          <H2>1. Scontrino{needsReceipt ? '' : ' (non serve)'}</H2>
          {needsReceipt ? (
            hasReceipt ? <P>Scontrino caricato ✓</P> : (
              <>
                <Small>Budget autorizzato: {euro(t.money?.budgetCents ?? 0)}. Per spendere di più chiedi un aumento in chat.</Small>
                <Field label="Totale dello scontrino (€)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="es. 23,40" />
                <Button label="Fotografa lo scontrino" variant="outline" disabled={busy} onPress={() => uploadProof('receipt')} />
              </>
            )
          ) : <Small>Nessun acquisto previsto per questo task.</Small>}
        </Card>
        <Card>
          <H2>2. Ritiro</H2>
          {t.pickedUpAt ? <P>Ritirato alle {when(t.pickedUpAt)} ✓</P> : (
            <>
              <Small>Quando hai tutto con te, avvisa l’utente che stai arrivando.</Small>
              <Button label="Ho ritirato tutto" variant="outline" busy={busy} disabled={needsReceipt && !hasReceipt}
                onPress={() => act(() => api.pickUp(t.id))} />
            </>
          )}
        </Card>
        <Card>
          <H2>3. Consegna</H2>
          {hasDelivery ? <P>Prova di consegna caricata ✓</P> : (
            <>
              <Button label="Fotografa la consegna" variant="outline" disabled={busy} onPress={() => uploadProof('delivery')} />
              {showWait ? (
                <>
                  <Field label="Cosa è successo" value={waitNote} onChangeText={setWaitNote} multiline placeholder="es. Arrivato alle 18:10, citofonato 3 volte, chiamato in chat, nessuna risposta fino alle 18:25." />
                  <Button label="Registra l’attesa" variant="outline" disabled={busy} onPress={() => act(() => api.proof(t.id, { kind: 'wait', note: waitNote }))} />
                </>
              ) : (
                <Button label="L’utente non risponde" variant="ghost" onPress={() => setShowWait(true)} />
              )}
              <Small>Se l’utente non è reperibile, aspetta 15 minuti e registra l’attesa: vieni pagato comunque.</Small>
            </>
          )}
        </Card>
        <Button label="4. Segna come consegnato" disabled={busy || !hasDelivery || (needsReceipt && !hasReceipt)} onPress={() => act(() => api.deliver(t.id))} />
        {!hasReceipt ? <Button label="Rinuncia al task" variant="danger" onPress={() => confirmAct('Rinunciare?', 'Il task torna aperto alle offerte. Puoi rinunciare solo prima di aver comprato.', 'Rinuncia', () => api.cancel(t.id))} /> : null}
      </>
    );
  }

  if (t.status === 'delivered') {
    return (
      <Card>
        <H2>In attesa di conferma</H2>
        <P>L’utente deve confermare la consegna. {t.autoCaptureAt ? `Altrimenti il pagamento parte da solo ${when(t.autoCaptureAt)}.` : ''}</P>
      </Card>
    );
  }
  return null;
}

// ---------- Candidate / board ----------

function OfferForm({ t, act, busy }: { t: TaskView; act: ActProps['act']; busy: boolean }) {
  const { me } = useApp();
  const mine = t.myOffer && t.myOffer.status === 'active' ? t.myOffer : null;
  const [editing, setEditing] = useState(!mine);
  const [fee, setFee] = useState(mine ? String(mine.feeCents / 100).replace('.', ',') : String(t.maxFeeCents / 100).replace('.', ','));
  // The time the form opened: the delivery choices count from there.
  const [now] = useState(() => Date.now());
  const etas = [30, 60, 120, 240].map((m) => now + m * 60_000).filter((x) => x <= t.deadline)
    .map((x, i) => ({ id: x, label: ['30 min', '1 ora', '2 ore', '4 ore'][i] }));
  etas.push({ id: t.deadline, label: `Entro la scadenza` });
  const [eta, setEta] = useState<number>(etas[0].id);
  const [message, setMessage] = useState(mine?.message ?? '');

  if (!me?.runnerActive) {
    return (
      <Card>
        <P>Per candidarti attiva il profilo runner.</P>
        <Button label="Diventa runner" variant="outline" onPress={() => router.push('/runner')} />
      </Card>
    );
  }

  if (mine && !editing) {
    return (
      <Card style={{ borderColor: C.brand }}>
        <H2>La tua offerta</H2>
        <Row label="Compenso" value={euro(mine.feeCents)} />
        <Row label="Consegna" value={when(mine.etaAt)} />
        {mine.message ? <Small>“{mine.message}”</Small> : null}
        <Small>L’utente sceglie tra le offerte: ti avvisiamo se viene accettata.</Small>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Button label="Modifica" variant="outline" style={{ flex: 1 }} onPress={() => setEditing(true)} />
          <Button label="Ritira" variant="danger" style={{ flex: 1 }} disabled={busy} onPress={() => act(() => api.withdraw(t.id))} />
        </View>
      </Card>
    );
  }

  const send = () => {
    const c = parseEuro(fee);
    if (c === null) return Alert.alert('Compenso non valido', 'Scrivi un importo, per esempio 6 o 6,50.');
    act(async () => {
      const r = await api.offer(t.id, { feeCents: c, etaAt: eta, message: message || undefined });
      setEditing(false);
      return r;
    });
  };

  return (
    <Card>
      <H2>{mine ? 'Modifica la tua offerta' : 'Candidati'}</H2>
      <Field label={`Il tuo compenso (€, massimo ${euro(t.maxFeeCents)})`} value={fee} onChangeText={setFee} keyboardType="decimal-pad"
        hint={t.instantAccept ? 'Con «Accetta subito», al compenso massimo ottieni il task immediatamente.' : 'Il costo dei prodotti ti viene rimborsato a parte.'} />
      <Text style={s.label}>Consegno entro</Text>
      <Pills label="Orario di consegna" value={eta} onChange={setEta} options={etas} />
      <Field label="Messaggio (facoltativo)" value={message} onChangeText={setMessage} multiline maxLength={300} placeholder="Presentati in poche parole" />
      <Button label={mine ? 'Aggiorna offerta' : 'Invia offerta'} busy={busy} onPress={send} />
      {mine ? <Button label="Annulla" variant="ghost" onPress={() => setEditing(false)} /> : null}
    </Card>
  );
}

function DisputeBox({ t, act, busy }: { t: TaskView; act: ActProps['act']; busy: boolean }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  if (!open) return <Button label="Qualcosa non va? Apri una contestazione" variant="ghost" onPress={() => setOpen(true)} />;
  return (
    <Card>
      <H2>Apri una contestazione</H2>
      <Small>Il pagamento resta sospeso. Decidiamo sulle prove: chat, scontrino, foto e orari. Puoi aggiungere prove in chat per 48 ore.</Small>
      <Field label="Cosa è successo" value={reason} onChangeText={setReason} multiline />
      <Button label="Invia contestazione" variant="danger" busy={busy} onPress={() => act(() => api.dispute(t.id, reason))} />
    </Card>
  );
}
