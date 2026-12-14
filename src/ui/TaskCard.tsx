import { Text, View } from 'react-native';
import { router } from 'expo-router';
import type { TaskSummary } from '@shared/types';
import { C, Card, Chip, RatingText, Small, StatusChip, s } from '@/ui/kit';
import { categoryLabel, euro, fromNow, when } from '@/ui/format';

/** A task in a list: category, title, fee and deadline. `side` decides what matters most. */
export function TaskCard({ t, side }: { t: TaskSummary; side: 'board' | 'user' | 'runner' }) {
  const active = t.status === 'open';
  return (
    <Card onPress={() => router.push(`/task/${t.id}`)}>
      <View style={[s.row, { justifyContent: 'space-between' }]}>
        <Chip label={categoryLabel(t.category)} color={C.body} bg={C.field} />
        {side === 'board' ? <Small>{fromNow(t.deadline)}</Small> : <StatusChip status={t.status} />}
      </View>
      <Text style={s.h2} numberOfLines={2}>{t.title}</Text>
      <View style={[s.row, { justifyContent: 'space-between' }]}>
        <Text style={{ fontSize: 15, fontWeight: '700', color: C.brand }}>
          {t.feeCents !== null ? euro(t.feeCents) : `fino a ${euro(t.maxFeeCents)}`}
        </Text>
        <Small>
          {side === 'board'
            ? `${t.owner.name} · `
            : ''}
          {active ? `${t.offerCount} offert${t.offerCount === 1 ? 'a' : 'e'} · entro ${when(t.deadline)}` : `entro ${when(t.deadline)}`}
        </Small>
      </View>
      {side === 'board' ? <View style={s.row}><RatingText r={t.owner.asUser} style={{ fontSize: 13 }} />{t.instantAccept ? <Chip label="Accetta subito" color={C.accent} bg={C.accentSoft} /> : null}{t.role === 'candidate' ? <Chip label="Ti sei candidato" /> : null}</View> : null}
    </Card>
  );
}
