import { useEffect, useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { CATEGORIES, checkContent, contentMessage, type Category } from '@shared/rules';
import type { CityPlace, Place } from '@shared/types';
import { api, errorText } from '@/api/client';
import { useApp } from '@/state/AppState';
import { Autocomplete } from '@/ui/Autocomplete';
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

/**
 * A suggested address was tapped. A street without its number fills in "Via Dante " and keeps
 * searching, so the next suggestions are that street's numbers.
 */
function pickAddress(p: Place, setText: (t: string) => void, setPlace: (p: Place | null) => void): string | void {
  if (!p.number && p.street) {
    setText(`${p.street} `);
    setPlace(p);
    return `${p.street} `;
  }
  setText(p.address);
  setPlace(p);
}

export default function NewTask() {
  const { me } = useApp();
  const deadlines = useMemo(() => deadlineOptions(), []);
  const [category, setCategory] = useState<Category>('spesa');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [items, setItems] = useState('');
  // Where: the town first, then the place to go (a business or an address) and the delivery address.
  const [cityText, setCityText] = useState(me?.city ?? '');
  const [city, setCity] = useState<CityPlace | null>(null);
  const [placesDown, setPlacesDown] = useState(false);
  const [pickupMode, setPickupMode] = useState<'poi' | 'address' | 'none'>('poi');
  const [pickup, setPickup] = useState('');
  const [pickupPlace, setPickupPlace] = useState<Place | null>(null);
  const [delivery, setDelivery] = useState('');
  const [deliveryPlace, setDeliveryPlace] = useState<Place | null>(null);
  const [deliveryNotes, setDeliveryNotes] = useState('');
  const [maxFee, setMaxFee] = useState('');
  const [deadline, setDeadline] = useState<number>(deadlines[1].id);
  const [instant, setInstant] = useState(false);
  const [budget, setBudget] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  // The profile's town, already chosen if the search knows it.
  useEffect(() => {
    if (!me?.city) return;
    let live = true;
    api.cities(me.city).then((r) => {
      const hit = r.results.find((c) => c.name.toLowerCase() === me.city!.trim().toLowerCase());
      if (live && hit) { setCity((cur) => cur ?? hit); setCityText((t) => (t.trim().toLowerCase() === hit.name.toLowerCase() ? hit.name : t)); }
    }).catch(() => {});
    return () => { live = false; };
  }, [me?.city]);

  const pickCity = (c: CityPlace) => {
    if (c.name !== city?.name) {
      setPickup(''); setPickupPlace(null);
      setDelivery(''); setDeliveryPlace(null);
    }
    setCity(c);
    setCityText(c.name);
  };
  // Without the town the address searches can't start, unless the search service is down.
  const whereReady = !!city || placesDown;
  const after = whereReady ? undefined : 'Scegli prima il comune';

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
    if (!city && !placesDown) return setErr('Scegli il comune dai suggerimenti.');
    const pickupAddress = pickupMode === 'none' ? undefined
      : pickupPlace?.name ? `${pickupPlace.name}, ${pickupPlace.address}` : pickup.trim() || undefined;
    const deliveryAddress = [delivery.trim(), deliveryNotes.trim()].filter(Boolean).join(' · ');
    setBusy(true);
    try {
      const r = await api.createTask({
        category, title, description, items: hasProducts ? items : undefined, city: city?.name ?? cityText.trim(), pickupAddress,
        deliveryAddress, maxFeeCents: fee, deadline, instantAccept: instant, budgetCents: b ?? undefined,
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
      <Autocomplete<CityPlace> label="Comune" value={cityText} placeholder="es. Milano" picked={!!city}
        onChangeText={(t) => { setCityText(t); setCity(null); }}
        search={async (q) => (await api.cities(q)).results}
        describe={(c) => ({ title: c.name, subtitle: c.province && c.province !== c.name ? `Provincia di ${c.province}` : undefined })}
        onPick={pickCity} onError={() => setPlacesDown(true)}
        emptyHint="Nessun comune con questo nome." hint="I runner vedono i task del loro comune." />

      <View style={{ gap: 8 }}>
        <Text style={{ fontWeight: '600', color: C.ink }}>Dove deve andare il runner</Text>
        <Pills label="Dove deve andare il runner" value={pickupMode} onChange={(m) => { setPickupMode(m); setPickup(''); setPickupPlace(null); }}
          options={[{ id: 'poi', label: 'Un’attività' }, { id: 'address', label: 'Un indirizzo' }, { id: 'none', label: 'Decide il runner' }]} />
      </View>
      {pickupMode === 'poi' ? (
        <View style={{ gap: 6 }}>
          <Autocomplete<Place> label="Nome dell’attività" value={pickup} placeholder={after ?? 'es. Farmacia Magrini, Esselunga'} disabled={!whereReady} picked={!!pickupPlace}
            onChangeText={(t) => { setPickup(t); setPickupPlace(null); }}
            search={async (q) => (city ? (await api.places(q, 'poi', city)).results : [])}
            describe={(p) => ({ title: p.name ?? p.address, subtitle: p.address })}
            onPick={(p) => { setPickupPlace(p); setPickup(p.name ?? p.address); }} onError={() => setPlacesDown(true)}
            emptyHint={`Non la troviamo a ${city?.name ?? 'questo comune'}: controlla il nome, oppure scegli «Un indirizzo».`} />
          {pickupPlace ? <Small>📍 {pickupPlace.address}</Small>
            : pickup.trim().length > 2 ? <Small>Scegli l’attività dai suggerimenti per avere l’indirizzo. Se non c’è, il runner cercherà «{pickup.trim()}» a {city?.name ?? cityText}.</Small> : null}
        </View>
      ) : pickupMode === 'address' ? (
        <Autocomplete<Place> label="Indirizzo" value={pickup} placeholder={after ?? 'Via e numero'} disabled={!whereReady} picked={!!pickupPlace?.number}
          onChangeText={(t) => { setPickup(t); setPickupPlace(null); }}
          search={async (q) => (city ? (await api.places(q, 'address', city)).results : [])}
          describe={(p) => ({ title: p.number ? `${p.street} ${p.number}` : p.street ?? p.address, subtitle: p.address })}
          onPick={(p) => pickAddress(p, setPickup, setPickupPlace)} onError={() => setPlacesDown(true)}
          emptyHint="Indirizzo non trovato: controlla la via, o scrivilo per intero." />
      ) : null}

      <Autocomplete<Place> label="Indirizzo di consegna" value={delivery} placeholder={after ?? 'Via e numero'} disabled={!whereReady} picked={!!deliveryPlace?.number}
        onChangeText={(t) => { setDelivery(t); setDeliveryPlace(null); }}
        search={async (q) => (city ? (await api.places(q, 'address', city)).results : [])}
        describe={(p) => ({ title: p.number ? `${p.street} ${p.number}` : p.street ?? p.address, subtitle: p.address })}
        onPick={(p) => pickAddress(p, setDelivery, setDeliveryPlace)} onError={() => setPlacesDown(true)}
        emptyHint="Indirizzo non trovato: controlla la via, o scrivilo per intero."
        hint="Lo vede solo il runner che scegli, dopo l’accettazione." />
      <Field label="Citofono, scala, piano (facoltativo)" value={deliveryNotes} onChangeText={setDeliveryNotes} placeholder="es. Rossi, scala B, 3° piano" maxLength={100} />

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
