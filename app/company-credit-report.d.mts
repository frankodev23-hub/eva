type Report = { complete?: boolean; verifiedTotal?: number; hasRemaining?: boolean; invoices?: {
  document: string; customer: string; remaining?: string; invoiceId?: string; credit?: boolean; status?: string;
}[] };
export function readCompanyCreditRows(readBatch: (from: string, to: string) => Promise<Report>,
  onProgress?: (from: string, to: string) => void, from?: string, to?: string):
  Promise<{ number: string; customer: string; cents: number; id?: string }[]>;
