export type CreditReason = "damage" | "expired";
export type CreditPresentation = "piece" | "six-pack" | "dozen" | "case" | "other" | "catalog";

export const creditItems: Record<CreditReason, string> = { damage: "22100", expired: "22101" };

type Sale = {
  code: string;
  customerId: string;
  invoice: string;
  salesPrice: string;
  piecesPerSaleUnit: number | null;
};

type CreditRequest = {
  code: string;
  displayName: string;
  description: string;
  reason: CreditReason;
  quantity: number;
  presentation?: CreditPresentation;
  piecesPerPackage?: number;
  customerIds: readonly string[];
  manualUnitPrice?: string;
  percentage?: number;
  catalogPrice?: string;
  catalogPieces?: number | null;
  catalogSoldByCase?: boolean;
  allowCatalogWithoutSales?: boolean;
};

function priceInCents(value: string) {
  const price = value.trim();
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(price)) return null;
  const [whole, fraction = ""] = price.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

function validPieces(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 100_000;
}

export function defaultCreditPercentage(displayName: string, reason: CreditReason) {
  return displayName.trimStart().startsWith("PH") || reason === "damage" ? 100 : 25;
}

export function creditLine(request: CreditRequest, sales: readonly Sale[]) {
  if (!request.code.trim() || !request.displayName.trim()) return { status: "item-pending" } as const;
  const packageSize = request.presentation === "six-pack" ? 6 : request.presentation === "dozen" ? 12
    : request.presentation === "case" || request.presentation === "other" || request.presentation === "catalog" ? request.piecesPerPackage : 1;
  if (!validPieces(request.quantity)) return { status: "quantity-pending" } as const;
  const isPH = request.displayName.trimStart().startsWith("PH");
  const percentage = request.percentage ?? defaultCreditPercentage(request.displayName, request.reason);
  if (!Number.isInteger(percentage) || percentage < 0 || percentage > 100) return { status: "percentage-pending" } as const;
  const matching = sales.filter((sale) => sale.code.trim().toUpperCase() === request.code.trim().toUpperCase());
  const selected = matching.filter((sale) => request.customerIds.includes(sale.customerId));
  const eligible = selected.length || !isPH ? selected : matching;
  if (!eligible.length && !isPH && !request.allowCatalogWithoutSales) return { status: "not-added" } as const;
  const catalogCents = priceInCents(request.catalogPrice ?? "");
  const caseNeedsReview = request.catalogSoldByCase &&
    (!validPieces(packageSize) || (eligible.length ? eligible.some((sale) => !validPieces(sale.piecesPerSaleUnit))
      : !validPieces(request.catalogPieces)));
  if (caseNeedsReview && catalogCents !== null) {
    const pieces = request.quantity * (packageSize ?? 1);
    const totalCents = pieces * catalogCents;
    if (!Number.isSafeInteger(totalCents)) return { status: "quantity-pending" } as const;
    return {
      status: "ready", itemId: creditItems[request.reason], pieces, rateCents: catalogCents, totalCents,
      description: `[REVISAR PRECIO Y UNIDAD] ${request.description}`,
      source: null, usedCatalogPrice: true, needsReview: true,
    } as const;
  }
  if (!validPieces(packageSize)) return { status: "quantity-pending" } as const;
  const pieces = request.quantity * packageSize;

  let lowest: { sale: Sale; cents: number; units: number } | undefined;
  for (const sale of eligible) {
    if (!validPieces(sale.piecesPerSaleUnit)) return { status: "sale-unit-pending" } as const;
    const cents = priceInCents(sale.salesPrice);
    if (cents === null) return { status: "sale-price-pending" } as const;
    const units = sale.piecesPerSaleUnit;
    if (!lowest || BigInt(cents) * BigInt(lowest.units) < BigInt(lowest.cents) * BigInt(units)) {
      lowest = { sale, cents, units };
    }
  }

  const usedCatalogPrice = !lowest && catalogCents !== null;
  if (usedCatalogPrice && !validPieces(request.catalogPieces)) return { status: "sale-unit-pending" } as const;
  const base = lowest?.cents ?? catalogCents ?? priceInCents(request.manualUnitPrice ?? "");
  if (base === null) return { status: "manual-price-pending" } as const;
  const divisor = (lowest?.units ?? (usedCatalogPrice ? request.catalogPieces! : 1)) * 100;
  const rateCents = Math.floor((2 * base * percentage + divisor) / (2 * divisor));
  const totalCents = rateCents * pieces;
  if (!Number.isSafeInteger(totalCents)) return { status: "quantity-pending" } as const;
  return {
    status: "ready", itemId: creditItems[request.reason], pieces, rateCents, totalCents,
    description: request.description + (lowest?.cents === 0 ? " - Producto en promoción" : ""),
    source: lowest?.sale ?? null, usedCatalogPrice, needsReview: false,
  } as const;
}

