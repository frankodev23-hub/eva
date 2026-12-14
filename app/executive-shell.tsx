"use client";

import {
  Children, Fragment, cloneElement, isValidElement, useEffect, useRef,
  type ButtonHTMLAttributes, type ReactElement, type ReactNode, type Ref,
} from "react";
import Link from "next/link";
import { LayoutGrid, X } from "lucide-react";
import { usePortalText } from "./account-menu";
import { Button } from "./ui/shadcn/button";
import { ActionTooltip } from "./ui/action-tooltip";
import { Separator } from "./ui/shadcn/separator";
import {
  Sidebar, SidebarContent, SidebarGroup, SidebarGroupContent, SidebarGroupLabel,
  SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarProvider,
  SidebarTrigger, useSidebar,
} from "./ui/shadcn/sidebar";

export function AppShell({ authenticated, brand, navigation, search, account, contentRef, children }: {
  authenticated: boolean; brand: ReactNode; navigation: ReactNode; search: ReactNode; account: ReactNode;
  contentRef: Ref<HTMLElement>; children: ReactNode;
}) {
  const t = usePortalText();
  return <SidebarProvider className="executive-shell" style={{"--sidebar-width":"13rem"} as React.CSSProperties}>
    <a className="eva-skip-link" href="#eva-main">{t("Ir al contenido","Skip to content")}</a>
    {authenticated && <WorkspaceSidebar brand={brand}>{navigation}</WorkspaceSidebar>}
    <div className="min-w-0 flex-1">
      <Header authenticated={authenticated} search={search} account={account}/>
      <main id="eva-main" ref={contentRef} tabIndex={-1} className="eva-portal-content executive-content">{children}</main>
    </div>
  </SidebarProvider>;
}

function PortalBrand() {
  return <Link href="/" className="eva-chrome-brand flex min-w-0 items-center gap-2 text-sm font-semibold no-underline" aria-label="EVA Business">
    <span className="grid size-6 shrink-0 place-items-center rounded-md bg-primary text-primary-foreground"><LayoutGrid size={14} aria-hidden="true"/></span>
    <span className="truncate group-data-[collapsible=icon]:sr-only">EVA Business</span>
  </Link>;
}

function WorkspaceSidebar({ brand, children }: { brand: ReactNode; children: ReactNode }) {
  const t = usePortalText();
  const { isMobile, setOpenMobile } = useSidebar();
  return <Sidebar collapsible="icon" mobileLabel={t("Menú de navegación","Navigation menu")}
    mobileDescription={t("Módulos disponibles para tu cuenta","Modules available to your account")}>
    <SidebarHeader className="min-h-[52px] flex-row items-center justify-between px-3 group-data-[collapsible=icon]:px-3">
      <PortalBrand/>
      {isMobile && <Button variant="ghost" size="icon" onClick={() => setOpenMobile(false)} aria-label={t("Cerrar menú","Close menu")}><X/></Button>}
    </SidebarHeader>
    <Separator/>
    <SidebarContent className="pt-2">
      <div className="eva-chrome-company px-3 text-xs text-muted-foreground group-data-[collapsible=icon]:hidden">{brand}</div>
      {children}
    </SidebarContent>
  </Sidebar>;
}

function Header({ authenticated, search, account }: { authenticated: boolean; search: ReactNode; account: ReactNode }) {
  const t = usePortalText();
  const { isMobile, open, openMobile } = useSidebar();
  const sidebarTrigger = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !openMobile && isMobile) sidebarTrigger.current?.focus();
    wasOpen.current = openMobile;
  }, [openMobile, isMobile]);
  const menuLabel = isMobile ? t("Abrir menú","Open menu") : open ? t("Plegar navegación","Collapse navigation") : t("Expandir navegación","Expand navigation");
  return <header className="eva-chrome-header sticky top-0 flex h-[52px] items-center gap-2 bg-background px-3 text-foreground md:gap-3">
    {authenticated && <ActionTooltip label={menuLabel}><SidebarTrigger ref={sidebarTrigger} type="button"
      aria-expanded={isMobile ? openMobile : open}
      aria-label={menuLabel}/></ActionTooltip>}
    {(!authenticated || isMobile) && <PortalBrand/>}
    <div className="eva-chrome-search ml-auto min-w-0 md:ml-0 md:flex-1 md:max-w-[27rem]">{search}</div>
    <div className="flex min-w-0 items-center gap-1 md:ml-auto">
      {account}
    </div>
  </header>;
}

type NavGroup = "main" | "commercial" | "operations" | "administration";
type NavButton = ReactElement<ButtonHTMLAttributes<HTMLButtonElement> & { "data-nav-group"?: NavGroup }, "button">;
function collectButtons(children: ReactNode): NavButton[] {
  return Children.toArray(children).flatMap((child) => {
    if (!isValidElement<{ children?: ReactNode }>(child)) return [];
    if (child.type === Fragment) return collectButtons(child.props.children);
    return child.type === "button" ? [child as NavButton] : [];
  });
}

export function RoleNavigation({ label, children }: { label: string; children: ReactNode }) {
  const t = usePortalText();
  const { setOpenMobile } = useSidebar();
  const buttons = collectButtons(children);
  const categories: Record<NavGroup, string> = {
    main: t("General", "General"),
    commercial: t("Comercial", "Commercial"),
    operations: t("Operaciones", "Operations"),
    administration: t("Administración", "Administration"),
  };
  return <nav aria-label={label}>
    {Object.entries(categories).map(([key, title]) => {
      const items = buttons.filter((button) => (button.props["data-nav-group"] ?? "main") === key);
      return !!items.length && <SidebarGroup key={key} className="px-3 py-1.5 group-data-[collapsible=icon]:px-2">
        <SidebarGroupLabel className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">{title}</SidebarGroupLabel>
        <SidebarGroupContent>
          <SidebarMenu>
            {items.map((button) => {
              const parts = Children.toArray(button.props.children);
              const name = parts.filter((part) => typeof part === "string" || typeof part === "number").join("").trim();
              return <SidebarMenuItem key={name}>
                <SidebarMenuButton asChild isActive={button.props["aria-current"] === "page"} tooltip={name}
                  className="h-8 text-xs text-muted-foreground data-[active=true]:bg-primary data-[active=true]:text-primary-foreground md:h-8">
                  {cloneElement(button, {
                    className: undefined,
                    type: "button",
                    "aria-label": button.props["aria-label"] ?? name,
                    children: <>{parts.filter(isValidElement)}<span>{name}</span></>,
                    onClick: (event) => { button.props.onClick?.(event); setOpenMobile(false); },
                  })}
                </SidebarMenuButton>
              </SidebarMenuItem>;
            })}
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>;
    })}
  </nav>;
}
