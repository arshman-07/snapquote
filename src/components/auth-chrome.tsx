import { Link, type Href } from 'expo-router';
import { type ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { MinTouchTarget, Spacing } from '@/constants/theme';

// Shared chrome for the login and sign-up screens, so the two stay identical:
// the page scaffold, the app name, the large title block and the cross-link.

/**
 * Page scaffold for an auth form. The ScrollView lets the form scroll at large
 * text sizes and on short phones, and the KeyboardAvoidingView keeps the
 * focused field above the keyboard on iOS. Content is centred vertically when
 * there's room to spare, and capped in width on tablets / web.
 */
export function AuthScaffold({ children }: { children: ReactNode }) {
  return (
    <ThemedView style={styles.container}>
      <SafeAreaView style={styles.container}>
        <KeyboardAvoidingView
          style={styles.container}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView
            contentContainerStyle={styles.content}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </ThemedView>
  );
}

/** The app name as plain text — no badge, no LED. Wraps like any other text. */
export function AppName() {
  return (
    <ThemedText type="bodyBold" themeColor="muted">
      SnapQuote
    </ThemedText>
  );
}

/**
 * The screen's large title and a one-line subtitle. The title is marked as a
 * header so VoiceOver's rotor can jump to it.
 */
export function AuthHeader({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <View style={styles.header}>
      <ThemedText type="display" accessibilityRole="header">
        {title}
      </ThemedText>
      <ThemedText themeColor="body">{subtitle}</ThemedText>
    </View>
  );
}

/**
 * "Don't have an account yet? Sign up" — the cross-link between the two auth
 * screens. The whole line is one ≥44pt link, so VoiceOver reads the prompt
 * together with the action instead of a bare "Sign up". Pressing dims it (an
 * opacity change, never the accent colour).
 */
export function AuthSwitchLink({
  prompt,
  action,
  href,
}: {
  prompt: string;
  action: string;
  href: Href;
}) {
  return (
    <Link href={href} asChild>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`${prompt} ${action}`}
        style={({ pressed }) => [styles.switchLink, pressed && styles.pressed]}>
        {/* Nested text so the line wraps as one sentence at large sizes. */}
        <ThemedText themeColor="body" style={styles.switchText}>
          {prompt}{' '}
          <ThemedText type="link">{action}</ThemedText>
        </ThemedText>
      </Pressable>
    </Link>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.five,
    gap: Spacing.four,
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
  },
  header: {
    gap: Spacing.one,
  },
  switchLink: {
    minHeight: MinTouchTarget,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: Spacing.two,
  },
  switchText: {
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.6,
  },
});
