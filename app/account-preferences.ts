export type Preferences = { theme: "light" | "dark" | "auto"; palette: string; customColors?: string[]; language: "es" | "en" };

export const defaultPreferences: Preferences = { theme: "light", palette: "executive", language: "es" };
export const palettes = { executive: "#047857", green: "#047857", violet: "#6746ad", pink: "#a62d68" };
export const validHex = (color: unknown): color is string => typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color);
export const preferenceKey = (userId: string) => `eva:preferences:${userId}`;

export function accountPreferences(profile: unknown, userId: string, storage: Pick<Storage, "getItem">) {
  let value = profile;
  if (value == null) {
    try {
      value = JSON.parse(storage.getItem(preferenceKey(userId)) ?? "null");
    } catch { value = null; }
  }
  const input: Partial<Preferences> = value && typeof value === "object" ? value : {};
  return {
    theme: input.theme === "auto" || input.theme === "dark" ? input.theme : defaultPreferences.theme,
    language: input.language === "en" ? "en" : defaultPreferences.language,
    palette: validHex(input.palette) || (typeof input.palette === "string" && Object.hasOwn(palettes, input.palette))
      ? input.palette : defaultPreferences.palette,
    customColors: Array.isArray(input.customColors) ? [...new Set(input.customColors.filter(validHex))].slice(0, 12) : [],
  } satisfies Preferences;
}
