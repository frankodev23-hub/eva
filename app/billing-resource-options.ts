export type BillingResource = {
  kind: "route" | "driver" | "vehicle" | "seller";
  label: string;
  territory: string | null;
  display_name: string;
};

export type LogisticsResource = {
  kind: "driver" | "vehicle";
  label: string;
  location: string | null;
  name: string;
  active: boolean;
};

export function activeBillingResources(resources: readonly LogisticsResource[]): BillingResource[] {
  return resources.filter((resource) => resource.active).map((resource) => ({
    kind: resource.kind, label: resource.label, territory: resource.location, display_name: resource.name,
  }));
}

export function billingLocationKey(location: string | null) {
  return (location ?? "").normalize("NFKC").split(":").at(-1)!.trim().toLowerCase()
    .replace(/\s+/g, " ").replace(/\s*[-‐‑–—]\s*/g, "-");
}

const names = new Intl.Collator("es", { sensitivity: "base", numeric: true });

export function driverLocationPriority(location: string | null, selectedLocations: readonly string[]) {
  const key = billingLocationKey(location);
  if (!key) return 2;
  return selectedLocations.some((selected) => billingLocationKey(selected) === key) ? 0 : 1;
}

export function groupBillingDrivers(drivers: readonly BillingResource[], location: string) {
  const groups: BillingResource[][] = [[], [], []];
  for (const driver of billingResourceOptions(drivers, "driver", [location])) {
    groups[driverLocationPriority(driver.territory, [location])].push(driver);
  }
  return groups.map((drivers, priority) => ({priority, drivers})).filter(group => group.drivers.length);
}

export function billingResourceOptions(
  entries: readonly BillingResource[], kind: "driver" | "vehicle", selectedLocations: readonly string[],
) {
  const locations = new Set(selectedLocations.map(billingLocationKey).filter(Boolean));
  const priority = (entry: BillingResource) => driverLocationPriority(entry.territory, selectedLocations);
  const options = entries.filter((entry) => entry.kind === kind &&
    (kind === "driver" || locations.size === 0 || priority(entry) !== 1));
  options.sort((a, b) => priority(a) - priority(b) ||
    names.compare(a.display_name, b.display_name) || names.compare(a.label, b.label));
  const seen = new Set<string>();
  return options.filter(({label}) => {
    if (seen.has(label)) return false;
    seen.add(label);
    return true;
  });
}
