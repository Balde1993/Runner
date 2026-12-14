import { useLocalSearchParams } from 'expo-router';
import { api } from '@/api/client';
import { useLive } from '@/ui/hooks';
import { Empty, ErrorText, H2, Header, Loading, Screen } from '@/ui/kit';
import { ProfileHeader, ReviewItem } from '@/ui/Reviews';

/** Someone's public profile: ratings per role and visible reviews. */
export default function PublicProfile() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const p = useLive(() => api.user(id));
  return (
    <Screen>
      <Header title="Profilo" />
      <ErrorText>{p.error}</ErrorText>
      {!p.data ? <Loading /> : (
        <>
          <ProfileHeader u={p.data.user} />
          <H2>Recensioni</H2>
          {p.data.reviews.length ? p.data.reviews.map((r) => <ReviewItem key={r.id} r={r} />) : <Empty title="Ancora nessuna recensione" />}
        </>
      )}
    </Screen>
  );
}
