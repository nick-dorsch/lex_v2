import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import type { DictionaryEntry, DictionaryResult } from '@/dictionary';
import { colors, fonts, space, type } from '@/theme';

import type { HintState, Reply } from './useReader';

const MAX_SENSES = 6;

/** Body of the word card: dictionary entry first, then the hint in context. */
export function HintBody({ hint }: { hint: HintState }) {
  return (
    <>
      <DictionaryBody dictionary={hint.dictionary} installed={hint.dictionaryInstalled} />

      <View style={styles.divider} />

      <Text style={styles.label}>In this sentence</Text>
      {hint.text ? <Text style={styles.hint}>{hint.text}</Text> : null}
      <ReplyStatus reply={hint} />
    </>
  );
}

/** Goes under a reply's text: that it is on its way, or what went wrong. */
export function ReplyStatus({ reply }: { reply: Reply }) {
  return (
    <>
      {reply.loading && !reply.text && (
        <View style={styles.loading}>
          <ActivityIndicator size="small" color={colors.gold} />
          <Text style={styles.subtle}>Thinking…</Text>
        </View>
      )}
      {reply.error && <Text style={[styles.subtle, reply.text ? { marginTop: space.sm } : null]}>{reply.error}</Text>}
    </>
  );
}

/** A word's dictionary entries. `undefined` while looking up; `null` if there is nothing to show. */
export function DictionaryBody({ dictionary, installed }: { dictionary: DictionaryResult | null | undefined; installed: boolean }) {
  if (dictionary === undefined) return null;
  if (dictionary === null) {
    return <Text style={styles.subtle}>{installed ? 'No dictionary entry.' : 'Dictionary not installed. Add it from the library screen.'}</Text>;
  }
  return (
    <View style={styles.entries}>
      {dictionary.entries.map((entry, i) => (
        <Entry key={`e${i}`} entry={entry} />
      ))}
      {dictionary.formOf.map((form, i) => (
        <View key={`f${i}`} style={styles.form}>
          <Text style={styles.description}>{form.descriptions.join('; ')}</Text>
          {form.entries.map((entry, j) => (
            <Entry key={j} entry={entry} />
          ))}
        </View>
      ))}
    </View>
  );
}

function Entry({ entry }: { entry: DictionaryEntry }) {
  return (
    <View style={styles.entry}>
      <Text style={styles.headword}>
        {entry.headword}
        <Text style={styles.pos}>
          {'  '}
          {[entry.pos, entry.gender].filter(Boolean).join(' · ')}
        </Text>
      </Text>
      {entry.senses.slice(0, MAX_SENSES).map((sense, i) => (
        <Text key={i} style={styles.gloss}>
          <Text style={styles.number}>{i + 1}. </Text>
          {sense.tags?.length ? <Text style={styles.tags}>({sense.tags.join(', ')}) </Text> : null}
          {sense.gloss}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  label: { ...type.label, marginBottom: space.sm },
  entries: { gap: space.md },
  entry: { gap: 2 },
  form: { gap: space.xs },
  headword: { fontFamily: fonts.bold, fontSize: 17, lineHeight: 26, color: colors.text },
  pos: { fontFamily: fonts.italic, fontSize: 13, color: colors.textSubtle },
  description: { fontFamily: fonts.italic, fontSize: 13, lineHeight: 20, color: colors.goldSoft },
  gloss: { ...type.body, fontSize: 15, lineHeight: 24, color: colors.textMuted },
  number: { color: colors.textSubtle },
  tags: { fontFamily: fonts.italic, color: colors.textSubtle },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.borderStrong, marginVertical: space.md },
  hint: { ...type.body, fontSize: 16, lineHeight: 26 },
  loading: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  subtle: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 20, color: colors.textSubtle },
});
