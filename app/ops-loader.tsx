import type {ReactNode} from "react";

export function OpsLoader({children,variant="spinner"}:{children:ReactNode;variant?:"spinner"|"chart"|"card"|"table"}) {
  return <span role="status" className="ops-loader">
    <span aria-hidden="true" className={"ops-"+variant}/>
    <span className="sr-only">{children}</span>
  </span>;
}
