import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native';
import { errorText } from '@/api/client';
import { C, Small, s } from '@/ui/kit';

type Props<T> = {
  label: string;
  value: string;
  onChangeText: (t: string) => void;
  /** Called a moment after the person stops typing, with at least 2 characters. */
  search: (q: string) => Promise<T[]>;
  describe: (item: T) => { title: string; subtitle?: string };
  /** A suggestion was tapped. Return text to keep searching with it (a street still without its number). */
  onPick: (item: T) => string | void;
  /** Shown with a tick: the value is one picked from the suggestions. */
  picked?: boolean;
  placeholder?: string;
  hint?: string;
  /** Shown when a search finds nothing. */
  emptyHint?: string;
  disabled?: boolean;
  onError?: (message: string) => void;
};

/**
 * A text field with suggestions under it while typing. The list sits in the page's flow, not floating
 * over it, so it scrolls with the form and works the same on iOS and Android.
 */
export function Autocomplete<T>({ label, value, onChangeText, search, describe, onPick, picked, placeholder, hint, emptyHint, disabled, onError }: Props<T>) {
  const [results, setResults] = useState<T[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Only the latest search may show its answer: an earlier, slower one is dropped.
  const seq = useRef(0);

  useEffect(() => () => clearTimeout(timer.current), []);

  const run = (q: string) => {
    clearTimeout(timer.current);
    const id = ++seq.current;
    if (q.trim().length < 2) {
      setResults([]);
      setLoading(false);
      setSearched(false);
      return;
    }
    setLoading(true);
    timer.current = setTimeout(async () => {
      try {
        const r = await search(q.trim());
        if (id !== seq.current) return;
        setResults(r);
        setError('');
      } catch (e) {
        if (id !== seq.current) return;
        setResults([]);
        setError(errorText(e));
        onError?.(errorText(e));
      }
      setSearched(true);
      setLoading(false);
    }, 300);
  };

  const pick = (item: T) => {
    seq.current++;
    clearTimeout(timer.current);
    setResults([]);
    setSearched(false);
    setLoading(false);
    const next = onPick(item);
    if (typeof next === 'string') {
      run(next);
      input.current?.focus();
    }
  };

  return (
    <View style={{ gap: 6 }}>
      <Text style={s.label}>{label}</Text>
      <View>
        <TextInput ref={input} value={value} editable={!disabled} placeholder={placeholder} placeholderTextColor="#8b9893" accessibilityLabel={label}
          autoCorrect={false} autoComplete="off" onChangeText={(t) => { onChangeText(t); run(t); }}
          style={[s.input, { paddingRight: 40 }, picked ? { borderColor: C.brand } : null, disabled ? { backgroundColor: C.field } : null]} />
        <View style={{ position: 'absolute', right: 14, top: 0, bottom: 0, justifyContent: 'center' }} pointerEvents="none">
          {loading ? <ActivityIndicator color={C.brand} /> : picked ? <Text style={{ color: C.brand, fontSize: 18, fontWeight: '800' }} accessibilityLabel="Scelto dai suggerimenti">✓</Text> : null}
        </View>
      </View>
      {results.length ? (
        <View accessibilityRole="list" style={{ borderWidth: 1, borderColor: C.line, borderRadius: 12, backgroundColor: C.white, overflow: 'hidden' }}>
          {results.map((r, i) => {
            const d = describe(r);
            return (
              <Pressable key={i} accessibilityRole="button" accessibilityLabel={[d.title, d.subtitle].filter(Boolean).join(', ')} onPress={() => pick(r)}
                style={({ pressed }) => ({ paddingHorizontal: 14, paddingVertical: 10, gap: 2, borderTopWidth: i ? 1 : 0, borderColor: C.line, backgroundColor: pressed ? C.brandSoft : C.white })}>
                <Text style={{ fontSize: 15, fontWeight: '600', color: C.ink }}>{d.title}</Text>
                {d.subtitle ? <Small numberOfLines={1}>{d.subtitle}</Small> : null}
              </Pressable>
            );
          })}
        </View>
      ) : null}
      {error ? <Small style={{ color: C.red }}>{error}</Small>
        : searched && !loading && !results.length && emptyHint ? <Small>{emptyHint}</Small>
          : hint ? <Small>{hint}</Small> : null}
    </View>
  );
}
