import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useRef, useState } from 'react';
import { Controller, useForm, useWatch, type FieldErrors } from 'react-hook-form';
import { StyleSheet, View, type TextInputInstance } from 'react-native';

import { AppName, AuthHeader, AuthScaffold, AuthSwitchLink } from '@/components/auth-chrome';
import { PrimaryButton } from '@/components/button';
import { Field } from '@/components/field';
import { Section } from '@/components/panel';
import { SegmentedControl, type SegmentOption } from '@/components/segmented-control';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useAuth } from '@/context/auth';
import { announce } from '@/lib/a11y';
import { registerSchema, type RegisterForm } from '@/lib/auth-schema';

// Map a failed sign-up to something actionable. signUp does two calls
// (register then login), so a Directus rejection could come from either;
// `extensions.code` tells us which. Anything without an `errors` array is the
// network.
function registerErrorMessage(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'errors' in error) {
    const code = (error as { errors?: { extensions?: { code?: string } }[] })
      .errors?.[0]?.extensions?.code;
    // Register no-ops on an existing email (Directus hides it to prevent
    // enumeration), so the follow-up login fails instead — most often because
    // the address is already taken, sometimes because the account still needs
    // email verification.
    if (code === 'INVALID_CREDENTIALS') {
      return 'This email may already be registered — try signing in instead.';
    }
    // Public registration turned off on the server.
    if (code === 'FORBIDDEN') return 'Sign-up isn’t available right now.';
    return 'Sign-up failed — please try again.';
  }
  return "Couldn't reach the server — check your connection and try again.";
}

type UserType = NonNullable<RegisterForm['userType']>;

// The two account types, as segments of the "I'm a…" control.
const USER_TYPE_OPTIONS: readonly SegmentOption<UserType>[] = [
  { value: 'contractor', label: 'Contractor' },
  { value: 'homeowner', label: 'Homeowner' },
];

