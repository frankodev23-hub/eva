"use client";

import { ArrowUpRight, Building2, Ellipsis, Truck, UserRound, UsersRound } from "lucide-react";
import { useEffect, useState } from "react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { usePortalText } from "./account-menu";
import { supabase } from "./client";
import { Badge } from "./ui/shadcn/badge";
import { Button } from "./ui/shadcn/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/shadcn/card";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "./ui/shadcn/chart";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./ui/shadcn/dropdown-menu";
import { Separator } from "./ui/shadcn/separator";
import { Skeleton } from "./ui/shadcn/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/shadcn/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/shadcn/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/shadcn/tooltip";

type BusinessStats = {
  customers: number;
  employees: number;
  sales: number;
  drivers: number;
  sales_unassigned: number;
  inactive: number;
  pending: number;
  last_import: { name: string; date: string } | null;
};

type DashboardTarget = "customers" | "team" | "sellers" | "drivers";

export function BusinessDashboard({ company, onNavigate }: {
  company: string;
  onNavigate: (panel: DashboardTarget) => void;
}) {
  const t = usePortalText();
  const locale = t("es-US", "en-US");
  const [result, setResult] = useState<{ company: string; stats?: BusinessStats; error?: string }>();

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const { data, error } = await supabase!.rpc("business_dashboard", { target_company: company }).abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        if (error || !data) setResult({ company, error: error?.message || "" });
        else setResult({ company, stats: data });
      } catch {
        if (!controller.signal.aborted) setResult({ company, error: "" });
      }
    })();
    return () => controller.abort();
  }, [company]);

  const current = result?.company === company ? result : undefined;
  const stats = current?.stats;
  const metrics = [
    { label: t("Clientes", "Customers"), icon: Building2, value: stats?.customers, target: "customers" },
    { label: t("Empleados activos", "Active employees"), icon: UsersRound, value: stats?.employees, target: "team" },
    { label: t("Vendedores activos", "Active sales reps"), icon: UserRound, value: stats?.sales, target: "sellers" },
    { label: t("Conductores activos", "Active drivers"), icon: Truck, value: stats?.drivers, target: "drivers" },
  ] as const;
  const tasks = stats ? [
    { name: t("Invitaciones", "Invitations"), label: t("Invitaciones pendientes", "Pending invitations"), count: stats.pending },
    { name: t("Cuentas", "Accounts"), label: t("Cuentas inactivas", "Inactive accounts"), count: stats.inactive },
    { name: t("Vendedores", "Sales reps"), label: t("Vendedores sin asignar", "Unassigned sales reps"), count: stats.sales_unassigned },
  ] : [];
  const activity = stats?.last_import;
  const count = t("Cantidad", "Count");

  return <section aria-labelledby="business-home-title" className="@container min-w-0 space-y-4">
    <div className="flex min-h-10 items-center justify-between gap-3">
      <h1 id="business-home-title" className="m-0 text-xl font-semibold tracking-tight">{t("Inicio", "Home")}</h1>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon" aria-label={t("Accesos administrativos", "Administrative shortcuts")}><Ellipsis /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {metrics.map(({ label, icon: Icon, target }) => <DropdownMenuItem key={target} onSelect={() => onNavigate(target)}>
            <Icon />{label}
          </DropdownMenuItem>)}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
    <Separator />
    {current?.error !== undefined ? <p role="alert" className="text-sm text-destructive">
      {current.error || t("No se pudieron cargar los indicadores.", "Could not load metrics.")}
    </p> : <>
      <div className="grid grid-cols-2 gap-3 @4xl:grid-cols-4" aria-label={t("Indicadores de la empresa", "Company metrics")} aria-busy={!stats}>
        {metrics.map(({ label, icon: Icon, value, target }) => <Card key={target} className="relative min-w-0 gap-0 border-border py-3.5">
          <CardHeader className="gap-1.5 px-3.5">
            <Icon aria-hidden="true" className="size-4 text-muted-foreground" />
            <CardDescription className="pr-6 text-xs leading-tight">{label}</CardDescription>
            <CardTitle className="text-xl tabular-nums @sm:text-2xl">
              {value === undefined ? <Skeleton className="h-6 w-14" /> : value.toLocaleString(locale)}
            </CardTitle>
          </CardHeader>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon" className="absolute top-2 right-2 size-9 border-transparent"
                aria-label={t(`Abrir ${label.toLowerCase()}`, `Open ${label.toLowerCase()}`)}
                onClick={() => onNavigate(target)}>
                <ArrowUpRight />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t("Abrir módulo", "Open module")}</TooltipContent>
          </Tooltip>
        </Card>)}
      </div>
      <Card className="gap-3 border-border py-4">
        <CardHeader className="px-4">
          <CardTitle>{t("Pendientes del equipo", "Team to-dos")}</CardTitle>
          <CardDescription>{t("Cuentas y asignaciones", "Accounts and assignments")}</CardDescription>
        </CardHeader>
        <CardContent className="px-4" aria-busy={!stats}>
          {stats ? <ChartContainer className="h-40 w-full @3xl:h-48" config={{ count: { label: count, color: "var(--chart-1)" } }}>
            <BarChart data={tasks} accessibilityLayer margin={{ left: 0, right: 8, top: 4 }}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="name" tickLine={false} axisLine={false} tickMargin={8} interval={0} />
              <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={36}
                domain={[0, (max: number) => Math.max(1, max)]} />
              <ChartTooltip content={<ChartTooltipContent labelFormatter={(_, payload) => payload[0]?.payload.label} />} />
              <Bar dataKey="count" fill="var(--color-count)" radius={[4, 4, 0, 0]} maxBarSize={72} />
            </BarChart>
          </ChartContainer> : <Skeleton className="h-40 w-full @3xl:h-48" />}
        </CardContent>
      </Card>
      <Tabs defaultValue="team" className="gap-3">
        <TabsList aria-label={t("Información administrativa", "Administrative information")} className="grid w-full grid-cols-2 @sm:w-fit">
          <TabsTrigger value="team">{t("Equipo", "Team")}</TabsTrigger>
          <TabsTrigger value="activity">{t("Actividad reciente", "Recent activity")}</TabsTrigger>
        </TabsList>
        <TabsContent value="team">
          <Card className="gap-3 border-border py-4">
            <CardHeader className="px-4">
              <CardTitle>{t("Cuentas y asignaciones", "Accounts and assignments")}</CardTitle>
              <CardAction><Button size="sm" variant="outline" onClick={() => onNavigate("team")}>
                {t("Administrar equipo", "Manage team")}
              </Button></CardAction>
            </CardHeader>
            <Separator />
            <CardContent className="px-4" aria-busy={!stats}>
              {stats ? <Table aria-label={t("Pendientes del equipo", "Team to-dos")}>
                <TableHeader><TableRow>
                  <TableHead>{t("Pendiente", "Item")}</TableHead>
                  <TableHead className="text-right">{count}</TableHead>
                </TableRow></TableHeader>
                <TableBody>{tasks.map((task) => <TableRow key={task.name}>
                  <TableCell className="whitespace-normal">{task.label}</TableCell>
                  <TableCell className="text-right"><Badge variant="outline" className="tabular-nums">{task.count.toLocaleString(locale)}</Badge></TableCell>
                </TableRow>)}</TableBody>
              </Table> : <Skeleton className="h-28 w-full" />}
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="activity">
          <Card className="gap-3 border-border py-4">
            <CardHeader className="px-4">
              <CardTitle>{t("Actualización de clientes", "Customer updates")}</CardTitle>
              <CardAction><Button size="sm" variant="outline" onClick={() => onNavigate("customers")}>
                {t("Administrar clientes", "Manage customers")}
              </Button></CardAction>
            </CardHeader>
            <Separator />
            <CardContent className="px-4" aria-busy={!stats}>
              {!stats ? <Skeleton className="h-16 w-full" /> : activity ? <Table aria-label={t("Actualización de clientes", "Customer updates")}>
                <TableHeader><TableRow>
                  <TableHead>{t("Última importación", "Last import")}</TableHead>
                  <TableHead className="text-right">{t("Fecha", "Date")}</TableHead>
                </TableRow></TableHeader>
                <TableBody><TableRow>
                  <TableCell className="min-w-0 whitespace-normal break-all font-medium">{activity.name}</TableCell>
                  <TableCell className="text-right whitespace-normal tabular-nums">
                    <time dateTime={activity.date}>{new Date(activity.date).toLocaleString(locale)}</time>
                  </TableCell>
                </TableRow></TableBody>
              </Table> : <p className="text-sm text-muted-foreground">{t("Sin importaciones registradas.", "No imports recorded.")}</p>}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </>}
  </section>;
}
