import { useState } from 'react';
import { RefreshControl, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '@/api/client';
import { useApp } from '@/state/AppState';
import { useLive } from '@/ui/hooks';
import { C, Empty, ErrorText, Pills, Title } from '@/ui/kit';
import { TaskCard } from '@/ui/TaskCard';

/** My tasks, as the one who asks or as the runner. */
export default function MyTasks() {
  const { me } = useApp();
  const [as, setAs] = useState<'user' | 'runner'>('user');
  const list = useLive(() => api.myTasks(as), 8000);
  const tasks = list.data?.tasks ?? [];

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.panel }} edges={['top']}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 14 }} refreshControl={<RefreshControl refreshing={false} onRefresh={list.reload} />}>
        <Title>I miei task</Title>
        {me?.runnerActive ? (
          <Pills label="Ruolo" value={as} onChange={(v) => { setAs(v); list.setData(null); }} options={[{ id: 'user', label: 'Come user' }, { id: 'runner', label: 'Come runner' }]} />
        ) : null}
        <ErrorText>{list.error}</ErrorText>
        {list.data && !tasks.length ? (
          <Empty title={as === 'user' ? 'Nessun task pubblicato' : 'Nessuna candidatura'} body={as === 'user' ? 'Pubblica il primo dalla Home.' : 'Candidati a un task dalla Home.'} />
        ) : null}
        {tasks.map((t) => <TaskCard key={t.id} t={t} side={as} />)}
      </ScrollView>
    </SafeAreaView>
  );
}
