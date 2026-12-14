import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type StyleProp, type TextInputProps, type TextStyle, type ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { STATUS_LABEL, type TaskStatus } from '@shared/rules';
import type { Rating } from '@shared/types';

export const C = {
  brand: '#0f7a5a',
  brandSoft: '#e2f4ec',
  accent: '#ff7a1a',
  accentSoft: '#fff1e6',
  red: '#c2321b',
  redSoft: '#fdeceb',
  blue: '#1d5bd8',
  blueSoft: '#e8effd',
  ink: '#13201b',
  body: '#34433d',
  mute: '#5d6b65',
  line: '#dde5e1',
  field: '#f1f5f3',
  panel: '#f5f7f6',
  white: '#ffffff',
};

export function Screen({ children, bg = C.panel, scroll = true, style, edges = ['top', 'bottom'] }: { children: ReactNode; bg?: string; scroll?: boolean; style?: StyleProp<ViewStyle>; edges?: ('top' | 'bottom')[] }) {
  const body = <View style={[{ padding: 20, gap: 14, flexGrow: 1 }, style]}>{children}</View>;
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: bg }} edges={edges}>
      {scroll ? <ScrollView contentContainerStyle={{ flexGrow: 1 }} keyboardShouldPersistTaps="handled">{body}</ScrollView> : body}
    </SafeAreaView>
  );
}

export function Title({ children, style }: { children: ReactNode; style?: StyleProp<TextStyle> }) {
  return <Text accessibilityRole="header" style={[s.title, style]}>{children}</Text>;
}

export function H2({ children, style }: { children: ReactNode; style?: StyleProp<TextStyle> }) {
  return <Text accessibilityRole="header" style={[s.h2, style]}>{children}</Text>;
}

export function P({ children, style }: { children: ReactNode; style?: StyleProp<TextStyle> }) {
  return <Text style={[s.p, style]}>{children}</Text>;
}

export function Small({ children, style, numberOfLines }: { children: ReactNode; style?: StyleProp<TextStyle>; numberOfLines?: number }) {
  return <Text numberOfLines={numberOfLines} style={[s.small, style]}>{children}</Text>;
}

type Variant = 'primary' | 'accent' | 'outline' | 'ghost' | 'danger';
const VARIANTS: Record<Variant, { bg: string; fg: string; border: string }> = {
  primary: { bg: C.brand, fg: C.white, border: C.brand },
  accent: { bg: C.accent, fg: C.white, border: C.accent },
  outline: { bg: C.white, fg: C.ink, border: '#c5d1cb' },
  ghost: { bg: 'transparent', fg: C.brand, border: 'transparent' },
  danger: { bg: C.white, fg: C.red, border: '#f0c4bd' },
};

export function Button({ label, onPress, variant = 'primary', disabled, busy, style }: { label: string; onPress: () => void; variant?: Variant; disabled?: boolean; busy?: boolean; style?: StyleProp<ViewStyle> }) {
  const v = VARIANTS[variant];
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled: !!disabled, busy: !!busy }} disabled={disabled || busy} onPress={onPress}
      style={({ pressed }) => [s.btn, { backgroundColor: v.bg, borderColor: v.border, opacity: disabled ? 0.45 : pressed ? 0.8 : 1 }, style]}>
      {busy ? <ActivityIndicator color={v.fg} /> : <Text style={[s.btnText, { color: v.fg }]}>{label}</Text>}
    </Pressable>
  );
}

export function BackButton() {
  const router = useRouter();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Indietro" hitSlop={8} onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} style={s.round}>
      <Text style={{ fontSize: 24, color: C.ink, marginTop: -3 }}>‹</Text>
    </Pressable>
  );
}

/** A screen's top bar: back button and title. */
export function Header({ title, right }: { title: string; right?: ReactNode }) {
  return (
    <View style={[s.row, { marginBottom: 4 }]}>
      <BackButton />
      <Text accessibilityRole="header" numberOfLines={1} style={[s.h2, { flex: 1 }]}>{title}</Text>
      {right}
    </View>
  );
}

export function Card({ children, style, onPress }: { children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void }) {
  if (onPress) {
    return <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [s.card, { opacity: pressed ? 0.85 : 1 }, style]}>{children}</Pressable>;
  }
  return <View style={[s.card, style]}>{children}</View>;
}