export function piecesInSaleUnit(saleUnit: string, displayName: string, salesDescription = "") {
  const unit = saleUnit.trim().toUpperCase();
  if (/^(PCS?|CPCS|PIECES?|EA|EACH|UNIT|UNIDAD|PIEZA)$/.test(unit)) return 1;
  if (/^(DZ|DOZEN|DOCENA)$/.test(unit)) return 12;
  if (/^(6[ -]?PK|SIX[ -]?PACK)$/.test(unit)) return 6;
  const explicitCase = /^(?:CS|CASE|CAJA|DISPLAY)[ -]?(\d+)$/.exec(unit);
  if (explicitCase) {
    const count = Number(explicitCase[1]);
    return validPieces(count) ? count : null;
  }
  if (!/^(CS|CASE|CAJA|DISPLAY)$/.test(unit)) return null;
  const sizes = new Set([displayName, salesDescription].flatMap((value) => {
    const match = /(?:^|\s)[x×]\s*(\d+)\s*$/iu.exec(value.trim())
      ?? (unit === "DISPLAY" ? /(?:^|\s)(\d+)\s*(?:ct|count)\s*$/i.exec(value.trim()) : null);
    return match && validPieces(Number(match[1])) ? [Number(match[1])] : [];
  }));
  return sizes.size === 1 ? [...sizes][0] : null;
}

type ReadyCreditLine = Omit<Extract<ReturnType<typeof creditLine>, { status: "ready" }>, "needsReview"> & { needsReview: boolean };

export function creditMemoItem(line: ReadyCreditLine) {
  return {
    itemId: line.itemId,
    quantity: line.pieces,
    units: "PCS",
    description: line.description,
    priceLevel: "Custom",
    rate: (line.rateCents / 100).toFixed(2),
    expectedAmount: (line.totalCents / 100).toFixed(2),
  } as const;
}

export type CreditPreviewEdits = { quantity?: string; rate?: string; description?: string };

export function editCreditPreview(line: ReadyCreditLine, edits?: CreditPreviewEdits): ReadyCreditLine | null {
  if (!edits) return line;
  const quantity = edits.quantity === undefined ? line.pieces
    : /^\d+$/.test(edits.quantity.trim()) ? Number(edits.quantity) : NaN;
  const rate = edits.rate === undefined ? line.rateCents : priceInCents(edits.rate.replace(",", "."));
  const needsReview = line.needsReview && edits.rate === undefined;
  const reviewPrefix = "[REVISAR PRECIO Y UNIDAD] ";
  const description = (edits.description ?? line.description).trim().replace(/^\[REVISAR PRECIO Y UNIDAD\]\s*/, "");
  if (!Number.isSafeInteger(quantity) || quantity < 1 || rate === null || !description) return null;
  const totalCents = quantity * rate;
  const finalDescription = needsReview ? reviewPrefix + description : description;
  if (!Number.isSafeInteger(totalCents) || finalDescription.length > 1000) return null;
  return { ...line, pieces: quantity, rateCents: rate, totalCents, description: finalDescription, needsReview };
}
