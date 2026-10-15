/**
 * Errors and user-facing wording for the estimate worker.
 *
 * Everything written to a row's `error` field or a failed tier slot is read by
 * the app and shown to the user, so it comes from USER_MESSAGES only. The
 * technical detail (HTTP status, which key is missing, validation errors) goes
 * to the Directus logger and never to the row: no stack traces, keys or
 * provider internals reach a phone.
 */

export const USER_MESSAGES = {
  unavailable: 'Estimates are unavailable right now. Please try again later.',
  badInput: 'This estimate is missing room details. Check the dimensions and try again.',
  photos: "We couldn't read one of your photos. Try again, or remove the photo.",
  generic: 'Something went wrong while preparing your estimate. Please try again.',
  allTiersFailed: "We couldn't prepare any packages for this job. Please try again.",
  tierFailed: "This package couldn't be prepared. Please try again.",
};

/**
 * A failure we anticipated, carrying both halves: `message` is the detail for
 * the log, `userMessage` is the safe wording for the row. Anything else that
 * gets thrown is treated as unexpected and shown as USER_MESSAGES.generic.
 */
export class EstimateError extends Error {
  constructor(detail, userMessage) {
    super(detail);
    this.name = 'EstimateError';
    this.userMessage = userMessage;
  }
}

export function userMessageFor(error) {
  return error instanceof EstimateError ? error.userMessage : USER_MESSAGES.generic;
}

// Log-friendly one-liner for any thrown value.
export function describeError(error) {
  return error instanceof Error ? error.message : String(error);
}
