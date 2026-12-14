import { useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CATEGORIES } from '@shared/rules';
import { api } from '@/api/client';
import { useApp } from '@/state/AppState';
import { useLive } from '@/ui/hooks';
import { Button, C, Card, Empty, ErrorText, P, Pills, Small, Title } from '@/ui/kit';
import { TaskCard } from '@/ui/TaskCard';

/** "Pubblica un task"; for runners, the board of open tasks in their city. */
export default function Home() {
  const { me } = useApp();
  const [cat, setCat] = useState<string>('all');
  const board = useLive(() => (me?.runnerActive ? api.board(cat === 'all' ? undefined : cat) : Promise.resolve(null)), 8000);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.panel }} edges={['top']}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 14 }} refreshControl={<RefreshControl refreshing={false} onRefresh={board.reload} />}>
        <Title>Ciao {me?.name?.split(' ')[0] ?? ''}</Title>
        <Card style={{ backgroundColor: C.brand, borderColor: C.brand }}>
          <Text style={{ color: C.white, fontSize: 19, fontWeight: '800' }}>Ti serve qualcosa?</Text>
          <Text style={{ color: '#d7efe5', fontSize: 15, lineHeight: 21 }}>Spesa, farmacia, un ritiro: descrivi il task e scegli il compenso massimo.</Text>
          <Button label="Pubblica un task" variant="accent" onPress={() => router.push('/task/new')} />
        </Card>

        {me?.runnerActive ? (
          <>
            <View style={{ gap: 4, marginTop: 6 }}>
              <Text accessibilityRole="header" style={{ fontSize: 21, fontWeight: '800', color: C.ink }}>Task vicini</Text>
              <Small>Task aperti a {board.data?.city ?? me.city}, scadenza più vicina prima.</Small>
            </View>
            <Pills label="Categoria" value={cat} onChange={setCat} options={[{ id: 'all', label: 'Tutti' }, ...CATEGORIES.map((c) => ({ id: c.id as string, label: c.label }))]} />
            <ErrorText>{board.error}</ErrorText>
            {board.data?.tasks.length === 0 ? <Empty title="Nessun task aperto" body="Quando qualcuno in città pubblica un task, lo trovi qui." /> : null}
            {board.data?.tasks.map((t) => <TaskCard key={t.id} t={t} side="board" />)}
          </>
        ) : (
          <Card>
            <Text style={{ fontSize: 17, fontWeight: '700', color: C.ink }}>Vuoi guadagnare facendo commissioni?</Text>
            <P>Diventa runner: vedi i task della tua città e proponi il tuo prezzo.</P>
            <Button label="Diventa runner" variant="outline" onPress={() => router.push('/runner')} />
          </Card>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
