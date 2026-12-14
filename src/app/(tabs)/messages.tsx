import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '@/api/client';
import { useLive } from '@/ui/hooks';
import { C, Card, Empty, ErrorText, Small, Title, s } from '@/ui/kit';
import { when } from '@/ui/format';

/** Every conversation, one per task and person, latest first. */
export default function Messages() {
  const list = useLive(() => api.chats(), 6000);
  const threads = list.data?.threads ?? [];
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.panel }} edges={['top']}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 12 }} refreshControl={<RefreshControl refreshing={false} onRefresh={list.reload} />}>
        <Title>Messaggi</Title>
        <ErrorText>{list.error}</ErrorText>
        {list.data && !threads.length ? <Empty title="Nessun messaggio" body="Le chat con runner e utenti dei tuoi task compaiono qui." /> : null}
        {threads.map((t) => (
          <Card key={`${t.taskId}-${t.other.id}`} onPress={() => router.push(`/chat/${t.taskId}/${t.other.id}`)}>
            <View style={[s.row, { justifyContent: 'space-between' }]}>
              <Text style={{ fontSize: 16, fontWeight: '700', color: C.ink, flex: 1 }} numberOfLines={1}>{t.other.name}</Text>
              <Small>{when(t.last.createdAt)}</Small>
            </View>
            <Small numberOfLines={1}>{t.taskTitle}</Small>
            <View style={[s.row, { justifyContent: 'space-between' }]}>
              <Text numberOfLines={1} style={{ flex: 1, color: t.unread ? C.ink : C.mute, fontWeight: t.unread ? '700' : '400' }}>
                {t.last.kind === 'budget_request' ? 'Richiesta di aumento budget' : t.last.kind === 'substitution' ? 'Proposta di sostituzione' : t.last.text ?? 'Foto'}
              </Text>
              {t.unread ? <View style={{ minWidth: 22, height: 22, borderRadius: 11, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 }}><Text style={{ color: C.white, fontWeight: '800', fontSize: 12 }}>{t.unread}</Text></View> : null}
            </View>
          </Card>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}
