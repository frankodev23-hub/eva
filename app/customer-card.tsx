"use client";

import { useState, type ReactNode } from "react";
import { HeartPulse } from "lucide-react";
import { usePortalText } from "./account-menu";
import { Icon } from "./eva-icon";
import { SharedModal } from "./shared-modal";
import { Badge } from "./ui/shadcn/badge";
import { Card } from "./ui/shadcn/card";
import { ScrollArea } from "./ui/shadcn/scroll-area";
import { Separator } from "./ui/shadcn/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/shadcn/tabs";
import styles from "./customer-card.module.css";

export const customerTabs = ["summary", "invoices", "credits", "history", "comments", "health"] as const;
export type CustomerTab = typeof customerTabs[number];

export function CustomerCard({ title, seller, location, terms, cod, actions, tab, onTabChange, onClose, children, guard, showHealth=false }: {
  title: string; seller?: string | null; location?: string | null; terms?: string | null; cod?: boolean; actions?: ReactNode;
  tab: CustomerTab; onTabChange: (tab: CustomerTab) => void; onClose: () => void; children: ReactNode; guard?: boolean; showHealth?:boolean;
}) {
  const t = usePortalText();
  const labels = {
    summary: t("Resumen", "Summary"), invoices: t("Facturas", "Invoices"), credits: t("Créditos", "Credits"),
    history: t("Historial", "History"), comments: t("Comentarios", "Comments"),health:t("Evaluación del cliente","Customer assessment"),
  };
  return <SharedModal title={title} onClose={onClose} guard={guard} hideTitle mobileSheet
    closeLabel={t("Cerrar ficha", "Close customer card")} className={`${styles.shell} sm:max-w-4xl`}>
    <header className={styles.header}>
      <div className="flex min-w-0 items-start justify-between gap-2">
        <div className={styles.identity}>
          <span className={styles.store}><Icon name="store"/></span>
          <div className={styles.name}>
            <h2>{title}</h2>
            <div className={styles.meta}>
              {seller && seller !== "—" && <span><Icon name="people"/>{seller}</span>}
              {location && location !== "—" && <span><Icon name="mapPin"/>{location}</span>}
            </div>
          </div>
        </div>
        {(cod || terms && terms !== "—") && <Badge variant="outline" data-tone={cod?"success":"neutral"}
          className="ml-auto shrink-0 whitespace-nowrap text-right leading-tight">
          {cod ? "C.O.D." : terms}
        </Badge>}
      </div>
      {actions && <div className={styles.actions}>{actions}</div>}
    </header>
    <Separator/>
    <Tabs value={tab} onValueChange={(value) => onTabChange(value as CustomerTab)} className={styles.tabs}>
      <TabsList aria-label={t("Secciones del cliente", "Customer sections")} className={styles.tabList}>
        {customerTabs.filter(key=>key!=="health"||showHealth).map((key) => <TabsTrigger key={key} value={key}>
          {key==="health"&&<HeartPulse aria-hidden="true"/>}<span>{labels[key]}</span>
        </TabsTrigger>)}
      </TabsList>
      <ScrollArea className={styles.scroll}>
        {children}
      </ScrollArea>
    </Tabs>
  </SharedModal>;
}

export function CustomerTabPanel({ tab, active, children, keep = false }: {
  tab: CustomerTab; active: CustomerTab; children: ReactNode; keep?: boolean;
}) {
  const [visited, setVisited] = useState(false);
  if (keep && tab === active && !visited) setVisited(true);
  if (active !== tab && (!keep || !visited)) return null;
  return <TabsContent value={tab} forceMount={keep ? true : undefined} hidden={tab !== active} className={styles.panel}>
    {children}
  </TabsContent>;
}

export function FinanceIndicators({ values }: { values: readonly [ReactNode, ReactNode, ReactNode] }) {
  const t = usePortalText();
  const items = [
    [t("Balance general", "Account balance"), "wallet", "balance"],
    [t("Facturas abiertas", "Open invoices"), "invoice", "invoices"],
    [t("Créditos disponibles", "Available credits"), "credit", "credits"],
  ] as const;
  return <dl className={styles.indicators}>
    {items.map(([label, icon, tone], index) => <Card key={tone} className={styles.metric} data-finance={tone}>
      <dt><Icon name={icon}/>{label}</dt><dd>{values[index]}</dd>
    </Card>)}
  </dl>;
}
