import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'expo-router';
import { useRef } from 'react';
import { Controller, useForm, useWatch, type FieldErrors } from 'react-hook-form';
import {
  AccessibilityInfo,
  StyleSheet,
  View,
  type TextInputInstance,
  type TextInstance,
} from 'react-native';

import { Chip } from '@/components/chip';
import { LoadingState } from '@/components/data-state';
import { Field } from '@/components/field';
import { Section } from '@/components/panel';
import { FallbackNote, QuoteStepScreen } from '@/components/quote-step-screen';
import { Readout, ReadoutText } from '@/components/readout';
import { SegmentedControl } from '@/components/segmented-control';
import { StepFooter } from '@/components/step-footer';
import { ThemedText } from '@/components/themed-text';
import { JOB_TYPES, type Unit } from '@/constants/quote';
import { Spacing } from '@/constants/theme';
import { useQuoteDraft } from '@/context/quote-draft';
import { useRoomTypes } from '@/hooks/use-room-types';
import { announce } from '@/lib/a11y';
import { isNetworkError } from '@/lib/query-state';
import { dimensionsSchema, type DimensionsForm } from '@/lib/quote-schema';

// A room-type chip: server rows carry a Directus id; the offline fallback list
// has names only (id null), which is fine — an offline quote just can't record
// the stable reference.
type RoomTypeChip = { id: number | null; name: string };

// ft / m, shown abbreviated but spoken in full ("f t" reads as letters).
const UNIT_OPTIONS = [
  { value: 'ft', label: 'ft', accessibilityLabel: 'feet' },
  { value: 'm', label: 'm', accessibilityLabel: 'metres' },
] as const satisfies readonly { value: Unit; label: string; accessibilityLabel: string }[];

// Unit names for spoken labels: "Length in feet", "140 square feet".
const UNIT_WORDS: Record<Unit, { one: string; many: string }> = {
  ft: { one: 'foot', many: 'feet' },
  m: { one: 'metre', many: 'metres' },
};

// Parse a dimension string to a positive number, else null (mirrors the schema).
function parseDimension(raw: string): number | null {
  const n = Number(raw.trim());
  return raw.trim() !== '' && Number.isFinite(n) && n > 0 ? n : null;
}

