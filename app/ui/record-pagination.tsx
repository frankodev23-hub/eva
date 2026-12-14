"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { usePortalText } from "../account-menu";
import { Button } from "./shadcn/button";
import { Pagination, PaginationContent, PaginationItem } from "./shadcn/pagination";

export function RecordPagination({ page, hasNext, busy, onChange }: {
  page: number; hasNext: boolean; busy?: boolean; onChange: (page: number) => void;
}) {
  const t = usePortalText();
  return <Pagination aria-label={t("Paginación","Pagination")}>
    <PaginationContent className="m-0 list-none p-0">
      <PaginationItem><Button type="button" variant="ghost" className="min-h-10 border-0 bg-transparent text-foreground" aria-label={t("Anterior","Previous")}
        disabled={busy || page === 0} onClick={()=>onChange(page-1)}>
        <ChevronLeft /><span className="hidden sm:inline">{t("Anterior","Previous")}</span>
      </Button></PaginationItem>
      <PaginationItem aria-current="page" className="px-2 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
        {t("Página","Page")} {page+1}
      </PaginationItem>
      <PaginationItem><Button type="button" variant="ghost" className="min-h-10 border-0 bg-transparent text-foreground" aria-label={t("Siguiente","Next")}
        disabled={busy || !hasNext} onClick={()=>onChange(page+1)}>
        <span className="hidden sm:inline">{t("Siguiente","Next")}</span><ChevronRight />
      </Button></PaginationItem>
    </PaginationContent>
  </Pagination>;
}
