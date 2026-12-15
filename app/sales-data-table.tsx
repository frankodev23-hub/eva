import type { ComponentProps } from "react";
import { Table } from "./ui/shadcn/table";
import { cn } from "./ui/shadcn/utils";

export function SalesDataTable({className,containerProps,...props}:ComponentProps<typeof Table>) {
  return <Table {...props} containerProps={{...containerProps,className:cn("min-w-0 rounded-lg border border-border",containerProps?.className)}}
    className={cn("border-collapse tabular-nums [&_thead]:bg-muted [&_tbody_tr]:border-b [&_tbody_tr]:border-border [&_tbody_tr:nth-child(even)]:bg-muted/20 [&_tbody_tr:hover]:bg-muted/50",className)}/>;
}
