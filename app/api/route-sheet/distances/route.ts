import { createClient } from "@supabase/supabase-js";

type Destination = { customer_name: string; address: string | null };
type MatrixElement = {
  destinationIndex: number;
  condition?: string;
  status?: { code?: number };
  distanceMeters?: number;
};

function error(message: string, status: number) {
  return Response.json({ message }, { status });
}

export async function POST(request: Request) {
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) return error("Inicia sesión.", 401);

  const body = await request.json().catch(() => null);
  if (!body || typeof body.company_id !== "string" ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(body.company_id) ||
      typeof body.origin !== "string" || body.origin.trim().length < 5 || body.origin.length > 300 ||
      !Array.isArray(body.customers) || !body.customers.length || body.customers.length > 500 ||
      !body.customers.every((name: unknown) => typeof name === "string" && name.trim() && name.length <= 250)) {
    return error("Indica una dirección de salida y hasta 500 clientes de la hoja.", 400);
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !publishableKey) return error("Falta la configuración de Supabase.", 503);
  const db = createClient(url, publishableKey, {
    global: { headers: { Authorization: authorization } }, auth: { persistSession: false },
  });
  const auth = await db.auth.getUser(authorization.slice(7));
  if (auth.error || !auth.data.user) return error("Inicia sesión de nuevo.", 401);
  const { data: allowed } = await db.rpc("can_export_route_to_google", { target_company: body.company_id });
  if (allowed !== true) return error("Se requiere permiso de facturación o administración.", 403);

  const key = process.env.EVA_GOOGLE_MAPS_API_KEY;
  if (!key) return error("Falta configurar Google Maps para calcular distancias.", 503);
  const details = await db.rpc("billing_route_customer_details", {
    target_company: body.company_id, customer_names: [...new Set(body.customers)],
  });
  if (details.error) return error("No se pudieron leer las direcciones del catálogo de clientes.", 502);
  const destinations = new Map<string, string[]>();
  for (const item of details.data as Destination[]) {
    const address = item.address?.replace(/\s+/g, " ").trim();
    if (address && address.length <= 500) {
      destinations.set(address, [...(destinations.get(address) ?? []), item.customer_name]);
    }
  }
  const addresses = [...destinations.keys()];
  const distances: { customer: string; meters: number }[] = [];

  try {
    // The API allows at most 50 address waypoints per request, including the origin.
    for (let start = 0; start < addresses.length; start += 49) {
      const batch = addresses.slice(start, start + 49);
      const response = await fetch("https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix", {
        method: "POST",
        headers: {
          "Content-Type": "application/json", "X-Goog-Api-Key": key,
          "X-Goog-FieldMask": "destinationIndex,status,condition,distanceMeters",
        },
        body: JSON.stringify({
          origins: [{ waypoint: { address: body.origin.trim() } }],
          destinations: batch.map((address) => ({ waypoint: { address } })),
          travelMode: "DRIVE", regionCode: "US",
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) return error("Google Maps rechazó la consulta. Revisa la clave, la facturación y Routes API.", 502);
      const elements: MatrixElement[] = await response.json();
      for (const element of elements) {
        const meters = element.distanceMeters ?? 0;
        if (element.condition !== "ROUTE_EXISTS" || element.status?.code ||
            !Number.isFinite(meters) || meters < 0) continue;
        for (const customer of destinations.get(batch[element.destinationIndex ?? 0]) ?? []) {
          distances.push({ customer, meters });
        }
      }
    }
    return Response.json({ distances });
  } catch {
    return error("No se pudo calcular la distancia por carretera. Reintenta la consulta.", 502);
  }
}
