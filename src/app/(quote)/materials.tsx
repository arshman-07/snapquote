import { useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { Circle, CircleCheck, ExternalLink } from 'lucide-react-native';
import { Fragment, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Key, SecondaryButton } from '@/components/button';
import { Divider } from '@/components/divider';
import { Field } from '@/components/field';
import { Section } from '@/components/panel';
import { QuoteStepScreen } from '@/components/quote-step-screen';
import { StepFooter } from '@/components/step-footer';
import { ThemedText } from '@/components/themed-text';
import { CURRENCY_CODE, formatAmount, moneyLabel } from '@/constants/quote';
import {
  buildMaterialPackages,
  type MaterialLineItem,
  type MaterialPackage,
} from '@/constants/materials-mock';
import { Radius, Spacing } from '@/constants/theme';
import { getArea, useQuoteDraft } from '@/context/quote-draft';
import { useLargeText } from '@/hooks/use-large-text';
import { useTheme } from '@/hooks/use-theme';
import { announce } from '@/lib/a11y';

// Mirrors MAX_TEXT.material_brief in directus/extensions/quote-payload-validator.
// The server rejects a longer brief with a 400 on every save, so the field stops
// input at the same cap. Both sides count raw, untrimmed string length.
const MAX_BRIEF_LENGTH = 5000;

// Step 3 — Materials. The user describes the work, then we present three
// itemized packages (Budget / Standard / Premium) to choose from. In Phase 1
// the options come from a deterministic mock; Phase 3 swaps in a Directus call
// that runs the AI + retailer lookup. The response shape is identical either way.
//
// The packages are a pick-one group. The chosen one gets a heavier ink border,
// a filled checkmark and the word "Selected" — never colour alone, and not
// orange: the progress bar is this step's one accent.
export default function MaterialsScreen() {
  const router = useRouter();
  const { draft, updateDraft } = useQuoteDraft();
  const area = getArea(draft);

  // If a tier is already chosen (e.g. returning from a later step), rebuild the
  // packages immediately so the selection is visible without re-fetching.
  const [packages, setPackages] = useState<MaterialPackage[] | null>(() =>
    draft.selectedTier
      ? buildMaterialPackages({ jobType: draft.jobType, area, unit: draft.unit })
      : null,
  );
  const [loading, setLoading] = useState(false);

  function getOptions() {
    setLoading(true);
    // The button only changes its label, so tell VoiceOver what's happening.
    announce('Finding material options');
    // Phase 1: simulate the server round-trip so the loading UX is real.
    setTimeout(() => {
      const next = buildMaterialPackages({ jobType: draft.jobType, area, unit: draft.unit });
      setPackages(next);
      setLoading(false);
      announce(`${next.length} material options ready`);
    }, 700);
  }

  // Can't continue until they've fetched options and picked one.
  const canContinue = draft.selectedTier !== null && packages !== null;
  // Said right above the disabled Continue, so it never just sits there greyed.
  const blockedReason = canContinue
    ? null
    : packages === null
      ? 'Get material options, then pick one to continue.'
      : 'Pick a package to continue.';

  return (
    <QuoteStepScreen
      step={3}
      overline={draft.jobType ?? undefined}
      title="Material options"
      description="Tell us about the work and we'll pull together three options to choose from."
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
            onPrimary={() => router.push('/labour')}
          />
        </View>
      }>
      <Section title="About the job">
        {/* Free-text brief — feeds the AI lookup in Phase 3. Return inserts a
            line break, so it isn't chained to the ZIP field. */}
        <Field
          label="Describe the work"
          value={draft.materialBrief}
          onChangeText={(materialBrief) => updateDraft({ materialBrief })}
          placeholder={briefPlaceholder(draft.jobType)}
          multiline
          maxLength={MAX_BRIEF_LENGTH}
        />

        {/* Optional ZIP — regional pricing once the lookup is real. */}
        <Field
          label="ZIP code (optional)"
          accessibilityHint="Used for local pricing"
          value={draft.materialZip}
          onChangeText={(materialZip) => updateDraft({ materialZip })}
          placeholder="e.g. 78701"
          keyboardType="number-pad"
          returnKeyType="done"
          maxLength={5}
        />
        <ThemedText type="caption" themeColor="muted">
          Used for local prices.
        </ThemedText>
      </Section>

      {/* Fetch / refresh options. Secondary, not primary — "Continue" in the
          footer is this screen's primary action and there is only ever one. */}
      <SecondaryButton
        label={loading ? 'Finding materials…' : packages ? 'Refresh options' : 'Get material options'}
        onPress={getOptions}
        loading={loading}
      />

      {/* Phase 3: a failed lookup gets an ErrorState with Retry here. */}

      {packages && !loading && (
        <Section title="Options">
          <View accessibilityRole="radiogroup" accessibilityLabel="Material package" style={styles.options}>
            {packages.map((pkg) => (
              <PackageOption
                key={pkg.tier}
                pkg={pkg}
                selected={draft.selectedTier === pkg.tier}
                onSelect={() => updateDraft({ selectedTier: pkg.tier })}
              />
            ))}
          </View>

          <ThemedText type="caption" themeColor="muted" style={styles.freshness}>
            Prices in {CURRENCY_CODE} · AI estimate, approximate as of{' '}
            {formatDate(packages[0].pricedAt)}
          </ThemedText>
        </Section>
      )}
    </QuoteStepScreen>
  );
}

