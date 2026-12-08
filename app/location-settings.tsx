"use client";

import { usePortalText } from "./account-menu";
import { useEffect, useState, type FormEvent } from "react";
import { message, supabase } from "./client";
import { Icon } from "./eva-icon";

type LocationSetting = { location: string; location_code: string; address: string };

export function LocationSettings({ companyId, locations }: { companyId: string; locations: string[] }) {
  const t = usePortalText();
  const [settings, setSettings] = useState<LocationSetting[]>();
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setSettings(undefined);
    setError("");
    void supabase!.from("company_location_settings").select("location,location_code,address")
      .eq("company_id", companyId).then((result) => {
        if (!active) return;
        if (result.error) setError(result.error.message);
        else setSettings(result.data);
      });
    return () => { active = false; };
  }, [companyId]);

  const existing = settings?.find((item) => item.location === selected);
  const options = [...new Set([...locations, ...(settings ?? []).map(({ location }) => location)])].sort();

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const setting = { location: selected, location_code: String(data.get("code") ?? "").trim(), address: String(data.get("address") ?? "").trim() };
    setBusy(true); setError(""); setNotice("");
    try {
      const { error } = await supabase!.from("company_location_settings").upsert({ company_id: companyId, ...setting });
      if (error) throw new Error(error.message);
      setSettings((previous) => [...(previous ?? []).filter((item) => item.location !== selected), setting]);
      setNotice("Locación guardada.");
    } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  return <section className="card" aria-labelledby="location-settings-title">
    <h2 id="location-settings-title"><Icon name="mapPin" /> {t("Configuración de locaciones", "Location settings")}</h2>
    <label>{t("Locación", "Location")}<select value={selected} disabled={busy || !settings} onChange={(event) => { setSelected(event.target.value); setNotice(""); }}>
      <option value="">{t("Seleccionar locación", "Select a location")}</option>{options.map((location) => <option key={location}>{location}</option>)}
    </select></label>
    {selected && settings && <form className="row" key={selected} onSubmit={save}>
      <label>Código C<input name="code" maxLength={50} defaultValue={existing?.location_code} /></label>
      <label>{t("Dirección", "Address")}<input name="address" maxLength={500} defaultValue={existing?.address} /></label>
      <button disabled={busy}><Icon name="save" />{t("Guardar", "Save")}</button>
    </form>}
    {error && <p className="eva-feedback" role="alert">{error}</p>}{notice && <p className="eva-feedback" role="status">{notice}</p>}
  </section>;
}
