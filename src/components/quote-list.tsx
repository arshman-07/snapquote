import { useRouter } from 'expo-router';
import { Fragment, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';

import { Button } from '@/components/button';
import { EmptyState, ErrorState, LoadingState } from '@/components/data-state';
import { Divider } from '@/components/divider';
import { Badge } from '@/components/led';
import { Section } from '@/components/panel';
import { QuoteActionsDialog } from '@/components/quote-actions-dialog';
import { QuoteRow, quoteLabel } from '@/components/quote-row';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { type RecentQuote } from '@/hooks/use-recent-quotes';
import { useDeleteQuote } from '@/hooks/use-delete-quote';
import { useUpdateQuote } from '@/hooks/use-update-quote';
import { isNetworkError } from '@/lib/query-state';

// Hairline-separated list of saved quotes, with tap-to-open actions and
// swipe-to-delete. Shared by Home (5 newest) and the Quotes tab (all of them)
// so the row treatment and the action flow can't drift apart between the two.
//
// Owns the rename and delete mutations plus sheet state; the sheet itself is
// presentational.
export function QuoteList({ quotes }: { quotes: RecentQuote[] }) {
  const [target, setTarget] = useState<RecentQuote | null>(null);
  const updateQuote = useUpdateQuote();
  const deleteQuote = useDeleteQuote();
  const router = useRouter();

  function close() {
    setTarget(null);
    // Clear a previous failure so reopening doesn't show a stale error.
    updateQuote.reset();
    deleteQuote.reset();
  }

  function submit(name: string) {
    if (!target) return;
    updateQuote.mutate(
      { id: target.id, customerName: name },
      // Only dismiss on success — on failure the sheet stays open with the
      // typed name intact so the user can retry rather than lose it.
      { onSuccess: close },
    );
  }

  // Hand off to the wizard, which hydrates itself from the id. Dismiss the
  // sheet first so returning from the flow doesn't land back on it.
  function edit() {
    const id = target?.id;
    close();
    if (id !== undefined) router.push(`/new-quote?id=${id}`);
  }

  // Deletion is unrecoverable — there's no trash and no undo — so it always
  // goes through a destructive confirm naming the quote, never a bare tap.
  // Every delete path (the actions sheet, a row swipe, the VoiceOver "Delete"
  // action) comes through here with the quote it's about.
  function confirmDelete(quote: RecentQuote) {
    const { id } = quote;
    const name = quoteLabel(quote);

    Alert.alert(`Delete “${name}”?`, 'This also removes its line items. It cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () =>
          deleteQuote.mutate(id, {
            onSuccess: close,
            onError: () =>
              Alert.alert(
                "Couldn't delete that quote",
                'Check your connection and try again.',
              ),
          }),
      },
    ]);
  }

  return (
    <View>
      {quotes.map((quote, index) => (
        <Fragment key={quote.id}>
          {index > 0 && <Divider />}
          <QuoteRow
            quote={quote}
            onPress={() => setTarget(quote)}
            onDelete={() => confirmDelete(quote)}
          />
        </Fragment>
      ))}

      <QuoteActionsDialog
        visible={target !== null}
        initialName={target?.customer_name ?? ''}
        label={target ? quoteLabel(target) : ''}
        saving={updateQuote.isPending}
        deleting={deleteQuote.isPending}
        failed={updateQuote.isError}
        onCancel={close}
        onSubmit={submit}
        onEdit={edit}
        onDelete={() => target && confirmDelete(target)}
      />
    </View>
  );
}

/**
 * A saved-quotes list as a page section, with every non-happy state handled
 * in one place so Home and the Quotes tab can't drift apart: a labelled
 * spinner, cached rows kept visible (with an inline notice) when a refresh
 * fails, a full error with Retry when nothing is cached (worded for being offline when the request
 * never reached the server), and an empty state with a way forward.
 *
 * No mock fallback anywhere: fake history with fake totals would mislead, so
 * an error just says so.
 */
export function QuoteListPanel({
  title,
  quotes,
  isLoading,
  isError,
  error,
  onRetry,
  retrying,
  loadingLabel,
  errorTitle,
  emptyMessage,
  onStart,
}: {
  /** Section heading; omit when the navigation bar already names the list. */
  title?: string;
  quotes: RecentQuote[];
  isLoading: boolean;
  isError: boolean;
  /** The query's error, used only to choose offline wording. */
  error: unknown;
  /** Refetch the query. */
  onRetry: () => void;
  retrying: boolean;
  loadingLabel: string;
  errorTitle: string;
  emptyMessage: string;
  /** Offer "Start a new quote" in the empty state (omit when one is already on screen). */
  onStart?: () => void;
}) {
  return (
    <Section title={title}>
      {/* Rows win over the error: a failed refresh keeps the quotes already
          loaded on screen, with a small notice above them. The full error
          state only shows when there is nothing cached to fall back on. */}
      {isLoading ? (
        <LoadingState label={loadingLabel} />
      ) : quotes.length > 0 ? (
        <>
          {isError && (
            <RefreshFailed offline={isNetworkError(error)} onRetry={onRetry} retrying={retrying} />
          )}
          <QuoteList quotes={quotes} />
        </>
      ) : isError ? (
        <ErrorState
          title={errorTitle}
          offline={isNetworkError(error)}
          onRetry={onRetry}
          retrying={retrying}
        />
      ) : (
        <EmptyState
          title="No quotes yet"
          message={emptyMessage}
          actionLabel={onStart ? 'Start a new quote' : undefined}
          onAction={onStart}
        />
      )}
    </Section>
  );
}

// The inline notice for a refresh that failed while older rows are still on
// screen: says the list may be out of date (and why, when offline), with Retry.
// Announced politely so VoiceOver users hear it without losing their place.
function RefreshFailed({
  offline,
  onRetry,
  retrying,
}: {
  offline: boolean;
  onRetry: () => void;
  retrying: boolean;
}) {
  return (
    <View style={styles.notice}>
      {offline && <Badge label="Offline" />}
      <ThemedText
        type="caption"
        accessibilityLiveRegion="polite"
        accessibilityRole="alert"
        style={styles.noticeText}>
        {offline
          ? "Can't reach the server, so this list may be out of date."
          : "Couldn't refresh, so this list may be out of date."}
      </ThemedText>
      <Button variant="plain" label="Retry" onPress={onRetry} loading={retrying} />
    </View>
  );
}

const styles = StyleSheet.create({
  notice: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: Spacing.two,
  },
  noticeText: {
    flexShrink: 1,
    flexGrow: 1,
    flexBasis: 160,
  },
});
