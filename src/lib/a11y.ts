import { AccessibilityInfo } from 'react-native';

/**
 * Speak a message through VoiceOver/TalkBack without moving focus — e.g. the
 * first validation error when a form is submitted, or "Quote deleted". A no-op
 * when no screen reader is running.
 */
export function announce(message: string): void {
  AccessibilityInfo.announceForAccessibility(message);
}
