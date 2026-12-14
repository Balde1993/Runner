import { Text, View } from 'react-native';
import type { PublicUser, ReviewView } from '@shared/types';
import { C, Card, Chip, RatingText, Small, s } from '@/ui/kit';
import { since, when } from '@/ui/format';

/** A public profile's header: name, city, ratings per role (spec, Profilo pubblico). */
export function ProfileHeader({ u }: { u: PublicUser }) {
  return (
    <Card>
      <View style={s.row}>
        <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: C.brandSoft, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ fontSize: 22, fontWeight: '800', color: C.brand }}>{u.name[0]}</Text>
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={s.h2}>{u.name}</Text>
          <Small>{[u.city, since(u.joinedAt)].filter(Boolean).join(' · ')}</Small>
        </View>
      </View>
      {u.verified ? <Chip label="Identità verificata" /> : null}
      <View style={[s.row, { justifyContent: 'space-between' }]}>
        <View style={{ gap: 2 }}>
          <Small>Come runner</Small>
          <RatingText r={u.asRunner} />
          <Small>{u.asRunner.completed} task completati</Small>
        </View>
        <View style={{ gap: 2, alignItems: 'flex-end' }}>
          <Small>Come user</Small>
          <RatingText r={u.asUser} />
          <Small>{u.asUser.completed} task pubblicati</Small>
        </View>
      </View>
    </Card>
  );
}

export function ReviewItem({ r }: { r: ReviewView }) {
  return (
    <Card>
      <View style={[s.row, { justifyContent: 'space-between' }]}>
        <Text style={{ fontWeight: '700', color: C.ink }}>{'★'.repeat(r.stars)}<Text style={{ color: C.line }}>{'★'.repeat(5 - r.stars)}</Text></Text>
        <Small>{r.role === 'runner' ? 'come runner' : 'come user'} · {when(r.createdAt)}</Small>
      </View>
      {r.text ? <Text style={{ color: C.body, fontSize: 15, lineHeight: 21 }}>{r.text}</Text> : null}
      <Small>— {r.author.name}</Small>
      {r.reply ? <View style={{ padding: 10, borderRadius: 10, backgroundColor: C.field }}><Small>Risposta: {r.reply}</Small></View> : null}
    </Card>
  );
}
