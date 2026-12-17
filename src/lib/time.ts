export function defaultBookingRange() {
  const now = new Date();
  const start = new Date(now);
  start.setDate(start.getDate() + 1);
  start.setHours(9, 0, 0, 0);
  return { date: toDateInput(start), start: "09:00", duration: 120 };
}

export function toDateInput(date: Date) {
  const y = date.getFullYear(); const m = String(date.getMonth() + 1).padStart(2, "0"); const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function rangeFromInputs(date: string, start: string, duration: number) {
  const from = new Date(`${date}T${start}:00`);
  const to = new Date(from.getTime() + duration * 60_000);
  return { start: from.toISOString(), end: to.toISOString(), from, to };
}

export function formatDateTime(value: string) {
  return new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(value));
}

export function formatDay(value: string) {
  return new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric", weekday: "short" }).format(new Date(value));
}

export function formatTime(value: string) {
  return new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(value));
}

export function timeUntil(value: string) {
  const diff = new Date(value).getTime() - Date.now();
  const days = Math.floor(diff / 86400_000);
  const hours = Math.floor((diff % 86400_000) / 3600_000);
  if (diff < 0) return "已开始";
  if (days > 0) return `${days} 天后开始`;
  if (hours > 0) return `${hours} 小时后开始`;
  return "即将开始";
}
