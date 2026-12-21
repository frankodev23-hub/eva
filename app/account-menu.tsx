"use client";

import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { SharedModal } from "./shared-modal";
import { DialogClose } from "./ui/shadcn/dialog";
import { Input } from "./ui/shadcn/input";
import { Field, FieldLabel } from "./ui/shadcn/field";
import { RadioGroup, RadioGroupItem } from "./ui/shadcn/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/shadcn/select";
import { Avatar, AvatarFallback, AvatarImage } from "./ui/shadcn/avatar";
import { Button } from "./ui/shadcn/button";
import { ActionTooltip } from "./ui/action-tooltip";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "./ui/shadcn/dropdown-menu";
import { InstallApp } from "./install-app";
import { disableDevicePush, PushSettings } from "./push-settings";
import { Icon } from "./eva-icon";
import { demoMode } from "./demo-read";
import { supabase } from "./client";
import { accountPreferences, defaultPreferences, paletteTokens, palettes, preferenceKey, validHex, type Preferences } from "./account-preferences";

export const PortalLanguage = createContext<"es" | "en">("es");
export function usePortalText() {
  const locale = useContext(PortalLanguage);
  return useCallback((es: string, en: string) => locale === "en" ? en : es, [locale]);
}

export function AccountMenu({ userId, email, profile, setLanguage }: {
  userId: string; email: string; profile: { full_name?: string; phone?: string; eva_avatar?: boolean; eva_preferences?: unknown }; setLanguage: (language: "es" | "en") => void;
}) {
  const [pushOpen, setPushOpen] = useState(false);
  const [open, setOpen] = useState(false);
  const [prefs, setPrefs] = useState(defaultPreferences);
  const [newColor, setNewColor] = useState("#12685e");
  const [profileOpen, setProfileOpen] = useState(false);
  const [draft, setDraft] = useState<Preferences>();
  const [preferencesError, setPreferencesError] = useState("");
  const [savingPreferences, setSavingPreferences] = useState(false);
  const [photoName, setPhotoName] = useState("");
  const accountMounted = useRef(false);
  const prefix = useId();

  useEffect(() => {
    function showPreferences() {
      setPreferencesError("");
      setDraft(prefs);
      if (validHex(prefs.palette)) setNewColor(prefs.palette);
    }
    window.addEventListener("eva-open-preferences", showPreferences);
    return () => window.removeEventListener("eva-open-preferences", showPreferences);
  }, [prefs]);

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
  const storageKey = preferenceKey(userId);
  const profilePreferences = JSON.stringify(profile.eva_preferences ?? null);
  useEffect(() => {
    accountMounted.current = true;
    return () => { accountMounted.current = false; };
  }, []);
  useEffect(() => {
    const saved = accountPreferences(JSON.parse(profilePreferences), userId, { getItem: (key) => localStorage.getItem(key) });
    setPrefs(saved);
    apply(saved);
    return () => {
      for(const key of ["--eva-site-primary","--eva-site-foreground"]) document.documentElement.style.removeProperty(key);
      delete document.documentElement.dataset.palette;
      document.documentElement.dataset.theme = "light";
      document.documentElement.lang = "es";
      setLanguage("es");
      window.dispatchEvent(new Event("eva-theme-change"));
    };
  }, [userId, setLanguage, profilePreferences]);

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
    root.dataset.theme = next.theme;
    const tokens=paletteTokens(next.palette,next.theme==="dark" || next.theme==="auto"&&window.matchMedia("(prefers-color-scheme: dark)").matches);
    root.dataset.palette=validHex(next.palette)?"custom":next.palette;
    root.style.setProperty("--eva-site-primary",tokens.primary);
    root.style.setProperty("--eva-site-foreground",tokens.foreground);
    root.lang = next.language;
    setLanguage(next.language);
    window.dispatchEvent(new Event("eva-theme-change"));
  }
  useEffect(()=>{
    const media=window.matchMedia("(prefers-color-scheme: dark)");
    const update=()=>apply(draft??prefs);
    update();
    media.addEventListener("change",update);
    return ()=>media.removeEventListener("change",update);
  },[draft,prefs]);

  function closePreferences() {
    apply(prefs);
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
      const { data: sessionData } = await supabase.auth.getSession();
      if (sessionData.session?.user.id !== userId) throw new Error("La sesión cambió.");
      const { data, error } = await supabase.auth.updateUser({ data: { eva_preferences: next } });
      if (error) throw error;
      if (!accountMounted.current || data.user?.id !== userId) return;
      setPrefs(next);
      apply(next);
      try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* The account still retains the selection. */ }
      setDraft(undefined);
    } catch {
      setPreferencesError(t("No se pudieron guardar las preferencias. Inténtalo de nuevo.", "Preferences could not be saved. Try again."));
    } finally { setSavingPreferences(false); }
  }

  const t = usePortalText();
  const name = profile.full_name?.trim() || email.split("@")[0] || "EVA";
  const paletteOptions = [
    { value: "neutral", label: t("Negro neutro","Neutral black"), color: palettes.neutral },
    { value: "executive", label: t("Verde esmeralda", "Emerald green"), color: palettes.executive },
    { value: "violet", label: t("Violeta", "Violet"), color: palettes.violet },
    { value: "pink", label: t("Rosado", "Pink"), color: palettes.pink },
    ...[...new Set([...(prefs.customColors ?? []), ...(validHex(draft?.palette) ? [draft.palette] : [])])]
      .map(color => ({ value: color, label: color, color })),
  ];

  return <div className="eva-account">
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <ActionTooltip label={t("Cuenta y preferencias", "Account and preferences")}><DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className="eva-account-trigger"
          aria-label={t("Cuenta y preferencias", "Account and preferences")}>
          <Avatar className="size-7">
            {avatar && <AvatarImage src={avatar} alt=""/>}
            <AvatarFallback className="bg-primary text-[10px] font-semibold text-primary-foreground">
              {name.trim().split(/\s+/).slice(0,2).map((part) => part[0]?.toUpperCase()).join("") || "EV"}
            </AvatarFallback>
          </Avatar>
        </Button>
      </DropdownMenuTrigger></ActionTooltip>
      <DropdownMenuContent align="end" className="eva-chrome-menu w-56">
        <DropdownMenuLabel className="wrap-break-word">{email}</DropdownMenuLabel>
        <DropdownMenuSeparator/>
        <DropdownMenuItem onSelect={openProfile}><Icon name="people"/>{t("Mi perfil", "My profile")}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => {
          setPreferencesError(""); setDraft(prefs);
          if (validHex(prefs.palette)) setNewColor(prefs.palette);
        }}><Icon name="settings"/>{t("Preferencias", "Preferences")}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setPushOpen(true)}>
          <Icon name="bell"/>{t("Notificaciones push", "Push notifications")}
        </DropdownMenuItem>
        <InstallApp english={prefs.language === "en"}/>
        <DropdownMenuSeparator/>
        {!demoMode && <DropdownMenuItem onSelect={() => location.assign("/password?profile=1")}>{t("Cambiar contraseña", "Change password")}</DropdownMenuItem>}
        <DropdownMenuItem onSelect={async () => {
          await disableDevicePush().catch(() => undefined);
          await supabase?.auth.signOut();
        }}><Icon name="logout"/>{t("Cerrar sesión", "Sign out")}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    {pushOpen && <PushSettings t={t} onClose={() => setPushOpen(false)} />}
    {draft && <SharedModal title={t("Preferencias", "Preferences")} onClose={closePreferences} busy={savingPreferences} className="eva-preferences-dialog">
      <form onSubmit={event => void savePreferences(event)}>
        <div className="eva-preference-fields">
          <Field><FieldLabel htmlFor={`${prefix}-theme`}>{t("Tema", "Theme")}</FieldLabel>
            <Select value={draft.theme} disabled={savingPreferences} onValueChange={(theme) => setDraft({ ...draft, theme: theme as Preferences["theme"] })}>
              <SelectTrigger id={`${prefix}-theme`}><SelectValue/></SelectTrigger>
              <SelectContent><SelectItem value="light">{t("Claro", "Light")}</SelectItem>
                <SelectItem value="dark">{t("Oscuro", "Dark")}</SelectItem><SelectItem value="auto">{t("Sistema", "System")}</SelectItem></SelectContent>
            </Select>
          </Field>
          <Field><FieldLabel htmlFor={`${prefix}-language`}>{t("Idioma", "Language")}</FieldLabel>
            <Select value={draft.language} disabled={savingPreferences} onValueChange={(language) => setDraft({ ...draft, language: language as Preferences["language"] })}>
              <SelectTrigger id={`${prefix}-language`}><SelectValue/></SelectTrigger>
              <SelectContent><SelectItem value="es">Español</SelectItem><SelectItem value="en">English</SelectItem></SelectContent>
            </Select>
          </Field>
        </div>
        <fieldset className="eva-palette-options" disabled={savingPreferences}>
          <legend>{t("Color del sitio", "Site color")}</legend>
          <RadioGroup value={draft.palette} onValueChange={(palette) => setDraft({ ...draft, palette })}>
            {paletteOptions.map(({ value, label, color }, index) => <FieldLabel key={value} htmlFor={`${prefix}-palette-${index}`}>
              <RadioGroupItem id={`${prefix}-palette-${index}`} value={value}/>
              <span className="eva-color-swatch" style={{ background: color }} aria-hidden="true"/>{label}
            </FieldLabel>)}
          </RadioGroup>
        </fieldset>
        <label className="eva-preference-custom">
          <Input type="color" value={newColor} disabled={savingPreferences} onChange={event => {
            setNewColor(event.target.value);
            setDraft({ ...draft, palette: event.target.value });
          }} />{t("Color personalizado", "Custom color")}
        </label>
        {preferencesError && <p role="alert">{preferencesError}</p>}
        <footer>
          <Button type="button" variant="outline" disabled={savingPreferences} onClick={closePreferences}>{t("Cancelar", "Cancel")}</Button>
          <Button type="submit" disabled={savingPreferences} aria-busy={savingPreferences}><Icon name="save" />{savingPreferences ? t("Guardando…", "Saving…") : t("Guardar preferencias", "Save preferences")}</Button>
        </footer>
      </form>
    </SharedModal>}
    {profileOpen && <SharedModal title={t("Mi perfil", "My profile")} onClose={() => setProfileOpen(false)} busy={saving} guard>
      <form onSubmit={(event) => void saveProfile(event)}>
        <div className="eva-profile-photo">
          <div className="eva-profile-picture">{avatar ? <img src={avatar} alt={t("Foto de perfil", "Profile photo")} /> : <Icon name="people" />}</div>
          <div className="eva-profile-photo-info">
            <small>{email}</small>
            <label className="eva-profile-upload">
              <Icon name="camera" /><span>{t("Cambiar foto", "Change photo")}</span>
              <Input type="file" name="photo" accept="image/jpeg,image/png,image/webp" disabled={saving}
                onChange={(event) => setPhotoName(event.currentTarget.files?.[0]?.name ?? "")} />
            </label>
            {photoName && <small role="status">{photoName}</small>}
          </div>
        </div>
        <label>{t("Nombre completo", "Full name")}<Input name="name" defaultValue={profile.full_name ?? ""} autoComplete="name" required maxLength={120} /></label>
        <label>{t("Teléfono", "Phone")}<Input name="phone" type="tel" defaultValue={profile.phone ?? ""} autoComplete="tel" maxLength={40} /></label>
        {profileError && <p role="alert">{profileError}</p>}
        <footer><DialogClose asChild><Button variant="outline" type="button" disabled={saving}>{t("Cancelar", "Cancel")}</Button></DialogClose>
          <Button type="submit" disabled={saving} aria-busy={saving}><Icon name={saving ? "refresh" : "save"} />{t("Guardar", "Save")}</Button></footer>
      </form>
    </SharedModal>}
  </div>;
}