export function Chip({ label, color = C.brand, bg = C.brandSoft }: { label: string; color?: string; bg?: string }) {
  return <View style={[s.chip, { backgroundColor: bg }]}><Text style={{ color, fontWeight: '600', fontSize: 13 }}>{label}</Text></View>;
}

const STATUS_COLOR: Record<TaskStatus, [string, string]> = {
  open: [C.blue, C.blueSoft],
  assigned: [C.accent, C.accentSoft],
  in_progress: [C.accent, C.accentSoft],
  delivered: [C.brand, C.brandSoft],
  disputed: [C.red, C.redSoft],
  completed: [C.brand, C.brandSoft],
  cancelled: [C.mute, C.field],
  expired: [C.mute, C.field],
};
export function StatusChip({ status }: { status: TaskStatus }) {
  const [c, bg] = STATUS_COLOR[status];
  return <Chip label={STATUS_LABEL[status]} color={c} bg={bg} />;
}

/** Selectable pills, one choice. */
export function Pills<T extends string | number>({ options, value, onChange, label }: { options: { id: T; label: string }[]; value: T | null; onChange: (v: T) => void; label: string }) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {options.map((o) => {
        const on = o.id === value;
        return (
          <Pressable key={String(o.id)} accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={() => onChange(o.id)}
            style={[s.pill, on && { backgroundColor: C.brand, borderColor: C.brand }]}>
            <Text style={{ fontWeight: '600', fontSize: 14, color: on ? C.white : C.ink }}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Field({ label, hint, ...props }: TextInputProps & { label: string; hint?: string }) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={s.label}>{label}</Text>
      <TextInput accessibilityLabel={label} placeholderTextColor="#8b9893" {...props}
        style={[s.input, props.multiline && { minHeight: 90, textAlignVertical: 'top', paddingTop: 12 }, props.style]} />
      {hint ? <Small>{hint}</Small> : null}
    </View>
  );
}

export function ErrorText({ children }: { children: ReactNode }) {
  if (!children) return null;
  return <Text accessibilityLiveRegion="polite" style={{ color: C.red, fontWeight: '600' }}>{children}</Text>;
}

/** "★ 4,8 (12)" or "Nuovo". */
export function RatingText({ r, style }: { r: Rating; style?: StyleProp<TextStyle> }) {
  return <Text style={[{ color: C.body, fontWeight: '600' }, style]}>{r.avg === null ? 'Nuovo' : `★ ${String(r.avg).replace('.', ',')} (${r.count})`}</Text>;
}

export function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
      <Text style={[s.p, strong && { fontWeight: '700', color: C.ink }]}>{label}</Text>
      <Text style={[s.p, { fontWeight: strong ? '800' : '600', color: C.ink }]}>{value}</Text>
    </View>
  );
}

export function Empty({ title, body }: { title: string; body?: string }) {
  return (
    <View style={{ alignItems: 'center', padding: 28, gap: 6 }}>
      <Text style={[s.h2, { textAlign: 'center' }]}>{title}</Text>
      {body ? <P style={{ textAlign: 'center', color: C.mute }}>{body}</P> : null}
    </View>
  );
}

export function Loading() {
  return <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 40 }}><ActivityIndicator color={C.brand} size="large" /></View>;
}

export const s = StyleSheet.create({
  title: { fontSize: 28, lineHeight: 33, fontWeight: '800', color: C.ink, letterSpacing: -0.3 },
  h2: { fontSize: 19, lineHeight: 24, fontWeight: '700', color: C.ink },
  p: { fontSize: 16, lineHeight: 23, color: C.body },
  small: { fontSize: 13, lineHeight: 18, color: C.mute },
  label: { fontSize: 14, fontWeight: '600', color: C.ink },
  input: { minHeight: 50, borderWidth: 1, borderColor: '#c5d1cb', borderRadius: 12, paddingHorizontal: 14, fontSize: 16, color: C.ink, backgroundColor: C.white },
  btn: { minHeight: 52, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  btnText: { fontSize: 16, fontWeight: '700' },
  round: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: C.white, borderWidth: 1, borderColor: C.line },
  card: { backgroundColor: C.white, borderRadius: 16, padding: 16, gap: 10, borderWidth: 1, borderColor: C.line },
  chip: { alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 99 },
  pill: { minHeight: 40, paddingHorizontal: 14, borderRadius: 99, borderWidth: 1, borderColor: '#c5d1cb', backgroundColor: C.white, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
});
