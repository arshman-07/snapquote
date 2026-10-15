import { useRouter } from 'expo-router';
import { Minus, Plus } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';

import { Key } from '@/components/button';
import { Chip } from '@/components/chip';
import { LoadingState } from '@/components/data-state';
import { Field } from '@/components/field';
import { Section } from '@/components/panel';
import { FallbackNote, QuoteStepScreen } from '@/components/quote-step-screen';
import { Readout, ReadoutText } from '@/components/readout';
import { StepFooter } from '@/components/step-footer';
import { ThemedText } from '@/components/themed-text';
import {
  CURRENCY_CODE,
  LABOUR_RATE_PRESETS,
  formatAmount,
  formatMoney,
  moneyLabel,
} from '@/constants/quote';
import { MinTouchTarget, Radius, Spacing } from '@/constants/theme';
import { getLabourTotal, useQuoteDraft } from '@/context/quote-draft';
import { useLabourRates } from '@/hooks/use-labour-rates';
import { useTheme } from '@/hooks/use-theme';
import { isNetworkError } from '@/lib/query-state';

// Step 4 — Labour. Priced as days on site × a daily rate (USD). Days use a
// stepper (− count +) that VoiceOver treats as one adjustable control; the rate
// has quick-pick pills plus a custom field, and the running labour total
// appears underneath as they go.
//
// Currency is stated once in the "Daily rate" heading, so the pills and field
// below it are bare; the total stands alone, so it carries its own "$".
export default function LabourScreen() {
  const router = useRouter();
  const { draft, updateDraft } = useQuoteDraft();
  const theme = useTheme();

  // Quick-pick rates come from Directus. On error/offline — or an empty,
  // unseeded collection — fall back to the static presets so the step always
  // offers sensible chips. The custom rate field works regardless.
  const ratesQuery = useLabourRates();
  const liveRates = ratesQuery.data?.map((r) => r.daily_rate) ?? [];
  // A failed refresh keeps rates already loaded; the defaults only stand in
  // when there's nothing from the server to show.
  const usingFallback = liveRates.length === 0 && (ratesQuery.isError || ratesQuery.isSuccess);
  const ratePresets: readonly number[] = usingFallback ? LABOUR_RATE_PRESETS : liveRates;

  const days = parseInt(draft.labourDays || '0', 10) || 0;
  const rate = parseFloat(draft.labourDayRate);
  const labourTotal = getLabourTotal(draft);
  const daysText = `${days} ${days === 1 ? 'day' : 'days'}`;

  // Both pieces are required before moving on, matching the other steps.
  const canContinue = days > 0 && rate > 0;
  // Said right above the disabled Continue, so it never just sits there greyed.
  const blockedReason = canContinue
    ? null
    : days <= 0 && !(rate > 0)
      ? 'Add days on site and a daily rate to continue.'
      : days <= 0
        ? 'Add at least one day on site to continue.'
        : 'Set a daily rate to continue.';

  // Stepper writes the day count straight back to the draft as a string.
  function setDays(next: number) {
    // Already at zero: don't write "0" over an untouched "" (it would mark a
    // fresh draft as changed with nothing visible).
    if (next < 0 && days <= 0) return;
    updateDraft({ labourDays: String(Math.max(0, next)) });
  }

  return (
    <QuoteStepScreen
      step={4}
      overline={draft.jobType ?? undefined}
      title="Add labour"
      description="Roughly how many days on site, and your daily rate?"
      footer={
        <View style={styles.footer}>
          {blockedReason && (
            <ThemedText type="caption" themeColor="muted" style={styles.reason}>
              {blockedReason}
            </ThemedText>
          )}
          <StepFooter
            primaryLabel="Continue"
            primaryDisabled={!canContinue}
            // VoiceOver hears the reason with the dimmed button, not only as a
            // separate caption it may never reach.
            primaryHint={blockedReason ?? undefined}
            onPrimary={() => router.push('/summary')}
          />
        </View>
      }>
      <Section title="Days on site">
        {/* One adjustable element for VoiceOver (swipe up/down to change);
            the − / + keys inside are for touch. */}
        <View
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel="Days on site"
          accessibilityValue={{ text: daysText }}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={(e) => {
            if (e.nativeEvent.actionName === 'increment') setDays(days + 1);
            if (e.nativeEvent.actionName === 'decrement') setDays(days - 1);
          }}
          style={styles.stepper}>
          <Key
            onPress={() => setDays(days - 1)}
            disabled={days <= 0}
            accessibilityLabel="One day fewer"
            faceStyle={[styles.stepperKey, { borderColor: theme.inputBorder }]}>
            <Minus size={22} strokeWidth={2} color={theme.ink} />
          </Key>
          <View style={styles.counter}>
            <ThemedText type="display" tabular>
              {days}
            </ThemedText>
            <ThemedText type="label">{days === 1 ? 'day' : 'days'}</ThemedText>
          </View>
          <Key
            onPress={() => setDays(days + 1)}
            accessibilityLabel="One day more"
            faceStyle={[styles.stepperKey, { borderColor: theme.inputBorder }]}>
            <Plus size={22} strokeWidth={2} color={theme.ink} />
          </Key>
        </View>
      </Section>

      <Section title={`Daily rate (${CURRENCY_CODE})`}>
        {ratesQuery.isLoading ? (
          <LoadingState label="Loading rates…" />
        ) : (
          <View accessibilityRole="radiogroup" accessibilityLabel="Daily rate" style={styles.chipRow}>
            {ratePresets.map((preset, i) => (
              <Chip
                // Index too: the server could return the same rate twice.
                key={`${preset}-${i}`}
                label={`${formatAmount(preset)} / day`}
                accessibilityLabel={`${moneyLabel(preset)} per day`}
                selected={String(preset) === draft.labourDayRate}
                onPress={() => updateDraft({ labourDayRate: String(preset) })}
                tabular
              />
            ))}
          </View>
        )}
        {ratesQuery.isError && liveRates.length === 0 && (
          <FallbackNote
            message={
              isNetworkError(ratesQuery.error)
                ? 'Offline — showing default rates.'
                : "Couldn't load your rates — showing defaults."
            }
            onRetry={() => void ratesQuery.refetch()}
            retrying={ratesQuery.isFetching}
          />
        )}
        {/* The server answered but has no rates set up: say these are
            defaults rather than passing them off as the user's own. */}
        {ratesQuery.isSuccess && liveRates.length === 0 && (
          <FallbackNote message="No saved rates yet — showing defaults." />
        )}
        {/* No "$" prefix — the heading already states the currency. */}
        <Field
          label="Custom rate"
          accessibilityLabel="Custom daily rate, in dollars"
          value={draft.labourDayRate}
          onChangeText={(labourDayRate) => updateDraft({ labourDayRate })}
          keyboardType="decimal-pad"
          placeholder="0"
          suffix="/ day"
        />
      </Section>

      {/* Live labour total, mirroring the floor area on Dimensions. One element
          for VoiceOver, with the money said in words. */}
      {labourTotal > 0 && (
        <View
          accessible
          accessibilityLabel={`Estimated labour, ${moneyLabel(labourTotal)}. ${daysText} at ${moneyLabel(rate)} per day`}>
          <Readout>
            <ReadoutText variant="label">Estimated labour</ReadoutText>
            <ReadoutText variant="figure">{formatMoney(labourTotal)}</ReadoutText>
            <ReadoutText>
              {daysText} × {formatMoney(rate)} / day
            </ReadoutText>
          </Readout>
        </View>
      )}
    </QuoteStepScreen>
  );
}

const styles = StyleSheet.create({
  footer: {
    gap: Spacing.two,
  },
  reason: {
    textAlign: 'center',
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
  },
  stepperKey: {
    width: MinTouchTarget + Spacing.one,
    height: MinTouchTarget + Spacing.one,
    borderRadius: Radius.full,
    borderWidth: 1,
  },
  counter: {
    flex: 1,
    alignItems: 'center',
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
});
