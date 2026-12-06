"use client";

import { createContext, useContext, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { InstallApp } from "./install-app";
import { Icon } from "./eva-icon";
import { supabase } from "./client";

export const PortalLanguage = createContext<"es" | "en">("es");
export function usePortalText() {
  const locale = useContext(PortalLanguage);
  return (es: string, en: string) => locale === "en" ? en : es;
}

type Preferences = { theme: "light" | "dark" | "auto"; palette: string; customColors?: string[]; language: "es" | "en" };
const defaults: Preferences = { theme: "auto", palette: "green", language: "es" };
export function AccountMenu({ userId, email, profile, setLanguage }: {
  userId: string; email: string; profile: { full_name?: string; phone?: string; eva_avatar?: boolean }; setLanguage: (language: "es" | "en") => void;
}) {
  const [prefs, setPrefs] = useState(defaults);
  const [newColor, setNewColor] = useState("#12685e");
  const [profileOpen, setProfileOpen] = useState(false);
  const [activePreference, setActivePreference] = useState<keyof Preferences>();
  const [photoName, setPhotoName] = useState("");
  const profileDialog = useRef<HTMLDialogElement>(null);
  const prefix = useId();

  useEffect(() => {
    if (profileOpen) profileDialog.current?.showModal();
  }, [profileOpen]);

  function openProfile() {
    setOpen(false);
    setActivePreference(undefined);
    setPhotoName("");
    setProfileError("");
    setProfileOpen(true);
  }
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
      document.documentElement.style.removeProperty("--eva-custom-palette");
      document.documentElement.style.removeProperty("--eva-custom-on-action");
      delete document.documentElement.dataset.palette;
      delete document.documentElement.dataset.theme;
      document.documentElement.lang = "es";
    };
  }, [storageKey, setLanguage]);

  useEffect(() => {
    if (!profile.eva_avatar) { setAvatar(undefined); return; }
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
    const custom = /^#[0-9a-f]{6}$/i.test(next.palette);
    root.dataset.palette = custom ? "custom" : next.palette;
    if (custom) {
      const channels = [1, 3, 5].map((index) => parseInt(next.palette.slice(index, index + 2), 16) / 255);
      const linear = channels.map((channel) => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4);
      const luminance = linear[0] * .2126 + linear[1] * .7152 + linear[2] * .0722;
      root.style.setProperty("--eva-custom-palette", next.palette);
      root.style.setProperty("--eva-custom-on-action", luminance > .179 ? "#000" : "#fff");
    } else {
      root.style.removeProperty("--eva-custom-palette");
      root.style.removeProperty("--eva-custom-on-action");
    }
    root.lang = next.language;
    setLanguage(next.language);
    window.dispatchEvent(new Event("eva-theme-change"));
  }
  function change<K extends keyof Preferences>(key: K, value: Preferences[K]) {
    const next = key === "palette" && typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value)
      ? { ...prefs, palette: value, customColors: [...new Set([...(prefs.customColors ?? []), value])] }
      : { ...prefs, [key]: value };
    setPrefs(next); apply(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* apply for current session */ }
  }
  const t = usePortalText();
  const name = profile.full_name?.trim() || email.split("@")[0] || "EVA";
  const preferences = {
    theme: { icon: "sun", title: t("Tema", "Theme"), options: { auto: t("Sistema", "System"), light: t("Claro", "Light"), dark: t("Oscuro", "Dark") } },
    palette: { icon: "settings", title: t("Color", "Color"), options: { green: t("Verde", "Green"), pink: t("Rosado", "Pink"), violet: t("Violeta", "Violet"), blue: t("Azul", "Blue") } },
    language: { icon: "globe", title: t("Idioma", "Language"), options: { es: "Español", en: "English" } },
  } as const;
  const preferenceKeys = ["theme", "palette", "language"] as const;

  function renderPreference<K extends "theme" | "palette" | "language">(key: K) {
    const { icon, title, options }: { icon: "sun" | "settings" | "globe"; title: string; options: Record<string, string> } = preferences[key];
    const expanded = activePreference === key;
    return <div key={key} className="eva-preference-control">
      <button type="button" className="secondary" title={title} aria-label={title}
        aria-expanded={expanded} aria-controls={`${prefix}-${key}`}
        onClick={() => setActivePreference(expanded ? undefined : key)}><Icon name={icon} /></button>
      {expanded && <div id={`${prefix}-${key}`} className="eva-preference-list" role="group" aria-label={title}>
        {Object.entries(key === "palette" ? {
          ...options, ...Object.fromEntries((prefs.customColors ?? []).map((color) => [color, color])),
        } : options).map(([value, label]) => <button type="button" key={value}
          aria-pressed={prefs[key] === value} onClick={() => {
            change(key, value as Preferences[K]);
            setActivePreference(undefined);
          }}>{key === "palette" && /^#[0-9a-f]{6}$/i.test(value) && <span className="eva-color-swatch" style={{ background: value }} />}{label}{prefs[key] === value && <Icon name="done" />}</button>)}
        {key === "palette" && <div className="eva-custom-color">
          <input type="color" value={newColor} aria-label={t("Color personalizado", "Custom color")} onChange={(event) => setNewColor(event.target.value)} />
          <button type="button" onClick={() => { change("palette", newColor); setActivePreference(undefined); }}>
            <Icon name="plus" />{t("Agregar color", "Add color")}
          </button>
        </div>}
      </div>}
    </div>;
  }

  return <div className="eva-account" onKeyDown={(event) => {
    if (event.key !== "Escape" || profileOpen) return;
    if (activePreference || open) event.stopPropagation();
    if (activePreference) setActivePreference(undefined);
    else setOpen(false);
  }}>
    <button type="button" className="secondary eva-mobile-profile" title={email} onClick={openProfile}>
      <Icon name="people" /><span>{t("Mi perfil", "My profile")}<small>{name}</small></span>
    </button>
    <button type="button" className="secondary eva-account-trigger" title={email} aria-label={t("Cuenta y preferencias", "Account and preferences")}
      aria-expanded={open} onClick={() => { setOpen(!open); setActivePreference(undefined); }}>
      {avatar ? <img className="eva-account-avatar" src={avatar} alt="" /> : <Icon name="people" />}<span>{name}</span>
    </button>
    <section className="eva-search-results eva-account-options eva-account-preferences" data-open={open}>
      <b className="eva-account-desktop">{email}</b>
      <button type="button" className="secondary eva-account-desktop" onClick={openProfile}><Icon name="people" />{t("Mi perfil", "My profile")}</button>
      <div className="eva-preference-actions">
        {preferenceKeys.map(renderPreference)}
        <button type="button" className="secondary eva-account-signout" title={t("Cerrar sesión", "Sign out")}
          aria-label={t("Cerrar sesión", "Sign out")} onClick={() => void supabase?.auth.signOut()}><Icon name="logout" /></button>
      </div>
      <InstallApp english={prefs.language === "en"} />
    </section>
    {profileOpen && <dialog ref={profileDialog} className="eva-profile-dialog" aria-labelledby={`${prefix}-profile`}
      onCancel={(event) => { event.preventDefault(); if (!saving) setProfileOpen(false); }}>
      <header>
        <h2 id={`${prefix}-profile`}>{t("Mi perfil", "My profile")}</h2>
        <button type="button" className="secondary" aria-label={t("Cerrar", "Close")} disabled={saving} onClick={() => setProfileOpen(false)}><Icon name="close" /></button>
      </header>
      <form onSubmit={(event) => void saveProfile(event)}>
        <div className="eva-profile-photo">
          <div className="eva-profile-picture">{avatar ? <img src={avatar} alt={t("Foto de perfil", "Profile photo")} /> : <Icon name="people" />}</div>
          <div className="eva-profile-photo-info">
            <small>{email}</small>
            <label className="eva-profile-upload">
              <Icon name="camera" /><span>{t("Cambiar foto", "Change photo")}</span>
              <input type="file" name="photo" accept="image/jpeg,image/png,image/webp" disabled={saving}
                onChange={(event) => setPhotoName(event.currentTarget.files?.[0]?.name ?? "")} />
            </label>
            {photoName && <small role="status">{photoName}</small>}
          </div>
        </div>
        <label>{t("Nombre completo", "Full name")}<input name="name" defaultValue={profile.full_name ?? ""} autoComplete="name" required maxLength={120} /></label>
        <label>{t("Teléfono", "Phone")}<input name="phone" type="tel" defaultValue={profile.phone ?? ""} autoComplete="tel" maxLength={40} /></label>
        {profileError && <p role="alert">{profileError}</p>}
        <footer><button className="secondary" type="button" disabled={saving} onClick={() => setProfileOpen(false)}>{t("Cancelar", "Cancel")}</button>
          <button disabled={saving} aria-busy={saving}><Icon name={saving ? "refresh" : "save"} />{t("Guardar", "Save")}</button></footer>
      </form>
    </dialog>}
  </div>;
}
