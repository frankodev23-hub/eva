"use client";

import {
  Children, Fragment, cloneElement, isValidElement, useEffect, useId, useRef,
  useState, useSyncExternalStore, type ButtonHTMLAttributes, type ReactElement, type ReactNode,
  type Ref,
} from "react";
import { Icon } from "./eva-icon";
import { usePortalText } from "./account-menu";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "./ui/dialog";

const mobileQuery = "(max-width: 760px)";
function subscribe(callback: () => void) {
  const query = window.matchMedia(mobileQuery);
  query.addEventListener("change", callback);
  return () => query.removeEventListener("change", callback);
}
const isMobile = () => window.matchMedia(mobileQuery).matches;
const isServerMobile = () => false;

export function AppShell({ authenticated, brand, navigation, search, account, contentRef, children }: {
  authenticated: boolean; brand: ReactNode; navigation: ReactNode; search: ReactNode; account: ReactNode;
  contentRef: Ref<HTMLElement>; children: ReactNode;
}) {
  const t = usePortalText();
  const [collapsed,setCollapsed] = useState(false);
  useEffect(() => { if (!authenticated) setCollapsed(false); }, [authenticated]);
  return <div className="executive-shell" data-authenticated={authenticated} data-sidebar-collapsed={collapsed}>
    <a className="eva-skip-link" href="#eva-main">{t("Ir al contenido","Skip to content")}</a>
    <Sidebar brand={brand} collapsed={collapsed} onToggle={authenticated ? () => setCollapsed(value=>!value) : undefined}>
      {navigation}
    </Sidebar>
    <Header search={search} account={account} />
    <main id="eva-main" ref={contentRef} tabIndex={-1} className="eva-portal-content executive-content">{children}</main>
  </div>;
}

export function Sidebar({ brand, collapsed, onToggle, children }: {
  brand: ReactNode; collapsed: boolean; onToggle?: () => void; children: ReactNode;
}) {
  const t = usePortalText();
  const id = useId();
  return <aside className="executive-sidebar">
    <div className="executive-sidebar-top">
      <div className="executive-brand">{brand}</div>
      {onToggle && <button className="executive-sidebar-toggle secondary" type="button"
        aria-label={collapsed ? t("Expandir navegación","Expand navigation") : t("Plegar navegación","Collapse navigation")}
        aria-expanded={!collapsed} aria-controls={id} onClick={onToggle}>
        <Icon name={collapsed ? "right" : "left"}/>
      </button>}
    </div>
    <div className="executive-sidebar-content" id={id}>{children}</div>
  </aside>;
}

export function Header({ search, account }: { search: ReactNode; account: ReactNode }) {
  const t = usePortalText();
  const [searchOpen, setSearchOpen] = useState(false);
  const searchRef = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const searchId = useId();
  useEffect(() => { if (searchOpen) searchRef.current?.querySelector("input")?.focus(); }, [searchOpen]);
  return <header className="executive-header">
    <button ref={trigger} type="button" className="secondary executive-mobile-search"
      aria-label={searchOpen ? t("Cerrar búsqueda","Close search") : t("Buscar en EVA","Search EVA")}
      aria-controls={searchId} aria-expanded={searchOpen}
      onClick={() => setSearchOpen(!searchOpen)}><Icon name={searchOpen ? "close" : "search"}/></button>
    <div className="executive-search" id={searchId} ref={searchRef} data-open={searchOpen}
      onKeyDown={(event) => {
        if (event.key === "Escape" && searchOpen && !event.defaultPrevented) {
          setSearchOpen(false);
          trigger.current?.focus();
        }
      }}>{search}</div>
    <div className="executive-account">{account}</div>
  </header>;
}

type NavGroup = "main" | "commercial" | "operations" | "administration";
type NavButton = ReactElement<ButtonHTMLAttributes<HTMLButtonElement> & {
  "data-mobile-main"?: boolean; "data-nav-group"?: NavGroup;
},"button">;
function collectButtons(children: ReactNode): NavButton[] {
  return Children.toArray(children).flatMap((child) => {
    if (!isValidElement<{children?:ReactNode}>(child)) return [];
    if (child.type === Fragment) return collectButtons(child.props.children);
    return child.type === "button" ? [child as NavButton] : [];
  });
}

function navigationButton(button: NavButton, onSelected?: () => void) {
  const parts = Children.toArray(button.props.children);
  const label = parts.filter((part) => typeof part === "string" || typeof part === "number").join("").trim();
  return cloneElement(button, {
    key: label,
    type:"button",
    className:"executive-nav-button",
    "aria-label":button.props["aria-label"] ?? label,
    title:button.props.title ?? label,
    children:<>{parts.filter(isValidElement)}<span>{label}</span></>,
    onClick:(event) => { button.props.onClick?.(event); onSelected?.(); },
  });
}

export function RoleNavigation({ label, children }: { label:string; children:ReactNode }) {
  const t = usePortalText();
  const mobile = useSyncExternalStore(subscribe,isMobile,isServerMobile);
  const buttons = collectButtons(children);
  const categories: Record<NavGroup,string> = {
    main: t("Espacio de trabajo","Workspace"),
    commercial: t("Comercial","Commercial"),
    operations: t("Operaciones","Operations"),
    administration: t("Administración","Administration"),
  };
  return mobile
    ? <MobileNavigation label={label} buttons={buttons}/>
    : <nav className="executive-role-nav" aria-label={label}>
      {Object.entries(categories).map(([key,title]) => {
        const items = buttons.filter((button) => (button.props["data-nav-group"] ?? "main") === key);
        return items.length > 0 && <section className="executive-nav-group" key={key} aria-label={title}>
          <h2>{title}</h2>{items.map((button) => navigationButton(button))}
        </section>;
      })}
    </nav>;
}

export function MobileNavigation({ label, buttons }: { label:string; buttons:NavButton[] }) {
  const t = usePortalText();
  const [open,setOpen] = useState(false);
  const priority = buttons.filter((button) => button.props["data-mobile-main"]);
  const primary = (priority.length ? priority : buttons).slice(0,4);
  const rest = buttons.filter((button) => !primary.includes(button));
  return <Dialog open={open} onOpenChange={setOpen}><nav className="business-navigation executive-role-nav executive-mobile-navigation" aria-label={label}>
    <div className="executive-mobile-tabs" style={{"--executive-tab-count":primary.length+Number(rest.length>0)} as React.CSSProperties}>
      {primary.map((button)=>navigationButton(button))}
      {rest.length > 0 && <DialogTrigger asChild><button className="executive-nav-button eva-menu-toggle" type="button"
        aria-label={t("Más módulos","More modules")}
        aria-current={rest.some((button)=>button.props["aria-current"]==="page") ? "page" : undefined}>
        <Icon name="menu"/><span>{t("Más","More")}</span>
      </button></DialogTrigger>}
    </div>
  </nav>
    {rest.length > 0 && <DialogContent className="executive-nav-drawer" closeLabel={t("Cerrar","Close")}>
      <DialogTitle>{t("Más módulos","More modules")}</DialogTitle>
      <div className="executive-role-nav">{rest.map((button)=>navigationButton(button,()=>setOpen(false)))}</div>
    </DialogContent>}
  </Dialog>;
}
