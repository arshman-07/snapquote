import { useRouter } from 'expo-router';
import { Alert, StyleSheet, Switch, View } from 'react-native';

import { Field } from '@/components/field';
import { Badge } from '@/components/led';
import { Section } from '@/components/panel';
import { QuoteStepScreen } from '@/components/quote-step-screen';
import { Readout, ReadoutText } from '@/components/readout';
import { StepFooter } from '@/components/step-footer';
import { ThemedText } from '@/components/themed-text';
import { formatMoney, moneyLabel } from '@/constants/quote';
import { type MaterialLineItem } from '@/constants/materials-mock';
import { Spacing } from '@/constants/theme';
import {
  getArea,
  getLabourTotal,
  getMaterialsTotal,
  getQuoteTotal,
  getSelectedPackage,
  useQuoteDraft,
} from '@/context/quote-draft';
import { useLargeText } from '@/hooks/use-large-text';
import { useSaveQuote } from '@/hooks/use-save-quote';
import { useEditQuote } from '@/hooks/use-update-quote';
import { buildQuotePayload } from '@/lib/quote-payload';

// Step 5 — Quote summary. The grand total first and biggest, then a plain
// breakdown of everything the user entered: the chosen material package's
// line items and the labour line, each section with its subtotal. Read-only —
// no buy links here, just the numbers. Done persists the quote to Directus (as
// a draft unless "Mark as final" is on), then clears the local draft and
// returns home.
//
// Grouping is by section headings and hairlines on the page — no cards. Every
// amount carries its "$" and tabular digits, and is spoken in words.
export default function SummaryScreen() {
  const router = useRouter();
  const { draft, updateDraft, reset, editingId } = useQuoteDraft();
  const saveQuote = useSaveQuote();
  const editQuote = useEditQuote();
  // Editing an existing quote patches it in place; otherwise this creates one.
  const isEditing = editingId !== null;
  const saving = saveQuote.isPending || editQuote.isPending;

  const area = getArea(draft);
  const pkg = getSelectedPackage(draft);
  const materialsTotal = getMaterialsTotal(draft);
  const labourTotal = getLabourTotal(draft);
  const total = getQuoteTotal(draft);
  const final = draft.status === 'final';

  const days = parseInt(draft.labourDays || '0', 10) || 0;
  const rate = parseFloat(draft.labourDayRate);
  const dayWord = days === 1 ? 'day' : 'days';

  // Clear the draft and unwind the whole modal flow back to the home tab.
  function leave() {
    reset();
    router.dismissTo('/');
  }

  // Done → persist to Directus, then leave. On failure the quote isn't lost
  // silently: the user chooses between retrying and leaving.
  function finish() {
    const payload = buildQuotePayload(draft);

    const onError = () => {
      Alert.alert(
        isEditing ? "Couldn't save changes" : "Couldn't save quote",
        'Check your connection and try again.',
        [
          { text: 'Retry', onPress: finish },
          {
            // Wording matters: on an edit the original quote still exists
            // untouched, so "discard changes" is accurate where "finish without
            // saving" would imply the whole quote is being thrown away.
            text: isEditing ? 'Discard changes' : 'Finish without saving',
            style: 'destructive',
            onPress: leave,
          },
          { text: 'Cancel', style: 'cancel' },
        ],
      );
    };

    if (isEditing) {
      editQuote.mutate({ id: editingId, ...payload }, { onSuccess: leave, onError });
    } else {
      saveQuote.mutate(payload, { onSuccess: leave, onError });
    }
  }

  // Job recap as a single metadata line under the total.
  const recap = [draft.jobType, area !== null ? `${area.toLocaleString()} ${draft.unit}²` : null]
    .filter(Boolean)
    .join(' · ');

  return (
    <QuoteStepScreen
      step={5}
      overline={draft.jobType ?? 'New quote'}
      title="Your quote"
      description="A rough estimate based on what you entered."
      // No Back button: the wizard's navigation bar provides one.
      footer={
        <StepFooter
          primaryLabel={isEditing ? 'Save changes' : 'Done'}
          primaryLoading={saving}
          onPrimary={finish}
        />
      }>
      {/* The grand total — the largest text on the screen (40pt, above the
          28pt title), never shrunk to fit; at large sizes it wraps. */}
      <Readout>
        {/* Hidden from VoiceOver: the figure below speaks "Estimate, N dollars". */}
        <ReadoutText variant="label" accessibilityElementsHidden importantForAccessibility="no">
          Estimate
        </ReadoutText>
        <ReadoutText variant="figure" accessibilityLabel={`Estimate, ${moneyLabel(total)}`}>
          {formatMoney(total)}
        </ReadoutText>
        {recap ? <ReadoutText>{recap}</ReadoutText> : null}
        {/* Status in words. Neutral here, not orange: the progress bar is this
            step's one accent element. Final quotes need no badge. */}
        {!final && <Badge label="Draft" tone="neutral" />}
      </Readout>

      {/* Optional label for the quote. Left blank, the lists fall back to the
          room type — so this never blocks finishing, and it can equally be set
          later by tapping the quote in Home or the Quotes tab. */}
      <Field
        label="Name this quote (optional)"
        value={draft.customerName}
        onChangeText={(customerName) => updateDraft({ customerName })}
        placeholder={draft.jobType ? `e.g. Mrs Patel — ${draft.jobType}` : 'e.g. Mrs Patel'}
        autoCapitalize="words"
        maxLength={120}
      />

      {/* Materials — the chosen package's itemized lines + subtotal. */}
      <Section title="Materials" separated>
        {pkg ? (
          [
            ...pkg.items.map((item) => <SummaryLine key={item.name} item={item} />),
            <AmountRow
              key="subtotal"
              label={`${pkg.title} package total`}
              amount={materialsTotal}
              strong
            />,
          ]
        ) : (
          <ThemedText type="body" themeColor="muted">
            No materials selected.
          </ThemedText>
        )}
      </Section>

      {/* Labour — a single days × rate line. */}
      <Section title="Labour">
        {labourTotal > 0 ? (
          <AmountRow
            label={`${days} ${dayWord} × ${formatMoney(rate)} / day`}
            spokenLabel={`${days} ${dayWord} at ${moneyLabel(rate)} a day`}
            amount={labourTotal}
            strong
          />
        ) : (
          <ThemedText type="body" themeColor="muted">
            No labour added.
          </ThemedText>
        )}
      </Section>

      {/* Save-as toggle — quotes stay drafts unless the user calls this one
          done. System track colours: the switch isn't an accent element. */}
      <View style={styles.finalRow}>
        <View style={styles.finalLabel}>
          <ThemedText type="body">Mark as final</ThemedText>
          <ThemedText type="caption" themeColor="muted">
            {final ? 'Saves as a final quote.' : 'Saves as a draft you can finish later.'}
          </ThemedText>
        </View>
        <Switch
          value={final}
          onValueChange={(on) => updateDraft({ status: on ? 'final' : 'draft' })}
          accessibilityLabel="Mark as final"
          accessibilityHint={final ? 'Saves as a final quote' : 'Saves as a draft'}
          accessibilityState={{ checked: final }}
        />
      </View>

      <ThemedText type="caption" themeColor="muted" style={styles.disclaimer}>
        Rough estimate{pkg ? ` · approximate material prices as of ${formatDate(pkg.pricedAt)}` : ''}
      </ThemedText>
    </QuoteStepScreen>
  );
}

