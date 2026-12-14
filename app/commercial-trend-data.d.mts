type CommercialPeriod = { period: string; cents: number; invoices: number };
export function accumulateCommercialPeriods(periods: CommercialPeriod[], cumulative: boolean): (CommercialPeriod & { value: number })[];