// One selectable package. The header row is the radio VoiceOver lands on
// ("Standard, 1,240 dollars, radio button, checked"); the line items below it
// stay separately reachable so their "Buy at" links work. Sighted users can
// tap anywhere on the card to pick it.
function PackageOption({
  pkg,
  selected,
  onSelect,
}: {
  pkg: MaterialPackage;
  selected: boolean;
  onSelect: () => void;
}) {
  const theme = useTheme();
  // At large text sizes the subtotal moves under the title instead of
  // squeezing it from the side.
  const stacked = useLargeText();

  return (
    <Pressable
      onPress={onSelect}
      // Touch target only; the header Key below is the accessible radio.
      accessible={false}
      style={[
        styles.card,
        { backgroundColor: theme.surface },
        selected
          ? { borderColor: theme.ink, borderWidth: 2, padding: Spacing.three - 1 }
          : { borderColor: theme.inputBorder, borderWidth: 1 },
      ]}>
      <Key
        onPress={onSelect}
        accessibilityRole="radio"
        accessibilityLabel={`${pkg.title}, ${moneyLabel(pkg.subtotal)}. ${pkg.tagline}`}
        accessibilityState={{ selected, checked: selected }}
        faceStyle={styles.cardHeader}>
        {selected ? (
          <CircleCheck size={24} strokeWidth={2} color={theme.ink} />
        ) : (
          <Circle size={24} strokeWidth={1.5} color={theme.inputBorder} />
        )}
        <View style={styles.cardHeading}>
          <ThemedText type="heading">{pkg.title}</ThemedText>
          <ThemedText type="caption">{pkg.tagline}</ThemedText>
          {stacked && (
            <ThemedText type="heading" tabular>
              {formatAmount(pkg.subtotal)}
            </ThemedText>
          )}
          {selected && (
            <ThemedText type="label" themeColor="ink">
              Selected
            </ThemedText>
          )}
        </View>
        {!stacked && (
          <ThemedText type="heading" tabular>
            {formatAmount(pkg.subtotal)}
          </ThemedText>
        )}
      </Key>

      <Divider />

      <View style={styles.items}>
        {pkg.items.map((item, i) => (
          <Fragment key={item.name}>
            {i > 0 && <Divider />}
            <LineItem item={item} />
          </Fragment>
        ))}
      </View>
    </Pressable>
  );
}

// A single material line: name | price (stacked at large text sizes), a
// plain-English explanation, the quantity, and a "Buy at <retailer>" link.
function LineItem({ item }: { item: MaterialLineItem }) {
  const theme = useTheme();
  const stacked = useLargeText();

  return (
    <View style={styles.item}>
      <View style={[styles.itemHeader, stacked && styles.stacked]}>
        <ThemedText type="bodyBold" style={!stacked && styles.itemName}>
          {item.name}
        </ThemedText>
        <ThemedText type="body" tabular accessibilityLabel={moneyLabel(item.price)}>
          {formatAmount(item.price)}
        </ThemedText>
      </View>
      <ThemedText type="caption">{item.explanation}</ThemedText>
      <ThemedText type="caption" themeColor="muted">
        {item.quantity}
      </ThemedText>
      <Key
        onPress={() => void WebBrowser.openBrowserAsync(item.url)}
        accessibilityRole="link"
        accessibilityLabel={`Buy ${item.name} at ${item.retailer}`}
        accessibilityHint="Opens in browser"
        style={styles.buyLink}
        faceStyle={styles.buyLinkFace}>
        <ThemedText type="label" themeColor="ink">
          Buy at {item.retailer}
        </ThemedText>
        <ExternalLink size={14} strokeWidth={2} color={theme.ink} />
      </Key>
    </View>
  );
}

// A gentle, job-specific prompt so the field doesn't feel like a blank box.
function briefPlaceholder(jobType: string | null): string {
  const room = jobType ? jobType.toLowerCase() : 'room';
  return `e.g. Re-tiling the ${room} floor and repainting the walls`;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

const styles = StyleSheet.create({
  footer: {
    gap: Spacing.two,
  },
  reason: {
    textAlign: 'center',
  },
  options: {
    gap: Spacing.three,
  },
  card: {
    gap: Spacing.two,
    padding: Spacing.three,
    borderRadius: Radius.lg,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'flex-start',
    gap: Spacing.three,
  },
  cardHeading: {
    flex: 1,
    gap: Spacing.half,
  },
  items: {
    gap: Spacing.three,
  },
  item: {
    gap: Spacing.one,
  },
  itemHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: Spacing.three,
  },
  stacked: {
    flexDirection: 'column',
    gap: Spacing.half,
  },
  itemName: {
    flex: 1,
  },
  // Start-aligned, so the 44pt target hugs the link instead of spanning the row.
  buyLink: {
    alignSelf: 'flex-start',
  },
  buyLinkFace: {
    flexDirection: 'row',
    gap: Spacing.one,
  },
  freshness: {
    textAlign: 'center',
  },
});
