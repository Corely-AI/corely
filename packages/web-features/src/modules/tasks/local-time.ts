/** An instant as the value of a `datetime-local` input, in the time zone of this device. */
export function localValue(value: string | null): string {
  if (!value) {
    return "";
  }
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

/**
 * The instant of a `datetime-local` value, or `null` for a time this device cannot resolve, such
 * as an hour that daylight saving skips.
 */
export function localInstant(value: string): string | null {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) {
    return null;
  }
  const instant = date.toISOString();
  return localValue(instant) === value ? instant : null;
}

export const deviceTimezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
