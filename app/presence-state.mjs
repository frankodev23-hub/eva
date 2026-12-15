export const PRESENCE_WINDOW_MS = 5 * 60_000;

export function presenceState(sessions, now) {
  const active = sessions.filter(session => now - Date.parse(session.lastSeen) < PRESENCE_WINDOW_MS);
  const state = !active.length ? "offline" : active.some(session =>
    session.lastActive && now - Date.parse(session.lastActive) < PRESENCE_WINDOW_MS) ? "online" : "away";
  return { state, sessions: active.length };
}
