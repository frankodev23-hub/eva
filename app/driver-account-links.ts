"use client";

import { useEffect, useState } from "react";
import { supabase } from "./client";

export type DriverAccount = { id: string; email: string; active: boolean; driver_role: boolean;
  locations: string[]; resource: string | null; link_label: string | null };
export type DriverResource = { id: string; name: string; label: string; location: string | null;
  active: boolean; employee: string | null; ambiguous: boolean };
type Directory = { accounts: DriverAccount[]; drivers: DriverResource[] };
const normalized = (loc: string) => loc.trim().toLocaleLowerCase();

export function driverAccountIssue(account: DriverAccount | undefined, location: string | null) {
  if (!account) return "No se encontró la cuenta dentro de esta empresa.";
  if (!account.active) return "La cuenta está inactiva.";
  if (!account.driver_role) return "La cuenta ya no tiene el rol Conductor.";
  if (!location) return "El conductor necesita una locación antes de vincular una cuenta.";
  if (!account.locations.some((loc) => normalized(loc) === normalized(location))) {
    return `Asigna ${location} a la cuenta en Equipo antes de vincularla.`;
  }
  return "";
}

export function useDriverLinkDirectory(companyId: string, enabled: boolean, revision = 0) {
  const [directory, setDirectory] = useState<Directory>();
  const [error, setError] = useState("");
  useEffect(() => {
    if (!enabled) return;
    const request = new AbortController();
    void supabase!.rpc("eva_driver_link_directory", { c: companyId }).abortSignal(request.signal).then(({ data, error }) => {
      if (request.signal.aborted) return;
      setError(error || !data ? "No se pudo consultar el directorio de vínculos." : "");
      if (data && !error) setDirectory(data as Directory);
    });
    return () => request.abort();
  }, [companyId, enabled, revision]);
  return { directory, error };
}
