import { ChevronRight, Trash2 } from 'lucide-react-native';
import { Pressable, StyleSheet, View, type AccessibilityActionEvent } from 'react-native';
import ReanimatedSwipeable from 'react-native-gesture-handler/ReanimatedSwipeable';

import { Badge } from '@/components/led';
import { ThemedText } from '@/components/themed-text';
import { formatMoney, moneyLabel } from '@/constants/quote';
import { MinTouchTarget, Spacing } from '@/constants/theme';
import { useLargeText } from '@/hooks/use-large-text';
import { type RecentQuote } from '@/hooks/use-recent-quotes';
import { useTheme } from '@/hooks/use-theme';

// The quote's display name: whatever the user called it, else the room type,
// else a neutral fallback for rows saved without either. Exported so the
// actions sheet can title itself with the same string the list shows.
export function quoteLabel(quote: RecentQuote): string {
  return quote.customer_name?.trim() || quote.job_type || 'Quote';
}

// Width of the Delete action revealed by swiping a row left.
const DELETE_ACTION_WIDTH = 88;

/**
 * One saved-quote row, shared by Home (5 newest) and the Quotes tab (all of
 * them): the name over its metadata on the left, the total on the right.
 * Rows can be sparse (null dims / totals / name), so every fragment degrades
 * gracefully. Drafts carry an orange "Draft" badge; finals carry nothing.
 *
 * With `onPress` the row opens the actions sheet; with `onDelete` it can also
 * be swiped left to reveal Delete. Both delete paths (swipe, and the VoiceOver
 * "Delete" action) call the same `onDelete`, which owns the confirmation.
 * Separation between rows is the caller's job (hairlines), so the row stays
 * composable.
 */
export function QuoteRow({
  quote,
  onPress,
  onDelete,
}: {
  quote: RecentQuote;
  onPress?: () => void;
  onDelete?: () => void;
}) {
  const theme = useTheme();
  const large = useLargeText();

  // Area is derived, and only shown when both dimensions were saved.
  const area = quote.length !== null && quote.width !== null ? quote.length * quote.width : null;
  const name = quoteLabel(quote);
  const total = quote.grand_total ?? 0;
  const date = formatDate(quote.date_created);
  const draft = quote.status !== 'final';

  // When a custom name is showing, the room type moves down into the metadata
  // so it isn't lost — otherwise the metadata is just size and date.
  const named = !!quote.customer_name?.trim();
  const jobType = named ? quote.job_type : null;
  const meta = [jobType, area !== null ? `${area.toLocaleString()} ${quote.unit}²` : null, date]
    .filter(Boolean)
    .join(' · ');

  // Everything VoiceOver needs in one element: name, what and how big, the
  // total in words, the date and the status. "ft²" would be read as letters,
  // so the area is spelled out.
  const spokenArea =
    area !== null
      ? `${area.toLocaleString()} square ${quote.unit === 'm' ? 'meters' : 'feet'}`
      : null;
  const spoken = [name, jobType, spokenArea, moneyLabel(total), date, draft ? 'Draft' : 'Final']
    .filter(Boolean)
    .join(', ');

  const totalText = (
    <ThemedText type="bodyBold" tabular>
      {formatMoney(total)}
    </ThemedText>
  );

  // At large text sizes the row stacks (name, meta, total) instead of
  // squeezing the name beside the figure; nothing is truncated either way.
  const body = (
    <View style={[styles.row, large && styles.stacked, { backgroundColor: theme.background }]}>
      <View style={styles.main}>
        <ThemedText type="bodyBold">{name}</ThemedText>
        <ThemedText type="caption" themeColor="muted">
          {meta}
        </ThemedText>
        {draft && <Badge label="Draft" tone="accent" />}
      </View>
      {totalText}
      {onPress && !large && (
        <ChevronRight size={18} strokeWidth={2} color={theme.muted} accessibilityElementsHidden />
      )}
    </View>
  );

  if (!onPress) {
    return (
      <View accessible accessibilityLabel={spoken}>
        {body}
      </View>
    );
  }

  function onAccessibilityAction(event: AccessibilityActionEvent) {
    if (event.nativeEvent.actionName === 'delete') onDelete?.();
    else if (event.nativeEvent.actionName === 'activate') onPress?.();
  }

  // A plain Pressable rather than `Key`, because the row needs custom
  // accessibility actions (VoiceOver can't swipe) and `Key` doesn't forward them.
  const row = (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={spoken}
      accessibilityHint="Opens actions"
      accessibilityActions={
        onDelete
          ? [{ name: 'activate' }, { name: 'delete', label: 'Delete' }]
          : [{ name: 'activate' }]
      }
      onAccessibilityAction={onAccessibilityAction}
      style={({ pressed }) => pressed && styles.pressed}>
      {body}
    </Pressable>
  );

  if (!onDelete) return row;

  return (
    <ReanimatedSwipeable
      friction={2}
      rightThreshold={DELETE_ACTION_WIDTH / 2}
      overshootRight={false}
      // Springs back/open with the system Reduce Motion setting respected
      // (ReanimatedSwipeable defaults to `ReduceMotion.System`).
      renderRightActions={(_progress, _translation, methods) => (
        // Hidden from VoiceOver: it sits behind the row, and the row already
        // offers "Delete" as a custom action.
        <View
          style={[styles.action, { backgroundColor: theme.surface }]}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants">
          <Pressable
            onPress={() => {
              // Close first so a cancelled confirm leaves the row tidy.
              methods.close();
              onDelete();
            }}
            style={({ pressed }) => [styles.actionButton, pressed && styles.pressed]}>
            <Trash2 size={20} strokeWidth={2} color={theme.danger} />
            <ThemedText type="caption" themeColor="danger" style={styles.actionLabel}>
              Delete
            </ThemedText>
          </Pressable>
        </View>
      )}>
      {row}
    </ReanimatedSwipeable>
  );
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    paddingVertical: Spacing.three,
    minHeight: MinTouchTarget,
  },
  stacked: {
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: Spacing.two,
  },
  main: {
    flexShrink: 1,
    flexGrow: 1,
    gap: Spacing.one,
  },
  pressed: {
    opacity: 0.6,
  },
  action: {
    width: DELETE_ACTION_WIDTH,
  },
  actionButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.one,
  },
  actionLabel: {
    fontWeight: '600',
  },
});