// Create a Directus App User account (email + password) plus a small profile —
// account type and a name, and for contractors a company name — then drop
// straight into the app. The profile fields are written after login (the public
// register endpoint can't set them); see `signUp` in the auth context.
//
// Layout mirrors login: app name, large title + subtitle, the account-type
// control, the fields as one group, any server error, then the primary button.
export default function SignUpScreen() {
  const { signUp } = useAuth();
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  // Text inputs in visual order, for the keyboard's Next chain
  // (company → name → email → password → confirm) and for focusing the first
  // invalid field on submit.
  const companyRef = useRef<TextInputInstance>(null);
  const nameRef = useRef<TextInputInstance>(null);
  const emailRef = useRef<TextInputInstance>(null);
  const passwordRef = useRef<TextInputInstance>(null);
  const confirmRef = useRef<TextInputInstance>(null);

  const { control, handleSubmit, trigger, formState } = useForm<RegisterForm>({
    resolver: zodResolver(registerSchema),
    mode: 'onChange',
    defaultValues: {
      userType: undefined,
      fullName: '',
      companyName: '',
      email: '',
      password: '',
      confirmPassword: '',
    },
  });

  // Drives which profile fields show and how the name field is labelled.
  const userType = useWatch({ control, name: 'userType' });

  // Invalid submit: the errors are now showing. Take the first one in screen
  // order, move focus to its text field and speak its message to VoiceOver.
  // The account type has no text field — its error shows under the segmented
  // control and is only announced.
  //
  // We focus through our own refs rather than giving RHF the Controller
  // `field.ref`: RHF focuses in field *registration* order, and the company /
  // name fields register late (they only mount once a type is picked), so it
  // would jump to Email ahead of an empty Company name.
  function onInvalid(errors: FieldErrors<RegisterForm>) {
    const fields = [
      { name: 'userType', ref: null },
      { name: 'companyName', ref: companyRef },
      { name: 'fullName', ref: nameRef },
      { name: 'email', ref: emailRef },
      { name: 'password', ref: passwordRef },
      { name: 'confirmPassword', ref: confirmRef },
    ] as const;
    const first = fields.find((f) => errors[f.name]);
    if (!first) return;
    first.ref?.current?.focus();
    const message = errors[first.name]?.message;
    if (message) announce(message);
  }

  // Built inside the handler (not once during render) because `onInvalid`
  // touches refs, which the React Compiler only allows outside render.
  function onSubmit() {
    void handleSubmit(async (values) => {
      setSubmitting(true);
      setServerError(null);
      try {
        // Schema guarantees userType is set before submit is reachable.
        await signUp({
          email: values.email.trim(),
          password: values.password,
          userType: values.userType!,
          fullName: values.fullName,
          companyName: values.companyName,
        });
        // No navigation here — the gate unmounts this screen on success.
      } catch (error) {
        setServerError(registerErrorMessage(error));
        setSubmitting(false);
      }
    }, onInvalid)();
  }

  // The one guard on submitting, for both the button and the keyboard's "go"
  // key: only blocked while a request is in flight. Validation no longer
  // disables the button — tapping with bad input runs `onInvalid` above.
  const canSubmit = !submitting;

  // Speak a server error to VoiceOver as soon as it appears (it's cleared at
  // the start of each attempt, so a repeat is announced again).
  useEffect(() => {
    if (serverError) announce(serverError);
  }, [serverError]);

  return (
    <AuthScaffold>
      <AppName />

      <AuthHeader title="Create your account" subtitle="Sign up to start quoting." />

      {/* Account type — decides which profile fields apply below. */}
      <Controller
        control={control}
        name="userType"
        render={({ field, fieldState }) => (
          <View style={styles.group}>
            {/* Visible label only; the control itself carries the spoken name. */}
            <ThemedText type="label" importantForAccessibility="no" accessibilityElementsHidden>
              I’m a…
            </ThemedText>
            <SegmentedControl
              options={USER_TYPE_OPTIONS}
              value={field.value}
              onChange={(type) => {
                field.onChange(type);
                // After a failed submit, the name fields that just appeared
                // already carry errors; re-check them so their wording matches
                // the type picked ("company owner's name" vs "your name").
                if (formState.isSubmitted) void trigger(['fullName', 'companyName']);
              }}
              accessibilityLabel="Account type"
            />
            {fieldState.error && (
              <ThemedText
                type="caption"
                themeColor="danger"
                accessibilityLiveRegion="polite">
                {fieldState.error.message}
              </ThemedText>
            )}
          </View>
        )}
      />

      <Section>
        {/* Contractors give a company name; the name field below then asks for
            the owner. Homeowners just give their own name. */}
        {userType === 'contractor' && (
          <Controller
            control={control}
            name="companyName"
            render={({ field, fieldState }) => (
              <Field
                ref={companyRef}
                label="Company name"
                value={field.value}
                onChangeText={field.onChange}
                error={fieldState.error?.message}
                autoCapitalize="words"
                autoComplete="organization"
                textContentType="organizationName"
                placeholder="Acme Renovations"
                onNext={() => nameRef.current?.focus()}
              />
            )}
          />
        )}
        {userType && (
          <Controller
            control={control}
            name="fullName"
            render={({ field, fieldState }) => (
              <Field
                ref={nameRef}
                label={userType === 'contractor' ? "Company owner’s name" : 'Your name'}
                value={field.value}
                onChangeText={field.onChange}
                error={fieldState.error?.message}
                autoCapitalize="words"
                autoComplete="name"
                textContentType="name"
                placeholder="Jane Smith"
                onNext={() => emailRef.current?.focus()}
              />
            )}
          />
        )}

        <Controller
          control={control}
          name="email"
          render={({ field, fieldState }) => (
            <Field
              ref={emailRef}
              label="Email"
              value={field.value}
              onChangeText={field.onChange}
              error={fieldState.error?.message}
              autoCapitalize="none"
              autoComplete="email"
              autoCorrect={false}
              keyboardType="email-address"
              textContentType="emailAddress"
              placeholder="you@example.com"
              onNext={() => passwordRef.current?.focus()}
            />
          )}
        />
        <Controller
          control={control}
          name="password"
          render={({ field, fieldState }) => (
            <Field
              ref={passwordRef}
              label="Password"
              value={field.value}
              onChangeText={field.onChange}
              error={fieldState.error?.message}
              secureTextEntry
              autoCapitalize="none"
              autoComplete="new-password"
              textContentType="newPassword"
              placeholder="At least 8 characters"
              onNext={() => confirmRef.current?.focus()}
            />
          )}
        />
        <Controller
          control={control}
          name="confirmPassword"
          render={({ field, fieldState }) => (
            <Field
              ref={confirmRef}
              label="Confirm password"
              value={field.value}
              onChangeText={field.onChange}
              error={fieldState.error?.message}
              secureTextEntry
              autoCapitalize="none"
              autoComplete="new-password"
              textContentType="newPassword"
              placeholder="Re-enter password"
              returnKeyType="go"
              onSubmitEditing={canSubmit ? () => onSubmit() : undefined}
            />
          )}
        />
      </Section>

      {/* Server-side failure (email taken / offline / registration off) sits
          above the button so it survives field edits until the next attempt. */}
      <View style={styles.actions}>
        {serverError && (
          <ThemedText themeColor="danger" accessibilityLiveRegion="polite">
            {serverError}
          </ThemedText>
        )}
        <PrimaryButton
          label="Create account"
          onPress={onSubmit}
          disabled={!canSubmit}
          loading={submitting}
        />
      </View>

      <AuthSwitchLink prompt="Already have an account?" action="Sign in" href="/login" />
    </AuthScaffold>
  );
}

const styles = StyleSheet.create({
  group: {
    gap: Spacing.two,
  },
  actions: {
    gap: Spacing.three,
  },
});
