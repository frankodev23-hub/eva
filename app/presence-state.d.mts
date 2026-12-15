export const PRESENCE_WINDOW_MS: number;
export function presenceState(sessions: {lastSeen:string; lastActive:string|null}[], now:number): {
  state:"online"|"away"|"offline"; sessions:number;
};
