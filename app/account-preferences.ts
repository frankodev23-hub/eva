export type Preferences = { theme: "light" | "dark" | "auto"; palette: string; customColors?: string[]; language: "es" | "en" };

export const defaultPreferences: Preferences = { theme: "light", palette: "neutral", language: "es" };
export const palettes = { neutral: "#171717", executive: "#047857", green: "#047857", violet: "#6746ad", pink: "#a62d68" };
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

const channels = (hex: string) => [1,3,5].map(offset=>parseInt(hex.slice(offset,offset+2),16));
const luminance = (color: number[]) => color.map(value=>value/255).map(value=>value<=.04045?value/12.92:((value+.055)/1.055)**2.4)
  .reduce((sum,value,index)=>sum+value*[.2126,.7152,.0722][index],0);
export const contrast = (a:string,b:string) => {
  const [low,high]=[luminance(channels(a)),luminance(channels(b))].sort((a,b)=>a-b);
  return (high+.05)/(low+.05);
};

export function paletteTokens(palette:string,dark:boolean) {
  const color=validHex(palette)?palette:palettes[palette as keyof typeof palettes]??palettes.neutral;
  const surface=dark?"#262626":"#f5f5f5";
  const destination=dark?255:0;
  let primary=palette==="neutral"&&dark?"#fafafa":color;
  for(let step=1;contrast(primary,surface)<4.5&&step<=100;step++){
    primary="#"+channels(color).map(value=>Math.round(value+(destination-value)*step/100).toString(16).padStart(2,"0")).join("");
  }
  const foreground=contrast(primary,"#ffffff")>=contrast(primary,"#000000")?"#ffffff":"#000000";
  return {primary,foreground};
}
