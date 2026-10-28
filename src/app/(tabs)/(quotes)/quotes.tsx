import { useRouter } from 'expo-router';
import { RefreshControl, ScrollView, StyleSheet } from 'react-native';

import { QuoteListPanel } from '@/components/quote-list';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useAllQuotes } from '@/hooks/use-all-quotes';
import { useTheme } from '@/hooks/use-theme';

// Quotes tab — the full history of saved quotes, newest first (Home shows only
// the five most recent). The "Quotes" large title is the native navigation bar
// (see `(quotes)/_layout.tsx`). Same list, rows and states as Home via
// `QuoteListPanel`; the list just isn't capped. Pull down to refetch.
export default function QuotesScreen() {
  const router = useRouter();
  const theme = useTheme();
  const quotesQuery = useAllQuotes();
  const quotes = quotesQuery.data ?? [];

  return (
    // Root scroll view with automatic insets: the large title collapses on
    // scroll, and the tab bar's inset is applied once (by the system).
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
      <QuoteListPanel
        quotes={quotes}
        isLoading={quotesQuery.isLoading}
        isError={quotesQuery.isError}
        error={quotesQuery.error}
        onRetry={() => quotesQuery.refetch()}
        retrying={quotesQuery.isRefetching}
        loadingLabel="Loading your quotes"
        errorTitle="Couldn't load your quotes"
        emptyMessage="Every quote you save will be listed here."
        onStart={() => router.push('/new-quote')}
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
    paddingTop: Spacing.two,
    paddingBottom: Spacing.five,
  },
});
