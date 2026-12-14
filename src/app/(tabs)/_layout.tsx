import { Text, type ColorValue } from 'react-native';
import { Redirect, Tabs } from 'expo-router';
import { useApp } from '@/state/AppState';
import { C } from '@/ui/kit';

const icon = (glyph: string) => function TabIcon({ color }: { color: ColorValue }) {
  return <Text style={{ color, fontSize: 20 }}>{glyph}</Text>;
};

/** Home, I miei task, Messaggi, Profilo (spec, Schermate). */
export default function TabsLayout() {
  const { me } = useApp();
  if (!me) return <Redirect href="/login" />;
  return (
    <Tabs screenOptions={{ headerShown: false, tabBarActiveTintColor: C.brand, tabBarInactiveTintColor: C.mute, tabBarLabelStyle: { fontSize: 12, fontWeight: '600' } }}>
      <Tabs.Screen name="home" options={{ title: 'Home', tabBarIcon: icon('⌂') }} />
      <Tabs.Screen name="tasks" options={{ title: 'I miei task', tabBarIcon: icon('☰') }} />
      <Tabs.Screen name="messages" options={{ title: 'Messaggi', tabBarIcon: icon('✉') }} />
      <Tabs.Screen name="profile" options={{ title: 'Profilo', tabBarIcon: icon('☺') }} />
    </Tabs>
  );
}
