import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { api, errorText } from '@/api/client';
import { useLive } from '@/ui/hooks';
import { Button, C, ErrorText, Field, Header, P, Screen, Small } from '@/ui/kit';

/** Blind review: the other party sees it only after writing theirs, or after 7 days (spec). */
export default function Review() {
  const { taskId } = useLocalSearchParams<{ taskId: string }>();
  const live = useLive(() => api.task(taskId).then((r) => r.task));
  const [stars, setStars] = useState(0);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const t = live.data;
  const other = t ? (t.role === 'owner' ? t.runner?.name : t.owner.name) : '';

  const submit = async () => {
    setErr('');
    setBusy(true);
    try {
      await api.review(taskId, stars, text.trim());
      router.back();
    } catch (e) {
      setErr(errorText(e));
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Header title="Recensione" />
      <P>Come è andata con {other}?</P>
      <View accessibilityRole="radiogroup" accessibilityLabel="Voto" style={{ flexDirection: 'row', gap: 8, justifyContent: 'center', paddingVertical: 8 }}>
        {[1, 2, 3, 4, 5].map((n) => (
          <Pressable key={n} accessibilityRole="radio" accessibilityLabel={`${n} stelle`} accessibilityState={{ selected: stars === n }} onPress={() => setStars(n)} hitSlop={6}>
            <Text style={{ fontSize: 42, color: n <= stars ? C.accent : C.line }}>★</Text>
          </Pressable>
        ))}
      </View>
      <Field label="Racconta (facoltativo)" value={text} onChangeText={setText} multiline maxLength={500} />
      <Small>La recensione non si può modificare. {other} la vedrà solo dopo aver lasciato la sua, o tra 7 giorni.</Small>
      <ErrorText>{err}</ErrorText>
      <Button label="Pubblica recensione" disabled={!stars} busy={busy} onPress={submit} />
    </Screen>
  );
}
