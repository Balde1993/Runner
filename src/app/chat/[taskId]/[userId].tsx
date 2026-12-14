import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Alert, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { MessageView } from '@shared/types';
import { api, errorText, mediaUrl } from '@/api/client';
import { useApp } from '@/state/AppState';
import { pickAndUpload, useLive } from '@/ui/hooks';
import { Button, C, Field, Header, Small, s } from '@/ui/kit';
import { euro, parseEuro, when } from '@/ui/format';

/**
 * The chat of one task with one person. Everything goes through here, so disputes can be decided on
 * it (spec, Chat): messages can't be deleted. The chosen runner can also ask for a bigger budget or
 * propose a substitution, which the user approves or rejects.
 */
export default function Chat() {
  const { taskId, userId } = useLocalSearchParams<{ taskId: string; userId: string }>();
  const { me } = useApp();
  const live = useLive(() => api.messages(taskId, userId), 3000);
  const [text, setText] = useState('');
  const [mode, setMode] = useState<'text' | 'budget_request' | 'substitution'>('text');
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const msgs = live.data?.messages ?? [];
  const task = live.data?.task;
  const iAmRunner = !!task && task.role === 'runner';
  const canRequest = iAmRunner && (task.status === 'assigned' || task.status === 'in_progress');

  useEffect(() => { setTimeout(() => scroll.current?.scrollToEnd({ animated: false }), 50); }, [msgs.length]);

  const send = async (extra: { imageId?: string } = {}) => {
    const cents = mode === 'budget_request' ? parseEuro(amount) : undefined;
    if (mode === 'budget_request' && !cents) return Alert.alert('Importo mancante', 'Di quanto vuoi aumentare il budget?');
    setBusy(true);
    try {
      await api.send(taskId, { to: userId, text: text.trim() || undefined, kind: mode, amountCents: cents ?? undefined, ...extra });
      setText('');
      setAmount('');
      setMode('text');
      await live.reload();
    } catch (e) {
      Alert.alert('Messaggio non inviato', errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const photo = async () => {
    const id = await pickAndUpload('Invia una foto');
    if (id) send({ imageId: id });
  };

  const answer = async (m: MessageView, approve: boolean) => {
    try {
      const r = await api.answer(m.id, approve);
      await live.reload();
      if (r.paymentId) router.push(`/pay/${r.paymentId}?task=${taskId}`);
    } catch (e) {
      Alert.alert('Risposta non inviata', errorText(e));
    }
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.panel }} edges={['top', 'bottom']}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={{ padding: 16, paddingBottom: 8, gap: 2 }}>
          <Header title={live.data?.other.name ?? 'Chat'} />
          {task ? <Small style={{ marginLeft: 52 }} numberOfLines={1}>{task.title}</Small> : null}
        </View>
        <ScrollView ref={scroll} contentContainerStyle={{ padding: 16, gap: 10 }}>
          {!msgs.length && live.data ? <Small style={{ textAlign: 'center' }}>Nessun messaggio. Prima dellâ€™accettazione numeri ed email vengono nascosti.</Small> : null}
          {msgs.map((m) => <Bubble key={m.id} m={m} mine={m.fromId === me?.id} onAnswer={task?.role === 'owner' ? answer : undefined} />)}
        </ScrollView>

        <View style={{ padding: 12, gap: 8, borderTopWidth: 1, borderColor: C.line, backgroundColor: C.white }}>
          {canRequest ? (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {(['text', 'budget_request', 'substitution'] as const).map((k) => (
                <Pressable key={k} onPress={() => setMode(k)} accessibilityRole="radio" accessibilityState={{ selected: mode === k }}
                  style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 99, backgroundColor: mode === k ? C.brand : C.field }}>
                  <Text style={{ color: mode === k ? C.white : C.ink, fontWeight: '600', fontSize: 13 }}>{k === 'text' ? 'Messaggio' : k === 'budget_request' ? 'Aumento budget' : 'Sostituzione'}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          {mode === 'budget_request' ? <Field label="Aumento del budget prodotti (â‚¬)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="es. 5" /> : null}
          <View style={[s.row, { gap: 8 }]}>
            {mode === 'text' ? (
              <Pressable accessibilityRole="button" accessibilityLabel="Invia una foto" onPress={photo} style={[s.round, { backgroundColor: C.field }]}>
                <Text style={{ fontSize: 18 }}>ðŸ“·</Text>
              </Pressable>
            ) : null}
            <TextInput value={text} onChangeText={setText} placeholder={mode === 'substitution' ? 'es. Manca il latte intero: prendo il parzialmente scremato?' : mode === 'budget_request' ? 'Motivo (facoltativo)' : 'Scrivi un messaggio'}
              placeholderTextColor="#8b9893" multiline accessibilityLabel="Messaggio"
              style={[s.input, { flex: 1, minHeight: 44, maxHeight: 120, paddingTop: 11 }]} />
            <Button label="Invia" busy={busy} disabled={mode === 'text' && !text.trim()} onPress={() => send()} style={{ minHeight: 44 }} />
          </View>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Bubble({ m, mine, onAnswer }: { m: MessageView; mine: boolean; onAnswer?: (m: MessageView, approve: boolean) => void }) {
  const request = m.kind === 'budget_request' || m.kind === 'substitution';
  return (
    <View style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '85%', gap: 4 }}>
      <View style={{ padding: 12, borderRadius: 16, backgroundColor: request ? C.accentSoft : mine ? C.brand : C.white, borderWidth: request || !mine ? 1 : 0, borderColor: request ? C.accent : C.line, gap: 6 }}>
        {request ? (
          <Text style={{ fontWeight: '800', color: C.ink }}>
            {m.kind === 'budget_request' ? `Richiesta: +${euro(m.amountCents ?? 0)} di budget prodotti` : 'Proposta di sostituzione'}
          </Text>
        ) : null}
        {m.imageUrl ? <Image source={{ uri: mediaUrl(m.imageUrl)! }} style={{ width: 220, height: 220, borderRadius: 10 }} accessibilityLabel="Foto inviata in chat" /> : null}
        {m.text ? <Text style={{ fontSize: 16, lineHeight: 22, color: mine && !request ? C.white : C.ink }}>{m.text}</Text> : null}
        {request ? (
          m.answer ? <Text style={{ fontWeight: '700', color: m.answer === 'approved' ? C.brand : C.red }}>{m.answer === 'approved' ? 'Approvata' : 'Rifiutata'}</Text>
            : onAnswer ? (
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Button label="Rifiuta" variant="danger" style={{ flex: 1, minHeight: 40 }} onPress={() => onAnswer(m, false)} />
                <Button label="Approva" style={{ flex: 1, minHeight: 40 }} onPress={() => onAnswer(m, true)} />
              </View>
            ) : <Small>In attesa di risposta</Small>
        ) : null}
      </View>
      <Small style={{ alignSelf: mine ? 'flex-end' : 'flex-start' }}>{when(m.createdAt)}</Small>
    </View>
  );
}
