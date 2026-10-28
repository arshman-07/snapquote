import { Stack, useRouter } from 'expo-router';
import { RefreshControl, ScrollView, StyleSheet } from 'react-native';

import { Button, PrimaryButton } from '@/components/button';
import { QuoteListPanel } from '@/components/quote-list';
import { formatDate, quoteLabel } from '@/components/quote-row';
import { Readout, ReadoutText } from '@/components/readout';
import { formatMoney, moneyLabel } from '@/constants/quote';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useAuth } from '@/context/auth';
import { useRecentQuotes } from '@/hooks/use-recent-quotes';
import { useTheme } from '@/hooks/use-theme';

// Home tab — the app's landing screen. The large "SnapQuote" title lives in
// the native navigation bar (see `(home)/_layout.tsx`), with Sign out at its
// trailing edge. Below it: the latest quote's total as the screen's biggest
// figure, the one primary action ("Start a new quote"), then the five most
// recent saved quotes (auto-refreshed on save; pull down to refetch).
//
// The only orange on the screen is the Draft badge on rows.
export default function HomeScreen() {
  const router = useRouter();
  const theme = useTheme();
  const { signOut } = useAuth();
  const quotesQuery = useRecentQuotes();
  const quotes = quotesQuery.data ?? [];
  const latest = quotes[0];

  return (
    // The scroll view is the screen's root and fills it, with automatic insets,
    // so the large title collapses on scroll and content clears both bars.
    <ScrollView
      style={{ backgroundColor: theme.background }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={quotesQuery.isRefetching}
          onRefresh={() => void quotesQuery.refetch()}
        />
      }>
      <Stack.Screen
        options={{
          headerRight: () => (
            <Button variant="plain" label="Sign out" onPress={() => signOut()} />
          ),
        }}
      />

      {/* The latest quote, shown only once there is one. While loading, on an
          error or with no quotes yet, the list section below carries that
          state (one query, so one message and one Retry). */}
      {latest && (
        <Readout>
          {/* Hidden from VoiceOver: the figure speaks "Latest quote, N dollars". */}
          <ReadoutText variant="label" accessibilityElementsHidden importantForAccessibility="no">
            Latest quote
          </ReadoutText>
          <ReadoutText
            variant="figure"
            accessibilityLabel={`Latest quote, ${moneyLabel(latest.grand_total ?? 0)}`}>
            {formatMoney(latest.grand_total ?? 0)}
          </ReadoutText>
          <ReadoutText>
            {quoteLabel(latest)} · {formatDate(latest.date_created)}
          </ReadoutText>
        </Readout>
      )}

      <PrimaryButton label="Start a new quote" onPress={() => router.push('/new-quote')} />

      <QuoteListPanel
        title="Recent quotes"
        quotes={quotes}
        isLoading={quotesQuery.isLoading}
        isError={quotesQuery.isError}
        error={quotesQuery.error}
        onRetry={() => quotesQuery.refetch()}
        retrying={quotesQuery.isRefetching}
        loadingLabel="Loading recent quotes"
        errorTitle="Couldn't load recent quotes"
        // "Start a new quote" is right above, so the empty state doesn't repeat it.
        emptyMessage="Quotes you save will show up here."
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.three,
    paddingBottom: Spacing.five,
    gap: Spacing.four,
  },
});