// Step 1 — the starting point of a quote: which room, in what units, and how
// big. The form is validated with react-hook-form + zod (see quote-schema.ts);
// on a valid Continue we write everything into the shared draft so later steps
// can size up materials and labour from it.
export default function DimensionsScreen() {
  const router = useRouter();
  const { draft, updateDraft } = useQuoteDraft();

  // Keyboard "Next" walks length → width → height; height's key is "Done".
  // Length's ref is only for focusing it when Continue finds it invalid.
  const lengthRef = useRef<TextInputInstance>(null);
  const widthRef = useRef<TextInputInstance>(null);
  const heightRef = useRef<TextInputInstance>(null);
  // The Room heading, so a missing room can move VoiceOver focus there.
  const roomLabelRef = useRef<TextInstance>(null);

  // Room types come from Directus. While loading we show a spinner; on error /
  // offline — or when the server answers with an empty list — we fall back to
  // the static list so a quote can always be started (an empty row of chips
  // would leave Continue unreachable).
  const roomTypesQuery = useRoomTypes();
  const serverRoomTypes = roomTypesQuery.data ?? [];
  const roomTypes: RoomTypeChip[] =
    serverRoomTypes.length > 0
      ? serverRoomTypes.map((rt) => ({ id: rt.id, name: rt.name }))
      : JOB_TYPES.map((name) => ({ id: null, name }));
  // A failed refresh keeps the room types already loaded; only say "default
  // list" when that's really what's showing.
  const usingFallback = roomTypesQuery.isError && serverRoomTypes.length === 0;
  const emptyFallback = roomTypesQuery.isSuccess && serverRoomTypes.length === 0;

  // RHF owns the form locally, seeded from the draft so values survive
  // back-navigation into this step. It only writes back to the shared draft on a
  // valid Continue.
  const { control, handleSubmit, setValue, formState } = useForm<DimensionsForm>({
    resolver: zodResolver(dimensionsSchema),
    mode: 'onChange',
    defaultValues: {
      jobTypeId: draft.jobTypeId,
      jobType: draft.jobType ?? '',
      unit: draft.unit,
      length: draft.length,
      width: draft.width,
      height: draft.height,
    },
  });

  // Watched values drive this screen's live chrome (overline + area preview).
  // `useWatch` rather than `watch()`: the latter reads react-hook-form's mutable
  // store during render, which makes the React Compiler bail out and skip
  // optimising this whole component. `useWatch` subscribes as a proper hook.
  const [unit, jobType, jobTypeId, length, width] = useWatch({
    control,
    name: ['unit', 'jobType', 'jobTypeId', 'length', 'width'],
  });

  const l = parseDimension(length);
  const w = parseDimension(width);
  const area = l !== null && w !== null ? l * w : null;
  const unitWords = UNIT_WORDS[unit];

  // Continue is always enabled, so a tap with errors has to explain itself:
  // every error is now shown inline (handleSubmit marks the form submitted),
  // and the first one in screen order is announced to VoiceOver — with its
  // field focused when it has one. The room type has no text field; its error
  // is rendered under the room pills instead.
  function onInvalid(errors: FieldErrors<DimensionsForm>) {
    if (errors.jobType?.message) {
      // Move VoiceOver to the Room heading, so the pills are right there,
      // then say what's missing.
      if (roomLabelRef.current) AccessibilityInfo.sendAccessibilityEvent(roomLabelRef.current, 'focus');
      announce(errors.jobType.message);
      return;
    }
    const fields = [
      { name: 'length', label: 'Length', ref: lengthRef },
      { name: 'width', label: 'Width', ref: widthRef },
      { name: 'height', label: 'Height', ref: heightRef },
    ] as const;
    const first = fields.find((f) => errors[f.name]);
    if (!first) return;
    first.ref.current?.focus();
    announce(`${first.label}: ${errors[first.name]?.message ?? 'check this value.'}`);
  }

  // Built on tap rather than during render: `onInvalid` touches the field
  // refs, and the compiler's lint won't let a ref-reading callback be handed
  // to a function (handleSubmit) while rendering.
  function onContinue() {
    void handleSubmit((values) => {
      updateDraft(values);
      router.push('/photo');
    }, onInvalid)();
  }
  const jobTypeError = formState.errors.jobType?.message;

  return (
    <QuoteStepScreen
      step={1}
      overline={jobType || undefined}
      title="Measure the space"
      description="Pick the room and enter its size. We'll work out the rest from here."
      footer={
        <StepFooter
          primaryLabel="Continue"
          onPrimary={onContinue}
        />
      }>
      {/* Room type — a pick-one group of pills, fetched from Directus. */}
      <Section>
        <ThemedText ref={roomLabelRef} type="label" accessibilityRole="header">
          Room
        </ThemedText>
        {roomTypesQuery.isLoading ? (
          <LoadingState label="Loading room types…" />
        ) : (
          <View accessibilityRole="radiogroup" accessibilityLabel="Room" style={styles.chipRow}>
            {roomTypes.map((rt) => (
              <Chip
                key={rt.id ?? rt.name}
                label={rt.name}
                // Prefer id equality when we have it; fall back to name when
                // there's no id on either side (offline list, or a quote opened
                // for editing, which carries the name only).
                selected={
                  rt.id !== null && jobTypeId !== null ? rt.id === jobTypeId : rt.name === jobType
                }
                onPress={() => {
                  // Re-tapping the selected room changes nothing (and mustn't
                  // mark an edited quote as changed by filling in its id).
                  if (rt.name === jobType) return;
                  // Set both together, validating so any error clears at once.
                  setValue('jobTypeId', rt.id, { shouldValidate: true });
                  setValue('jobType', rt.name, { shouldValidate: true });
                }}
              />
            ))}
          </View>
        )}
        {/* Shown after a Continue with no room picked (see onInvalid). */}
        {jobTypeError && (
          <ThemedText type="caption" themeColor="danger" accessibilityLiveRegion="polite">
            {jobTypeError}
          </ThemedText>
        )}
        {usingFallback && (
          <FallbackNote
            message={
              isNetworkError(roomTypesQuery.error)
                ? 'Offline — showing a default room list.'
                : "Couldn't load room types — showing a default list."
            }
            onRetry={() => void roomTypesQuery.refetch()}
            retrying={roomTypesQuery.isFetching}
          />
        )}
        {/* Reachable server, nothing configured: say these are defaults. */}
        {emptyFallback && <FallbackNote message="Showing a default room list." />}
      </Section>

      {/* Units. Changing it re-runs validation because the allowed dimension
          ranges are unit-dependent. */}
      <Section title="Units">
        <SegmentedControl
          options={UNIT_OPTIONS}
          value={unit}
          onChange={(u) => setValue('unit', u, { shouldValidate: true })}
          accessibilityLabel="Units"
        />
      </Section>

      {/* Dimensions. Height is optional — only some jobs need it. Once length
          and width are valid, the floor area appears underneath. */}
      <Section title="Dimensions">
        <Controller
          control={control}
          name="length"
          render={({ field, fieldState }) => (
            <Field
              ref={lengthRef}
              label="Length"
              accessibilityLabel={`Length in ${unitWords.many}`}
              value={field.value}
              onChangeText={field.onChange}
              onNext={() => widthRef.current?.focus()}
              keyboardType="decimal-pad"
              placeholder="0"
              suffix={unit}
              error={fieldState.error?.message}
            />
          )}
        />
        <Controller
          control={control}
          name="width"
          render={({ field, fieldState }) => (
            <Field
              ref={widthRef}
              label="Width"
              accessibilityLabel={`Width in ${unitWords.many}`}
              value={field.value}
              onChangeText={field.onChange}
              onNext={() => heightRef.current?.focus()}
              keyboardType="decimal-pad"
              placeholder="0"
              suffix={unit}
              error={fieldState.error?.message}
            />
          )}
        />
        <Controller
          control={control}
          name="height"
          render={({ field, fieldState }) => (
            <Field
              ref={heightRef}
              label="Height (optional)"
              accessibilityLabel={`Height in ${unitWords.many}, optional`}
              value={field.value}
              onChangeText={field.onChange}
              returnKeyType="done"
              keyboardType="decimal-pad"
              placeholder="0"
              suffix={unit}
              error={fieldState.error?.message}
            />
          )}
        />

        {area !== null && (
          // One element for VoiceOver, said in words: "Floor area, 140 square feet".
          <View
            accessible
            accessibilityLabel={`Floor area, ${area.toLocaleString()} square ${
              area === 1 ? unitWords.one : unitWords.many
            }`}
            style={styles.area}>
            <Readout>
              <ReadoutText variant="label">Floor area</ReadoutText>
              <ReadoutText variant="figure">
                {area.toLocaleString()} {unit}²
              </ReadoutText>
            </Readout>
          </View>
        )}
      </Section>
    </QuoteStepScreen>
  );
}

const styles = StyleSheet.create({
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  area: {
    paddingTop: Spacing.two,
  },
});
