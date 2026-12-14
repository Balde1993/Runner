import { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { CATEGORIES, checkContent, contentMessage, type Category } from '@shared/rules';
import { api, errorText } from '@/api/client';
import { useApp } from '@/state/AppState';
import { Button, C, Card, ErrorText, Field, Header, Pills, Screen, Small } from '@/ui/kit';
import { euro, parseEuro, when } from '@/ui/format';

/** Deadline choices: relative to now, plus "this evening" and "tomorrow at noon". */
function deadlineOptions() {
  const now = Date.now();
  const at = (days: number, h: number) => { const d = new Date(now + days * 86_400_000); d.setHours(h, 0, 0, 0); return d.getTime(); };
  const opts = [
    { id: now + 3600_000, label: 'Entro 1 ora' },
    { id: now + 2 * 3600_000, label: 'Entro 2 ore' },
    { id: now + 4 * 3600_000, label: 'Entro 4 ore' },
  ];
  if (at(0, 20) - now > 90 * 60_000) opts.push({ id: at(0, 20), label: 'Stasera alle 20' });
  opts.push({ id: at(1, 12), label: 'Domani alle 12' });
  return opts;
}

export default function NewTask() {
  const { me } = useApp();
  const deadlines = useMemo(() => deadlineOptions(), []);
  const [category, setCategory] = useState<Category>('spesa');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [items, setItems] = useState('');
  const [pickup, setPickup] = useState('');
  const [delivery, setDelivery] = useState('');
  const [city, setCity] = useState(me?.city ?? '');
  const [maxFee, setMaxFee] = useState('');
  const [deadline, setDeadline] = useState<number>(deadlines[1].id);
  const [instant, setInstant] = useState(false);
  const [budget, setBudget] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const hasProducts = category !== 'ritiro';
  // Same filter as the server, shown while typing.
  const check = checkContent(title, description, items);
  const warning = check.ok ? '' : contentMessage(check);

  const submit = async () => {
    setErr('');
    const fee = parseEuro(maxFee);
    if (fee === null) return setErr('Scrivi il compenso massimo, per esempio 6 o 7,50.');
    const b = instant ? (hasProducts ? parseEuro(budget) : 0) : null;
    if (instant && b === null) return setErr('Con «Accetta subito» indica il budget massimo per i prodotti.');
    setBusy(true);
    try {
      const r = await api.createTask({
        category, title, description, items: hasProducts ? items : undefined, city, pickupAddress: pickup || undefined,
        deliveryAddress: delivery, maxFeeCents: fee, deadline, instantAccept: instant, budgetCents: b ?? undefined,
      });
      router.replace(`/task/${r.task.id}`);
    } catch (e) {
      setErr(errorText(e));
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Header title="Pubblica un task" />
      <Pills label="Categoria" value={category} onChange={setCategory} options={CATEGORIES.map((c) => ({ id: c.id, label: c.label }))} />
      <Field label="Cosa ti serve" value={title} onChangeText={setTitle} placeholder="es. Spesa al supermercato" maxLength={80} />
      <Field label="Descrizione" value={description} onChangeText={setDescription} multiline placeholder="Dettagli utili al runner: negozio preferito, piano, orari…" maxLength={1000} />
      {hasProducts ? <Field label="Lista prodotti" value={items} onChangeText={setItems} multiline placeholder="Un prodotto per riga" maxLength={1000} /> : null}
      <ErrorText>{warning}</ErrorText>
      <Field label="Dove andare (facoltativo)" value={pickup} onChangeText={setPickup} placeholder="es. Farmacia Centrale, Via Dante 3" />
      <Field label="Indirizzo di consegna" value={delivery} onChangeText={setDelivery} placeholder="Via, numero, citofono" hint="Lo vede solo il runner che scegli, dopo l’accettazione." />
      <Field label="Città" value={city} onChangeText={setCity} />

      <View style={{ gap: 8 }}>
        <Text style={{ fontWeight: '600', color: C.ink }}>Entro quando</Text>
        <Pills label="Scadenza" value={deadline} onChange={setDeadline} options={deadlines} />
        <Small>Scadenza: {when(deadline)}. Senza offerte accettate entro allora, il task scade.</Small>
      </View>

      <Field label="Compenso massimo per il runner (€)" value={maxFee} onChangeText={setMaxFee} keyboardType="decimal-pad" placeholder="es. 7" hint="Il costo dei prodotti è a parte: paghi lo scontrino reale. I runner possono offrire meno." />

      <Card>
        <Pressable accessibilityRole="switch" accessibilityState={{ checked: instant }} onPress={() => setInstant(!instant)} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ width: 46, height: 28, borderRadius: 14, backgroundColor: instant ? C.brand : C.line, padding: 3, alignItems: instant ? 'flex-end' : 'flex-start' }}>
            <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: C.white }} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontWeight: '700', color: C.ink, fontSize: 16 }}>Accetta subito</Text>
            <Small>Il primo runner che si candida al compenso massimo ottiene il task, senza aspettare altre offerte.</Small>
          </View>
        </Pressable>
        {instant && hasProducts ? (
          <Field label="Budget massimo per i prodotti (€)" value={budget} onChangeText={setBudget} keyboardType="decimal-pad" placeholder="es. 40"
            hint={`All’accettazione autorizzerai fino a ${euro((parseEuro(budget) ?? 0) + (parseEuro(maxFee) ?? 0))}: viene incassato solo lo scontrino reale più il compenso.`} />
        ) : null}
      </Card>

      <ErrorText>{err}</ErrorText>
      <Button label="Pubblica" busy={busy} disabled={!!warning} onPress={submit} />
    </Screen>
  );
}
