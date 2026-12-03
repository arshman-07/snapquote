import { createContext, useContext } from 'react';

import { isDraftDirty, sameDraftValue, type QuoteDraft } from '@/context/quote-draft';

/**
 * The draft the wizard started from when editing a saved quote — the quote as
 * loaded, run through `draftFromQuote` — or null when creating a new one.
 * Provided by `app/(quote)/_layout.tsx`, read by the Cancel button, so "are
 * there unsaved changes?" means the same thing for Cancel and for the
 * swipe-down guard.
 */
export const QuoteBaselineContext = createContext<QuoteDraft | null>(null);

export function useQuoteBaseline() {
  return useContext(QuoteBaselineContext);
}

/**
 * True when the draft has anything worth confirming before it's thrown away.
 *
 * Creating: anything entered at all (`isDraftDirty`, against the empty draft).
 * Editing: anything that differs from the quote as it was loaded — opening a
 * quote and backing straight out isn't "unsaved changes". Compared field by
 * field like `isDraftDirty`, so undoing an edit reads as clean again.
 */
export function isQuoteDirty(draft: QuoteDraft, baseline: QuoteDraft | null): boolean {
  if (baseline === null) return isDraftDirty(draft);
  return (Object.keys(baseline) as (keyof QuoteDraft)[]).some(
    (key) => !sameDraftValue(draft[key], baseline[key]),
  );
}
