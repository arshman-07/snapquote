import {
  Stack,
  useGlobalSearchParams,
  useNavigation,
  useRouter,
  type NativeStackNavigationOptions,
} from 'expo-router';
import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { TextButton } from '@/components/button';
import { ErrorState, LoadingState } from '@/components/data-state';
import { QuoteBaselineContext, isQuoteDirty } from '@/components/quote-baseline';
import { QuoteCancelButton } from '@/components/quote-step-screen';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { QuoteDraftProvider, useQuoteDraft } from '@/context/quote-draft';
import { useQuote } from '@/hooks/use-quote';
import { useTheme } from '@/hooks/use-theme';
import { draftFromQuote } from '@/lib/quote-payload';
import { isNetworkError } from '@/lib/query-state';

// The multi-step quote wizard. Wrapping the inner Stack in QuoteDraftProvider
// gives every step a shared draft to read from and write to, so data
// accumulates across screens (dimensions → photo → materials → labour →
// summary) without threading params or pulling in a global store.
//
// Entered two ways:
//   /new-quote          — a blank draft (create)
//   /new-quote?id=123   — hydrated from a saved quote (edit)
//
// Screens are auto-registered from the route files in this folder; we only set
// shared options here. Every step gets a standard navigation bar: the flow's
// title, the native Back on steps 2–5, and Cancel (discard) — leading on the
// first step, trailing after it, where Back takes the leading slot.
export default function QuoteLayout() {
  return (
    <QuoteDraftProvider>
      <QuoteFlow />
    </QuoteDraftProvider>
  );
}

// Lives inside the provider so it can seed the draft. Holds the flow behind a
// loading screen until an edited quote is loaded — rendering the steps first
// would briefly show an empty form and let the user start typing into a draft
// that's about to be replaced.
function QuoteFlow() {
  const params = useGlobalSearchParams<{ id?: string }>();
  const { draft, editingId, hydrate } = useQuoteDraft();
  const router = useRouter();
  const theme = useTheme();

  // Latch the id from the entry URL. Later steps (/photo, /materials, …) carry
  // no params, so reading it live would lose it the moment the user advances.
  //
  // Held in state rather than a ref because a ref may not be read or written
  // during render — with `reactCompiler` on, the compiler is free to memoize
  // around one. Setting state during render is the sanctioned alternative:
  // React discards this render and immediately re-runs the component with the
  // new value, before anything is committed. The `editId === null` guard is
  // what stops that from looping, and it preserves the original semantics —
  // latch the id the first time it is seen, on whichever render that happens,
  // rather than only on the first.
  const [editId, setEditId] = useState<number | null>(null);
  const parsedId = params.id ? Number(params.id) : NaN;
  if (editId === null && Number.isFinite(parsedId)) {
    setEditId(parsedId);
  }

  // Remember that the latched quote has been loaded into the draft, once, for
  // good. We can't just compare `editingId` to `editId` for this: leaving the
  // flow ("Save changes", Close/Discard) calls `reset()`, which puts
  // `editingId` back to null while `editId` stays latched. Keyed off
  // `editingId` alone, that would flip the layout back to the spinner —
  // unmounting the steps mid-dismiss — and re-hydrate the old quote into a
  // flow that's closing. Same set-state-during-render pattern as `editId`; the
  // `hydratedId !== editId` guard stops it looping.
  //
  // This never needs clearing: the (quote) group is a screen of the root
  // Stack, and `dismissTo('/')` pops it, so this layout (and its draft
  // provider) unmounts on exit. Every entry — new or edit — mounts fresh.
  const [hydratedId, setHydratedId] = useState<number | null>(null);
  if (editId !== null && editingId === editId && hydratedId !== editId) {
    setHydratedId(editId);
  }

  const quoteQuery = useQuote(editId);

  // Seed the draft from the saved quote exactly once. Guarding on `hydratedId`
  // (not `editingId`) is what keeps a later `reset()` from triggering a reload.
  useEffect(() => {
    const quote = quoteQuery.data;
    if (quote && hydratedId !== quote.id) hydrate(draftFromQuote(quote), quote.id);
  }, [quoteQuery.data, hydratedId, hydrate]);

  const awaitingHydration = editId !== null && hydratedId !== editId;

  // What "unsaved changes" is measured against. Editing: the loaded quote as a
  // draft — the same thing `hydrate` seeded the draft with. Creating: null
  // (measured against the empty draft instead). Derived in render; the
  // latches and the hydrate effect above don't change.
  const baseline = useMemo(
    () => (editId !== null && quoteQuery.data ? draftFromQuote(quoteQuery.data) : null),
    [editId, quoteQuery.data],
  );
  // Nothing can be lost while an edited quote is still loading.
  const dirty = !awaitingHydration && isQuoteDirty(draft, baseline);

  // Block swipe-down dismissal while there are unsaved changes, so they can't
  // be thrown away without the Cancel → Discard confirm. This layout is the
  // `(quote)` screen of the root Stack (which presents it as a modal), so its
  // own navigation object is the one whose options control that gesture. On
  // iOS, `gestureEnabled: false` on a modal stops the sheet being pulled down.
  const navigation = useNavigation<{
    setOptions: (options: Partial<NativeStackNavigationOptions>) => void;
  }>();
  useEffect(() => {
    navigation.setOptions({ gestureEnabled: !dirty });
  }, [navigation, dirty]);

  if (awaitingHydration) {
    // No nav bar yet (the Stack isn't mounted), so this screen carries its own
    // way out. Closing here never loses anything: nothing has been loaded.
    return (
      <SafeAreaView style={[styles.fill, { backgroundColor: theme.background }]}>
        <View style={styles.centre}>
          {quoteQuery.isError ? (
            <ErrorState
              title="Couldn't open this quote"
              offline={isNetworkError(quoteQuery.error)}
              onRetry={() => void quoteQuery.refetch()}
              retrying={quoteQuery.isFetching}
            />
          ) : (
            <LoadingState label="Opening quote…" />
          )}
          <TextButton label="Close" onPress={() => router.dismissTo('/')} />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <QuoteBaselineContext value={baseline}>
      <Stack
        screenOptions={({ route }) => ({
          headerShown: true,
          title: editId !== null ? 'Edit quote' : 'New quote',
          // Every step shares one title, so the back button's "New quote" label
          // would just repeat it; a plain chevron reads cleaner.
          headerBackButtonDisplayMode: 'minimal',
          // Cancel takes the leading slot on the first step (nothing to go back
          // to) and the trailing slot after it, beside the native Back.
          ...(route.name === 'new-quote'
            ? { headerLeft: () => <QuoteCancelButton /> }
            : { headerRight: () => <QuoteCancelButton /> }),
        })}
      />
    </QuoteBaselineContext>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
  centre: {
    flex: 1,
    alignSelf: 'center',
    width: '100%',
    maxWidth: MaxContentWidth,
    justifyContent: 'center',
    gap: Spacing.two,
    padding: Spacing.four,
  },
});
