import { type ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  View,
  type AccessibilityRole,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { MinTouchTarget, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { keyClick } from '@/lib/haptics';

type KeyProps = {
  onPress: () => void;
  children: ReactNode;
  /**
   * @deprecated The skeuomorphic key variants are gone — every `Key` is now a
   * plain pressable. Accepted (and ignored) until the screen passes remove it.
   */
  variant?: 'chassis' | 'accent' | 'ghost';
  disabled?: boolean;
  /** Layout for the outer touch target (flex, margins, width). */
  style?: StyleProp<ViewStyle>;
  /** Shape of the pressable face (padding, radius, alignment). */
  faceStyle?: StyleProp<ViewStyle>;
  accessibilityRole?: AccessibilityRole;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  accessibilityState?: { selected?: boolean; checked?: boolean; busy?: boolean };
  hitSlop?: number;
};

/**
 * The base pressable for icon buttons, rows and anything that isn't a labelled
 * `Button`. At least 44×44pt, dims while pressed (an opacity change, so it's
 * fine under Reduce Motion), and fires no haptic — haptics are reserved for
 * primary actions.
 */
export function Key({
  onPress,
  children,
  disabled,
  style,
  faceStyle,
  accessibilityRole = 'button',
  accessibilityLabel,
  accessibilityHint,
  accessibilityState,
  hitSlop,
}: KeyProps) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={hitSlop}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!disabled, ...accessibilityState }}
      style={style}>
      {({ pressed }) => (
        <View
          style={[
            styles.face,
            pressed && !disabled && styles.pressed,
            disabled && styles.keyDisabled,
            faceStyle,
          ]}>
          {children}
        </View>
      )}
    </Pressable>
  );
}

export type ButtonVariant = 'primary' | 'secondary' | 'plain' | 'destructive';

type ButtonProps = {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  /** Shows a spinner beside the label and marks the button busy. */
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
  /** Overrides the spoken label when the visible one needs context. */
  accessibilityLabel?: string;
  accessibilityHint?: string;
};

/**
 * A labelled button.
 *
 * primary      ink fill, background-coloured label (inverts in dark mode); the
 *              one main action. Light haptic on press.
 * secondary    surface fill with an outline; the alternative action.
 * plain        text only; tertiary actions.
 * destructive  text only in `danger`; delete, discard.
 *
 * Disabled buttons keep a readable label (muted text, not faded opacity), and a
 * loading button keeps its label so it never loses its accessible name.
 */
export function Button({
  label,
  onPress,
  variant = 'primary',
  disabled,
  loading,
  style,
  accessibilityLabel,
  accessibilityHint,
}: ButtonProps & { variant?: ButtonVariant }) {
  const theme = useTheme();
  const inactive = !!disabled || !!loading;
  const filled = variant === 'primary' || variant === 'secondary';

  // Face and label colours per variant, with a readable disabled look.
  const face: ViewStyle =
    variant === 'primary'
      ? inactive && !loading
        ? { backgroundColor: 'transparent', borderColor: theme.inputBorder, borderWidth: 1 }
        : { backgroundColor: theme.ink }
      : variant === 'secondary'
        ? { backgroundColor: theme.surface, borderColor: theme.inputBorder, borderWidth: 1 }
        : {};
  // A loading primary keeps its ink fill, so its label keeps the fill's colour.
  const labelColor = disabled && !loading
    ? 'muted'
    : variant === 'primary'
      ? 'background'
      : variant === 'destructive'
        ? 'danger'
        : 'ink';

  return (
    <Pressable
      onPress={() => {
        if (variant === 'primary') keyClick();
        onPress();
      }}
      disabled={inactive}
      hitSlop={filled ? undefined : Spacing.one}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: inactive, busy: !!loading }}
      style={style}>
      {({ pressed }) => (
        <View
          style={[
            styles.button,
            filled ? styles.filled : styles.unfilled,
            face,
            pressed && styles.pressed,
          ]}>
          {loading && (
            <ActivityIndicator
              color={variant === 'primary' ? theme.background : theme.ink}
              accessibilityElementsHidden
            />
          )}
          <ThemedText type="button" themeColor={labelColor} style={styles.label}>
            {label}
          </ThemedText>
        </View>
      )}
    </Pressable>
  );
}

/** The screen's main action: ink fill. */
export function PrimaryButton(props: ButtonProps) {
  return <Button {...props} variant="primary" />;
}

/** The alternative action: outlined. */
export function SecondaryButton(props: ButtonProps) {
  return <Button {...props} variant="secondary" />;
}

/**
 * A tertiary action (skip, cancel, sign out). `tone="danger"` makes it the
 * destructive variant: red text, still no fill, so it never competes with the
 * primary action.
 */
export function TextButton({
  tone = 'default',
  ...props
}: ButtonProps & { tone?: 'default' | 'danger' }) {
  return <Button {...props} variant={tone === 'danger' ? 'destructive' : 'plain'} />;
}

const styles = StyleSheet.create({
  face: {
    minHeight: MinTouchTarget,
    minWidth: MinTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.6,
  },
  // Icon keys (steppers, close) dim when unavailable. Labelled text should use
  // `Button`, whose disabled label stays at full contrast.
  keyDisabled: {
    opacity: 0.4,
  },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
    minWidth: MinTouchTarget,
    borderRadius: Radius.lg,
  },
  filled: {
    minHeight: 50,
    paddingHorizontal: Spacing.four,
    paddingVertical: Spacing.two,
  },
  unfilled: {
    minHeight: MinTouchTarget,
    paddingHorizontal: Spacing.three,
  },
  label: {
    // Long labels at large text sizes wrap instead of clipping.
    flexShrink: 1,
    textAlign: 'center',
  },
});
