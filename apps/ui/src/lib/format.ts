// Local calendar days between two moments. Read as UTC dates, so a 23 or 25 hour day still counts as one.
const day = (at: number) => {
  const date = new Date(at);
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
};
const calendarDays = (from: number, to: number) => day(to) - day(from);

export function dayGroup(at: number, now: number) {
  const days = calendarDays(at, now);
  return days <= 0 ? "Today" : days === 1 ? "Yesterday" : "Previous";
}

// Repository.updated arrives as an ISO timestamp; the UI shows it relative to now.
export function relativeTime(iso: string, now = Date.now()): string {
  const minutes = Math.floor((now - Date.parse(iso)) / 60_000);
  if (Number.isNaN(minutes)) return "unknown";
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = calendarDays(Date.parse(iso), now);
  if (days < 2) return "yesterday";
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`;
  return `${Math.floor(days / 30)} months ago`;
}

// Age of a generation from its publish time (epoch ms); null means none yet. A future time (clock skew) reads "just now".
export const generationAge = (at: number, now = Date.now()) => relativeTime(new Date(at).toISOString(), now);
