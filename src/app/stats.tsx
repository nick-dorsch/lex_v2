import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { LEARNING_LANGUAGE } from '@/core/language';
import { getDb } from '@/services/db';
import { BarChart } from '@/stats/BarChart';
import { dayStart, shortDate, weekday, type Day } from '@/stats/days';
import { getStats, STREAK_MINIMUM, type Stats } from '@/stats/store';
import { colors, fonts, space, type } from '@/theme';
import { Button, Notice } from '@/ui/controls';
import { Divider, SettingsScreen } from '@/ui/SettingsScreen';

export default function StatsScreen() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    getDb()
      .then((db) => getStats(db, LEARNING_LANGUAGE))
      .then(
        (s) => live && setStats(s),
        () => live && setFailed(true),
      );
    return () => {
      live = false;
    };
  }, []);

  return (
    <SettingsScreen title="Your reading">
      {failed ? (
        <Notice tone="error">Your reading stats could not be loaded.</Notice>
      ) : !stats ? (
        <ActivityIndicator color={colors.gold} style={styles.loading} />
      ) : stats.totals.sentences + stats.totals.known + stats.totals.learning === 0 ? (
        <View style={styles.empty}>
          <Text style={[type.heading, styles.center]}>Nothing read yet</Text>
          <Text style={[type.muted, styles.center]}>
            Open a book and swipe through a few sentences. What you read and the words you learn are counted here.
          </Text>
          <Button label="Back to the library" variant="secondary" onPress={() => router.back()} />
        </View>
      ) : (
        <Loaded stats={stats} />
      )}
    </SettingsScreen>
  );
}

function Loaded({ stats }: { stats: Stats }) {
  const { today, streak, longestStreak, totals } = stats;
  const last = stats.days.length - 1;
  const lastWeek = stats.weeks.length - 1;
  const weekLabel = (week: Day, i: number) => (i === lastWeek ? 'This week' : `Week of ${shortDate(week)}`);
  const words = (kind: 'known' | 'learning') =>
    stats.weeks.map((w, i) => ({
      key: w.week,
      value: w[kind],
      tick: shortDate(w.week),
      label: weekLabel(w.week, i),
      tracked: w.tracked,
    }));

  return (
    <>
      <View style={styles.figures}>
        <Figure value={today} label={today === 1 ? 'sentence today' : 'sentences today'} />
        <Figure value={streak} label={streak === 1 ? 'day in a row' : 'days in a row'} />
      </View>
      <Text style={type.muted}>{streakNote(today, streak)}</Text>

      <BarChart
        title="Sentences read"
        bars={stats.days.map((d, i) => ({
          key: d.day,
          value: d.sentences,
          tick: String(dayStart(d.day).getDate()),
          label: i === last ? 'Today' : `${weekday(d.day).slice(0, 3)} ${shortDate(d.day)}`,
          tracked: d.tracked,
        }))}
      />

      <Divider />
      <Text style={type.heading}>Words by week</Text>
      <BarChart title="Became known" bars={words('known')} />
      <BarChart title="Added to learning" bars={words('learning')} />

      <Divider />
      <Text style={type.heading}>In all</Text>
      <View>
        <Total label="Words known" value={totals.known} />
        <Total label="Words being learned" value={totals.learning} />
        <Total label={`Sentences read since ${shortDate(stats.since)} ${dayStart(stats.since).getFullYear()}`} value={totals.sentences} />
        <Total label="Longest streak, in days" value={longestStreak} />
      </View>
      <Text style={type.muted}>
        A sentence counts the first time you swipe past it. The charts begin on {shortDate(stats.since)}, when counting started.
      </Text>
    </>
  );
}

function streakNote(today: number, streak: number): string {
  if (today >= STREAK_MINIMUM) return 'Today counts towards your streak.';
  const left = STREAK_MINIMUM - today;
  return `Read ${left} more ${left === 1 ? 'sentence' : 'sentences'} today to ${streak > 0 ? 'keep your streak going' : 'start a streak'}.`;
}

function Figure({ value, label }: { value: number; label: string }) {
  return (
    <View style={{ flex: 1 }}>
      <Text style={styles.figure}>{grouped(value)}</Text>
      <Text style={type.muted}>{label}</Text>
    </View>
  );
}

function Total({ label, value }: { label: string; value: number }) {
  return (
    <View style={styles.total}>
      <Text style={[type.body, { flex: 1 }]}>{label}</Text>
      <Text style={styles.totalValue}>{grouped(value)}</Text>
    </View>
  );
}

/** 18,204 */
const grouped = (n: number) => String(n).replace(/\B(?=(\d{3})+$)/g, ',');

const styles = StyleSheet.create({
  loading: { marginTop: space.xxl },
  empty: { alignItems: 'center', gap: space.lg, paddingHorizontal: space.lg, paddingTop: space.xxl * 2 },
  center: { textAlign: 'center' },
  figures: { flexDirection: 'row', gap: space.lg },
  figure: { fontFamily: fonts.bold, fontSize: 44, lineHeight: 60, color: colors.goldSoft },
  total: { flexDirection: 'row', alignItems: 'baseline', gap: space.md, paddingVertical: space.xs + 2 },
  totalValue: { fontFamily: fonts.bold, fontSize: 15, color: colors.text },
});
