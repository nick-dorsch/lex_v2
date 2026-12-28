import { ChevronRight, Cloud, CloudUpload, Layers, Type, type LucideIcon } from 'lucide-react-native';
import { router, type Href } from 'expo-router';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { useBackupStatus } from '@/services/backup';
import { colors, radius, space, type } from '@/theme';
import { Divider, SettingsScreen } from '@/ui/SettingsScreen';

export default function Settings() {
  const backup = useBackupStatus();
  return (
    <SettingsScreen title="Settings">
      <View style={styles.menu}>
        <Row icon={Cloud} title="Connection" detail="Book storage and the key for hints" href="/settings/connection" />
        <Row icon={Type} title="Appearance" detail="Size of the reading text" href="/settings/appearance" />
        <Row icon={Layers} title="Revision" detail="New words each day, export to Anki" href="/settings/revision" />
        <Row
          icon={CloudUpload}
          title="Backup"
          detail={
            backup?.foreign ? 'Paused: there is a backup to restore' : backup?.error ? 'The last backup failed' : 'Save your words and progress to your storage'
          }
          href="/settings/backup"
        />
      </View>

      <Divider />

      <Text style={type.heading}>About</Text>
      <Text style={type.muted}>
        Definitions are from Wiktionary contributors, extracted by Wiktextract (kaikki.org) and adapted for Lex. They are
        available under the Creative Commons Attribution-ShareAlike 4.0 licence.
      </Text>
      <View style={styles.links}>
        <Link label="Wiktionary" url="https://en.wiktionary.org" />
        <Link label="kaikki.org" url="https://kaikki.org" />
        <Link label="CC BY-SA 4.0" url="https://creativecommons.org/licenses/by-sa/4.0/" />
      </View>
    </SettingsScreen>
  );
}

function Row({ icon: Icon, title, detail, href }: { icon: LucideIcon; title: string; detail: string; href: Href }) {
  return (
    <Pressable onPress={() => router.push(href)} android_ripple={{ color: 'rgba(255,255,255,0.08)' }} style={styles.row}>
      <Icon size={22} color={colors.goldSoft} strokeWidth={1.75} />
      <View style={styles.rowText}>
        <Text style={type.body}>{title}</Text>
        <Text style={type.muted}>{detail}</Text>
      </View>
      <ChevronRight size={20} color={colors.textSubtle} />
    </Pressable>
  );
}

function Link({ label, url }: { label: string; url: string }) {
  return (
    <Text style={styles.link} onPress={() => Linking.openURL(url)}>
      {label}
    </Text>
  );
}

const styles = StyleSheet.create({
  menu: { borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.lg, padding: space.lg },
  rowText: { flex: 1 },
  links: { flexDirection: 'row', flexWrap: 'wrap', gap: space.lg },
  link: { ...type.muted, color: colors.goldSoft, textDecorationLine: 'underline' },
});
