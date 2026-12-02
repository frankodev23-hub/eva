const states = new Set(
  "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY AS GU MP PR VI AA AE AP".split(" "),
);

export function routeZoneKey(address: string | null): string | null {
  const parts = address?.trim().match(/^([\s\S]*?)[\s,]+([A-Z]{2})[\s,]+(\d{5})(?:-\d{4})?(?:[\s,]+(?:US|USA|United States(?: of America)?))?[\s,]*$/i);
  if (!parts) return null;
  const state = parts[2].toUpperCase();
  if (!states.has(state)) return null;
  const lines = parts[1].split(/[,\r\n]+/).map((line) => line.trim()).filter(Boolean);
  if (!lines.length) return null;
  const city = lines.length > 1 ? lines.pop() : "";
  const street = lines.find((line) => /^\d+\b/.test(line)) ?? lines[0];
  const numbered = street.match(/^(\d+)\s+(.+)$/);
  return [state, parts[3], city, numbered?.[2] ?? street, numbered?.[1] ?? ""].join(" | ");
}
