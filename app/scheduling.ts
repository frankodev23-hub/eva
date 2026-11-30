const hours: Record<string, number> = {
  una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7,
  ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12,
};
const months = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const weekdays = ["domingo", "lunes", "martes", "miercoles", "jueves", "viernes", "sabado"];

export function normalizeName(value: string) {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function schedulingIntent(text: string, now = new Date()) {
  const normalized = text.normalize("NFD").replace(/\p{Diacritic}/gu, "");
  const command = normalized.match(/^\s*(?:eva[,: ]+)?(?:por favor[,: ]+)?(llam(?:ar|a|ame)|(?:agenda|programa|crea|registra)(?:r|me)?\s+(?:una?\s+)?(?:llamada|cita|reunion)|(?:recuerdame|recordarme)\s+llamar)\b[,: ]*/i);
  if (!command) return null;

  const rest = normalized.slice(command[0].length);
  const time = /\ba\s+(?:la[s]?\s+)?(\d{1,2}|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce)(?::(\d{2})|\s+y\s+(media|cuarto))?\s*(?:(a\.?\s*m\.?|p\.?\s*m\.?)\b|de la (manana|tarde|noche)\b)?/i.exec(rest);
  const dateText = time ? rest.slice(0, time.index) + " ".repeat(time[0].length) + rest.slice(time.index + time[0].length) : rest;
  const day = /\b(pasado manana|manana|hoy|domingo|lunes|martes|miercoles|jueves|viernes|sabado)\b(?!\s*(?:market|store|supermarket)\b)/i.exec(dateText);
  const dateLiteral = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(rest);
  const namedDate = /\b(\d{1,2}) de (enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)(?: de (\d{4}))?\b/i.exec(rest);
  const positions = [time?.index, day?.index, dateLiteral?.index, namedDate?.index].filter((n): n is number => n !== undefined);
  const customer = rest.slice(0, positions.length ? Math.min(...positions) : rest.length)
    .replace(/^(?:(?:con|a)\s+)?(?:(?:el|la|al)\s+)?(?:cliente\s+|cliente$)?(?:de\s+)?/i, "")
    .replace(/\s+(?:a|el|para|con|al|la)\s*$/i, "").replace(/^[\s,.:]+|[\s,.:!?]+$/g, "");
  const type = /reunion/i.test(command[0]) ? "Reunión" : /cita/i.test(command[0]) ? "Cita" : "Llamar";
  const due = new Date(now);
  due.setSeconds(0, 0);

  if (dateLiteral) {
    due.setFullYear(Number(dateLiteral[1]), Number(dateLiteral[2]) - 1, Number(dateLiteral[3]));
    if (due.getMonth() !== Number(dateLiteral[2]) - 1 || due.getDate() !== Number(dateLiteral[3])) {
      return { type, customer, due: null };
    }
  } else if (namedDate) {
    const month = months.indexOf(namedDate[2].toLowerCase());
    const year = Number(namedDate[3] || now.getFullYear());
    due.setFullYear(year, month, Number(namedDate[1]));
    if (due.getMonth() !== month || due.getDate() !== Number(namedDate[1])) return { type, customer, due: null };
    if (!namedDate[3] && (month < now.getMonth() || (month === now.getMonth() && due.getDate() < now.getDate()))) {
      due.setFullYear(year + 1);
    }
  } else if (day) {
    const word = day[1].toLowerCase();
    const weekday = weekdays.indexOf(word);
    const offset = word === "pasado manana" ? 2 : word === "manana" ? 1 : word === "hoy" ? 0
      : (weekday + 7 - now.getDay()) % 7;
    due.setDate(due.getDate() + offset);
  }
  if (time) {
    let hour = hours[time[1].toLowerCase()] ?? Number(time[1]);
    const minute = time[2] ? Number(time[2]) : time[3]?.toLowerCase() === "media" ? 30 : time[3] ? 15 : 0;
    const period = (time[4] || time[5] || "").toLowerCase();
    if (hour > 23 || minute > 59 || (period && (hour < 1 || hour > 12))) return { type, customer, due: null };
    if (period) hour = hour % 12 + (/^p|tarde|noche/.test(period) ? 12 : 0);
    due.setHours(hour, minute, 0, 0);
    if (due <= now && !dateLiteral && !namedDate && !day) {
      if (!period && hour >= 1 && hour < 12) due.setHours(hour + 12);
      if (due <= now) due.setDate(due.getDate() + 1);
    }
    if (due <= now && day && weekdays.includes(day[1].toLowerCase())) due.setDate(due.getDate() + 7);
  } else if (dateLiteral || namedDate || day) {
    due.setHours(9, 0, 0, 0);
    if (due <= now && day?.[1].toLowerCase() === "hoy") return { type, customer, due: new Date(now.getTime() + 30 * 60_000) };
    if (due <= now && day && weekdays.includes(day[1].toLowerCase())) due.setDate(due.getDate() + 7);
  } else {
    due.setTime(Math.ceil((now.getTime() + 1) / (30 * 60_000)) * 30 * 60_000);
  }
  return { type, customer, due: due > now ? due : null };
}
