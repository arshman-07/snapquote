import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useRef, useState } from 'react';
import { Controller, useForm, type FieldErrors } from 'react-hook-form';
import { StyleSheet, View, type TextInputInstance } from 'react-native';

import { AppName, AuthHeader, AuthScaffold, AuthSwitchLink } from '@/components/auth-chrome';
import { PrimaryButton, SecondaryButton } from '@/components/button';
import { Field } from '@/components/field';
import { Badge } from '@/components/led';
import { Section } from '@/components/panel';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useAuth } from '@/context/auth';
import { announce } from '@/lib/a11y';
import { loginSchema, type LoginForm } from '@/lib/auth-schema';

// Turn a failed login into something the user can act on. Directus rejections
// arrive as `{ errors: [{ message, extensions: { code } }] }`; anything else
// is the network.
function loginErrorMessage(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'errors' in error) {
    const code = (error as { errors?: { extensions?: { code?: string } }[] })
      .errors?.[0]?.extensions?.code;
    if (code === 'INVALID_CREDENTIALS') return 'Email or password is incorrect.';
    return 'Sign-in failed — please try again.';
  }
  return "Couldn't reach the server — check your connection and try again.";
}

// Email/password sign-in against Directus. On success the auth context flips
// to signedIn and the root layout's gate swaps this group out for the app.
//
// Layout (plain iOS form): app name, large title + subtitle, the two fields as
// one group, any server error, the primary Sign in button, then the link to
// sign-up.
export default function LoginScreen() {
  const { signIn, offlineSession, retryRestore } = useAuth();
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  // Retry state for the offline notice below. `retryFailed` is cleared on each
  // new attempt so the message always reflects the latest one.
  const [retrying, setRetrying] = useState(false);
  const [retryFailed, setRetryFailed] = useState(false);

  // The text inputs, so the email field's Next key can move focus to the
  // password and an invalid submit can focus the first field with an error.
  const emailRef = useRef<TextInputInstance>(null);
  const passwordRef = useRef<TextInputInstance>(null);

  // Reconnected? Trade the stored refresh token for a session instead of making
  // the user type a password we already have a token for. On success the gate
  // unmounts this screen; on failure we say so and leave the form available.
  async function retry() {
    setRetrying(true);
    setRetryFailed(false);
    setServerError(null);
    // `finally` so the button always leaves its "Trying…" state — on success
    // the gate unmounts this screen anyway, and on any failure (including one
    // `retryRestore` doesn't already handle internally) we still want control
    // back rather than a stuck disabled button.
    try {
      const restored = await retryRestore();
      if (!restored) {
        setRetryFailed(true);
        // The visible line has no live region on iOS, so say it explicitly.
        announce("Still can't reach the server.");
      }
    } finally {
      setRetrying(false);
    }
  }

  const { control, handleSubmit } = useForm<LoginForm>({
    resolver: zodResolver(loginSchema),
    mode: 'onChange',
    defaultValues: { email: '', password: '' },
  });

  // Invalid submit: the errors are now showing under their fields. Move focus
  // to the first one (in screen order) and speak its message to VoiceOver, so
  // the tap explains itself instead of doing nothing.
  function onInvalid(errors: FieldErrors<LoginForm>) {
    const fields = [
      { name: 'email', ref: emailRef },
      { name: 'password', ref: passwordRef },
    ] as const;
    const first = fields.find((f) => errors[f.name]);
    if (!first) return;
    first.ref.current?.focus();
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
        await signIn(values.email.trim(), values.password);
        // No navigation here — the gate unmounts this screen on success.
      } catch (error) {
        setServerError(loginErrorMessage(error));
        setSubmitting(false);
      }
    }, onInvalid)();
  }

  // The one guard on submitting, for both the button and the keyboard's "go"
  // key: only blocked while a request is in flight. Validation no longer
  // disables the button — tapping with bad input runs `onInvalid` above.
  const canSubmit = !submitting;

  // Speak a server error to VoiceOver as soon as it appears. It's cleared at
  // the start of each attempt, so a repeat of the same message is announced
  // again.
  useEffect(() => {
    if (serverError) announce(serverError);
  }, [serverError]);

  return (
    <AuthScaffold>
      <AppName />

      {/* Launch couldn't reach the server but the refresh token is still on
          the device. Explain that rather than silently presenting a form that
          can't succeed offline — and offer the one-tap way back in. A neutral
          status, not an error: nothing has gone wrong. */}
      {offlineSession && (
        <View style={styles.offline}>
          <Badge label="Offline" tone="neutral" />
          <ThemedText themeColor="body">
            Your account is still on this device. Reconnect, then tap Try again — no need to
            sign in.
          </ThemedText>
          {retryFailed && (
            <ThemedText themeColor="muted">Still can&apos;t reach the server.</ThemedText>
          )}
          <SecondaryButton
            label={retrying ? 'Trying…' : 'Try again'}
            onPress={retry}
            disabled={retrying}
            loading={retrying}
          />
        </View>
      )}

      <AuthHeader title="Welcome back" subtitle="Sign in to start quoting." />

      <Section>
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
              autoComplete="current-password"
              textContentType="password"
              placeholder="Required"
              returnKeyType="go"
              onSubmitEditing={canSubmit ? () => onSubmit() : undefined}
            />
          )}
        />
      </Section>

      {/* Server-side failure (bad credentials / offline) sits above the
          button so it survives field edits until the next attempt. */}
      <View style={styles.actions}>
        {serverError && (
          <ThemedText themeColor="danger" accessibilityLiveRegion="polite">
            {serverError}
          </ThemedText>
        )}
        <PrimaryButton
          label="Sign in"
          onPress={onSubmit}
          disabled={!canSubmit}
          loading={submitting}
        />
      </View>

      <AuthSwitchLink prompt="Don't have an account yet?" action="Sign up" href="/sign-up" />
    </AuthScaffold>
  );
}

const styles = StyleSheet.create({
  offline: {
    gap: Spacing.two,
  },
  actions: {
    gap: Spacing.three,
  },
});
