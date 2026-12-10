// Calendar-date helpers for the create form. Everything is in UTC because the backend judges subscription dates by the UTC calendar day.

const DAY_MS = 86_400_000

/** Today's UTC date as YYYY-MM-DD. */
export const todayUtcIso = (now: Date = new Date()): string => now.toISOString().slice(0, 10)

/** `iso` plus whole days, as YYYY-MM-DD. */
export const addDaysUtc = (iso: string, days: number): string => new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
