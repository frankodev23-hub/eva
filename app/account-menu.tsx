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
const defaults: Preferences = { theme: "auto", palette: "blue", language: "es" };
const palettes = { blue: "#315ac4", green: "#12685e", violet: "#6746ad", pink: "#a62d68" };
const validHex = (color: unknown): color is string => typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color);

function readPreferences(value: unknown): Preferences {
  const input: Partial<Preferences> = value && typeof value === "object" ? value : {};
  return {
    theme: input.theme === "light" || input.theme === "dark" ? input.theme : "auto",
    language: input.language === "en" ? "en" : "es",
    palette: validHex(input.palette) || (typeof input.palette === "string" && Object.hasOwn(palettes, input.palette))
      ? input.palette : defaults.palette,
    customColors: Array.isArray(input.customColors) ? [...new Set(input.customColors.filter(validHex))].slice(0, 12) : [],
  };
}
export function AccountMenu({ userId, email, profile, setLanguage }: {
  userId: string; email: string; profile: { full_name?: string; phone?: string; eva_avatar?: boolean; eva_preferences?: unknown }; setLanguage: (language: "es" | "en") => void;
}) {
  const [open, setOpen] = useState(false);
  const [prefs, setPrefs] = useState(defaults);
  const [newColor, setNewColor] = useState("#12685e");
  const [profileOpen, setProfileOpen] = useState(false);
  const [draft, setDraft] = useState<Preferences>();
  const [preferencesError, setPreferencesError] = useState("");
  const [savingPreferences, setSavingPreferences] = useState(false);
  const preferencesDialog = useRef<HTMLDialogElement>(null);
  const account = useRef<HTMLDivElement>(null);
  const accountTrigger = useRef<HTMLButtonElement>(null);
  const [photoName, setPhotoName] = useState("");
  const profileDialog = useRef<HTMLDialogElement>(null);
  const prefix = useId();

  useEffect(() => {
    if (profileOpen) profileDialog.current?.showModal();
  }, [profileOpen]);

  useEffect(() => {
    if (draft) {
      if (!preferencesDialog.current?.open) preferencesDialog.current?.showModal();
    }
  }, [draft]);

  useEffect(() => {
    if (!open) return;
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !account.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);

  function openProfile() {
    setOpen(false);
    setPhotoName("");
    setProfileError("");
    setProfileOpen(true);
  }
  const [avatar, setAvatar] = useState<string>();
  const [profileError, setProfileError] = useState("");
  const [saving, setSaving] = useState(false);
  const [photoRevision, setPhotoRevision] = useState(0);
  const storageKey = `eva:preferences:${userId}`;
  const profilePreferences = JSON.stringify(profile.eva_preferences ?? null);
  useEffect(() => {
    let saved = defaults;
    try {
      saved = readPreferences(JSON.parse(profilePreferences) ?? JSON.parse(localStorage.getItem(storageKey) || "{}"));
    } catch { /* use defaults */ }
    setPrefs(saved);
    apply(saved);
    return () => {
      document.documentElement.style.removeProperty("--eva-custom-palette");
      document.documentElement.style.removeProperty("--eva-custom-on-action");
      delete document.documentElement.dataset.palette;
      delete document.documentElement.dataset.theme;
      document.documentElement.lang = "es";
    };
  }, [storageKey, setLanguage, profilePreferences]);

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
  function closePreferences() {
    preferencesDialog.current?.close();
    setDraft(undefined);
  }

  async function savePreferences(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || !supabase || savingPreferences) return;
    const next = validHex(draft.palette) ? {
      ...draft, customColors: [...new Set([draft.palette, ...(draft.customColors ?? [])])].slice(0, 12),
    } : draft;
    setSavingPreferences(true);
    setPreferencesError("");
    try {
      const { error } = await supabase.auth.updateUser({ data: { eva_preferences: next } });
      if (error) throw error;
      setPrefs(next);
      apply(next);
      try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* The account still retains the selection. */ }
      closePreferences();
    } catch {
      setPreferencesError(t("No se pudieron guardar las preferencias. Inténtalo de nuevo.", "Preferences could not be saved. Try again."));
    } finally { setSavingPreferences(false); }
  }

  const t = usePortalText();
  const name = profile.full_name?.trim() || email.split("@")[0] || "EVA";
  const paletteOptions = [
    { value: "blue", label: t("Azul", "Blue"), color: palettes.blue },
    { value: "green", label: t("Verde", "Green"), color: palettes.green },
    { value: "violet", label: t("Violeta", "Violet"), color: palettes.violet },
    { value: "pink", label: t("Rosado", "Pink"), color: palettes.pink },
    ...[...new Set([...(prefs.customColors ?? []), ...(validHex(draft?.palette) ? [draft.palette] : [])])]
      .map(color => ({ value: color, label: color, color })),
  ];

  return <div ref={account} className="eva-account" onKeyDown={(event) => {
    if (event.key !== "Escape" || profileOpen || draft || !open) return;
    event.stopPropagation();
    setOpen(false);
    accountTrigger.current?.focus();
  }}>
    <button type="button" className="secondary eva-mobile-profile" title={email} onClick={openProfile}>
      <Icon name="people" /><span>{t("Mi perfil", "My profile")}<small>{name}</small></span>
    </button>
    <button ref={accountTrigger} type="button" className="secondary eva-account-trigger" title={email} aria-label={t("Cuenta y preferencias", "Account and preferences")}
      aria-expanded={open} aria-controls={`${prefix}-account`} onClick={() => setOpen(!open)}>
      {avatar ? <img className="eva-account-avatar" src={avatar} alt="" /> : <Icon name="people" />}<span>{name}</span>
    </button>
    <section id={`${prefix}-account`} className="eva-search-results eva-account-options eva-account-preferences" data-open={open}>
      <b className="eva-account-desktop">{email}</b>
      <button type="button" className="secondary eva-account-desktop" onClick={openProfile}><Icon name="people" />{t("Mi perfil", "My profile")}</button>
      <div className="eva-account-actions">
        <button type="button" className="secondary" onClick={() => {
          setPreferencesError(""); setDraft(prefs);
          if (validHex(prefs.palette)) setNewColor(prefs.palette);
        }}><Icon name="settings" />{t("Preferencias", "Preferences")}</button>
        <button type="button" className="secondary eva-account-signout" title={t("Cerrar sesión", "Sign out")}
          aria-label={t("Cerrar sesión", "Sign out")} onClick={() => void supabase?.auth.signOut()}><Icon name="logout" /></button>
      </div>
      <InstallApp english={prefs.language === "en"} />
    </section>
    {draft && <dialog ref={preferencesDialog} className="eva-profile-dialog eva-preferences-dialog"
      aria-labelledby={`${prefix}-preferences`} onCancel={event => {
        event.preventDefault();
        if (!savingPreferences) closePreferences();
      }}>
      <header>
        <h2 id={`${prefix}-preferences`}>{t("Preferencias", "Preferences")}</h2>
        <button type="button" className="secondary" disabled={savingPreferences} aria-label={t("Cerrar", "Close")}
          onClick={closePreferences}><Icon name="close" /></button>
      </header>
      <form onSubmit={event => void savePreferences(event)}>
        <div className="eva-preference-fields">
          <label>{t("Tema", "Theme")}
            <select value={draft.theme} disabled={savingPreferences} onChange={event => setDraft({ ...draft, theme: event.target.value as Preferences["theme"] })}>
              <option value="auto">{t("Sistema", "System")}</option>
              <option value="light">{t("Claro", "Light")}</option>
              <option value="dark">{t("Oscuro", "Dark")}</option>
            </select>
          </label>
          <label>{t("Idioma", "Language")}
            <select value={draft.language} disabled={savingPreferences} onChange={event => setDraft({ ...draft, language: event.target.value as Preferences["language"] })}>
              <option value="es">Español</option><option value="en">English</option>
            </select>
          </label>
        </div>
        <fieldset className="eva-palette-options" disabled={savingPreferences}>
          <legend>{t("Color del sitio", "Site color")}</legend>
          {paletteOptions.map(({ value, label, color }) => <label key={value}>
            <input type="radio" name="palette" value={value} checked={draft.palette === value}
              onChange={() => setDraft({ ...draft, palette: value })} />
            <span className="eva-color-swatch" style={{ background: color }} aria-hidden="true" />{label}
          </label>)}
        </fieldset>
        <label className="eva-preference-custom">
          <input type="color" value={newColor} disabled={savingPreferences} onChange={event => {
            setNewColor(event.target.value);
            setDraft({ ...draft, palette: event.target.value });
          }} />{t("Color personalizado", "Custom color")}
        </label>
        {preferencesError && <p role="alert">{preferencesError}</p>}
        <footer>
          <button type="button" className="secondary" disabled={savingPreferences} onClick={closePreferences}>{t("Cancelar", "Cancel")}</button>
          <button type="submit" disabled={savingPreferences} aria-busy={savingPreferences}><Icon name="save" />{savingPreferences ? t("Guardando…", "Saving…") : t("Guardar preferencias", "Save preferences")}</button>
        </footer>
      </form>
    </dialog>}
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
