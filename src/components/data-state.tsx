import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { Button } from '@/components/button';
import { Badge } from '@/components/led';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

// The shared loading / empty / error / offline states for any screen or
// section that shows fetched data, so every one of them reads the same way.
// Each is a small centred block meant to sit where the content would be.

/** A spinner with a spoken (and visible) description of what's loading. */
export function LoadingState({ label }: { label: string }) {
  const theme = useTheme();

  return (
    <View style={styles.block} accessible accessibilityLabel={label} accessibilityRole="progressbar">
      <ActivityIndicator color={theme.muted} />
      <ThemedText type="caption" themeColor="muted" style={styles.center}>
        {label}
      </ThemedText>
    </View>
  );
}

/** Nothing here yet — always with a way forward when there is one. */
export function EmptyState({
  title,
  message,
  actionLabel,
  onAction,
}: {
  title: string;
  message?: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <View style={styles.block}>
      <ThemedText type="bodyBold" style={styles.center}>
        {title}
      </ThemedText>
      {message ? (
        <ThemedText type="caption" style={styles.center}>
          {message}
        </ThemedText>
      ) : null}
      {actionLabel && onAction ? (
        <Button variant="secondary" label={actionLabel} onPress={onAction} />
      ) : null}
    </View>
  );
}

/**
 * A failed load with a Retry button. `offline` (see `isNetworkError`) adds a
 * neutral "Offline" badge and connection-specific wording, so a dropped
 * connection never looks like a broken app.
 */
export function ErrorState({
  title,
  message,
  offline,
  onRetry,
  retrying,
}: {
  title: string;
  message?: string;
  offline?: boolean;
  onRetry: () => void;
  retrying?: boolean;
}) {
  return (
    <View style={styles.block}>
      {offline && <Badge label="Offline" />}
      <ThemedText type="bodyBold" style={styles.center}>
        {title}
      </ThemedText>
      <ThemedText type="caption" style={styles.center}>
        {message ??
          (offline
            ? "Can't reach the server. Check your connection, then try again."
            : 'Something went wrong on our side. Try again in a moment.')}
      </ThemedText>
      <Button variant="secondary" label="Retry" onPress={onRetry} loading={retrying} />
    </View>
  );
}

const styles = StyleSheet.create({
  block: {
    alignItems: 'center',
    gap: Spacing.two,
    paddingVertical: Spacing.four,
  },
  center: {
    textAlign: 'center',
  },
});
