"use client";

import { createContext, useContext, useEffect, useState, type FormEvent } from "react";
import { Icon } from "./eva-icon";
import { supabase } from "./client";

export const PortalLanguage = createContext<"es" | "en">("es");
export function usePortalText() {
  const locale = useContext(PortalLanguage);
  return (es: string, en: string) => locale === "en" ? en : es;
}

type Preferences = { theme: "light" | "dark" | "auto"; palette: "green" | "pink" | "violet" | "blue"; language: "es" | "en" };
const defaults: Preferences = { theme: "auto", palette: "green", language: "es" };
export function AccountMenu({ userId, email, profile, setLanguage }: {
  userId: string; email: string; profile: { full_name?: string; phone?: string; eva_avatar?: boolean }; setLanguage: (language: "es" | "en") => void;
}) {
  const [prefs, setPrefs] = useState(defaults);
  const [profileOpen, setProfileOpen] = useState(false);
  const [avatar, setAvatar] = useState<string>();
  const [profileError, setProfileError] = useState("");
  const [saving, setSaving] = useState(false);
  const [photoRevision, setPhotoRevision] = useState(0);
  const [open, setOpen] = useState(false);
  const storageKey = `eva:preferences:${userId}`;
  useEffect(() => {
    let saved = defaults;
    try { saved = { ...defaults, ...JSON.parse(localStorage.getItem(storageKey) || "{}") }; } catch { /* use defaults */ }
    setPrefs(saved);
    apply(saved);
    return () => {
      delete document.documentElement.dataset.palette;
      delete document.documentElement.dataset.theme;
      document.documentElement.lang = "es";
    };
  }, [storageKey, setLanguage]);

  useEffect(() => {
    if (!profile.eva_avatar) return;
    let active = true;
    void supabase!.storage.from("eva-profile-photos").createSignedUrl(userId + "/avatar", 3600).then(({ data }) => {
      if (active && data) setAvatar(data.signedUrl);
    });
    return () => { active = false; };
  }, [userId, photoRevision, profile.eva_avatar]);

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const fullName = String(data.get("name") ?? "").trim();
    const phone = String(data.get("phone") ?? "").trim();
    const photo = data.get("photo");
    setProfileError(""); setSaving(true);
    try {
      const hasPhoto = photo instanceof File && photo.size > 0;
      if (!fullName) throw new Error(t("Escribe tu nombre.", "Enter your name."));
      if (hasPhoto) {
        if (!["image/jpeg", "image/png", "image/webp"].includes(photo.type) || photo.size > 2 * 1024 * 1024) {
          throw new Error(t("Usa una foto JPG, PNG o WebP de hasta 2 MB.", "Use a JPG, PNG or WebP photo up to 2 MB."));
        }
        const result = await supabase!.storage.from("eva-profile-photos").upload(userId + "/avatar", photo, { upsert: true });
        if (result.error) throw new Error(result.error.message);
      }
      const result = await supabase!.auth.updateUser({ data: { full_name: fullName, phone, eva_avatar: hasPhoto || Boolean(profile.eva_avatar) } });
      if (result.error) throw new Error(result.error.message);
      setPhotoRevision((value) => value + 1); setProfileOpen(false);
    } catch (reason) { setProfileError(reason instanceof Error ? reason.message : t("No se guardó el perfil.", "Profile could not be saved.")); }
    finally { setSaving(false); }
  }

  function apply(next: Preferences) {
    const root = document.documentElement;
    if (next.theme === "auto") delete root.dataset.theme;
    else root.dataset.theme = next.theme;
    root.dataset.palette = next.palette;
    root.lang = next.language;
    setLanguage(next.language);
    window.dispatchEvent(new Event("eva-theme-change"));
  }
  function change<K extends keyof Preferences>(key: K, value: Preferences[K]) {
    const next = { ...prefs, [key]: value };
    setPrefs(next); apply(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* apply for current session */ }
  }
  const t = usePortalText();
  const name = profile.full_name?.trim() || email.split("@")[0] || "EVA";
  return <div className="eva-account" onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }}>
    <button type="button" className="secondary" title={email} aria-label={t("Cuenta y preferencias", "Account and preferences")}
      aria-expanded={open} onClick={() => setOpen(!open)}>{avatar ? <img className="eva-account-avatar" src={avatar} alt="" /> : <Icon name="people" />}<span>{name}</span></button>
    {open && <section className="eva-search-results eva-account-options">
      <b>{email}</b>
      <button type="button" className="secondary" onClick={() => { setOpen(false); setProfileOpen(true); }}><Icon name="people" />{t("Mi perfil", "My profile")}</button>
      <label>{t("Tema", "Theme")}<select value={prefs.theme} onChange={(event) => change("theme", event.target.value as Preferences["theme"])}>
        <option value="auto">{t("Sistema", "System")}</option><option value="light">{t("Claro", "Light")}</option><option value="dark">{t("Oscuro", "Dark")}</option>
      </select></label>
      <label>{t("Color", "Color")}<select value={prefs.palette} onChange={(event) => change("palette", event.target.value as Preferences["palette"])}>
        <option value="green">{t("Verde", "Green")}</option><option value="pink">{t("Rosado", "Pink")}</option>
        <option value="violet">{t("Violeta", "Violet")}</option><option value="blue">{t("Azul", "Blue")}</option>
      </select></label>
      <label>{t("Idioma", "Language")}<select value={prefs.language} onChange={(event) => change("language", event.target.value as Preferences["language"])}>
        <option value="es">Español</option><option value="en">English</option>
      </select></label>
      <button type="button" className="secondary" onClick={() => void supabase?.auth.signOut()}><Icon name="logout" />{t("Cerrar sesión", "Sign out")}</button>
    </section>}
    {profileOpen && <div className="eva-search-results eva-account-options" role="dialog" aria-label={t("Mi perfil", "My profile")}>
      <div className="eva-dashboard-heading"><b>{t("Mi perfil", "My profile")}</b>
        <button type="button" className="secondary" aria-label={t("Cerrar", "Close")} onClick={() => setProfileOpen(false)}><Icon name="close" /></button>
      </div>
      {avatar && <img className="eva-profile-avatar" src={avatar} alt={t("Foto de perfil", "Profile photo")} />}
      <form className="stack" onSubmit={(event) => void saveProfile(event)}>
        <label>{t("Nombre completo", "Full name")}<input name="name" defaultValue={profile.full_name ?? ""} autoComplete="name" required maxLength={120} /></label>
        <label>{t("Teléfono", "Phone")}<input name="phone" type="tel" defaultValue={profile.phone ?? ""} autoComplete="tel" maxLength={40} /></label>
        <label>{t("Foto de perfil", "Profile photo")}<input type="file" name="photo" accept="image/jpeg,image/png,image/webp" /></label>
        {profileError && <p role="alert">{profileError}</p>}
        <button disabled={saving} aria-busy={saving}><Icon name={saving ? "refresh" : "save"} />{t("Guardar", "Save")}</button>
      </form>
    </div>}

  </div>;
}