// A label | amount line. Side by side normally; at large text sizes the
// amount drops under the label so neither is squeezed. Read by VoiceOver as
// one element, with the amount in words.
function AmountRow({
  label,
  detail,
  spokenLabel,
  amount,
  strong,
}: {
  label: string;
  /** Secondary line under the label (e.g. a quantity). */
  detail?: string;
  /** Spoken form of `label` when the visible one has symbols in it. */
  spokenLabel?: string;
  amount: number;
  /** Subtotals are semibold. */
  strong?: boolean;
}) {
  const stacked = useLargeText();
  const type = strong ? 'bodyBold' : 'body';

  return (
    <View
      accessible
      accessibilityLabel={[spokenLabel ?? label, detail, moneyLabel(amount)]
        .filter(Boolean)
        .join(', ')}
      style={[styles.line, stacked && styles.lineStacked]}>
      <View style={styles.lineName}>
        <ThemedText type={type}>{label}</ThemedText>
        {detail ? <ThemedText type="caption">{detail}</ThemedText> : null}
      </View>
      <ThemedText type={type} tabular>
        {formatMoney(amount)}
      </ThemedText>
    </View>
  );
}

// One read-only material line: name + quantity, then its price.
function SummaryLine({ item }: { item: MaterialLineItem }) {
  return <AmountRow label={item.name} detail={item.quantity} amount={item.price} />;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

const styles = StyleSheet.create({
  line: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: Spacing.three,
  },
  lineStacked: {
    flexDirection: 'column',
    gap: Spacing.one,
  },
  lineName: {
    flexShrink: 1,
    gap: Spacing.one,
  },
  finalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.three,
  },
  finalLabel: {
    gap: Spacing.one,
    flex: 1,
  },
  disclaimer: {
    textAlign: 'center',
  },
});
