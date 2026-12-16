export const reports = {
  "customers": {
    "id": 2871,
    "keys": [
      "internal_id"
    ],
    "headers": [
      "internal_id",
      "name",
      "company_name",
      "phone",
      "email",
      "sales_rep",
      "sales_rep_id",
      "terms",
      "territory",
      "customer_location",
      "billing_address",
      "city",
      "state",
      "zip_code",
      "balance",
      "overdue_balance",
      "credit_limit",
      "created_at",
      "last_modified_at",
      "is_inactive",
      "status"
    ],
    "snapshot": true
  },
  "invoices": {
    "id": 2872,
    "keys": [
      "internal_id"
    ],
    "headers": [
      "internal_id",
      "document_number",
      "transaction_date",
      "created_at",
      "last_modified_at",
      "due_date",
      "customer_name",
      "customer_id",
      "sales_rep",
      "sales_rep_id",
      "status",
      "terms",
      "location",
      "location_id",
      "amount",
      "amount_paid",
      "amount_remaining",
      "currency",
      "memo",
      "posting_period",
      "created_from",
      "territory",
      "customer_location"
    ],
    "snapshot": false
  },
  "creditMemos": {
    "id": 2873,
    "keys": [
      "internal_id"
    ],
    "headers": [
      "internal_id",
      "document_number",
      "transaction_date",
      "created_at",
      "last_modified_at",
      "customer_name",
      "customer_id",
      "amount",
      "status",
      "location",
      "location_id",
      "account",
      "account_id",
      "currency",
      "posting_period",
      "sales_rep",
      "sales_rep_id",
      "territory",
      "customer_location",
      "amount_remaining",
      "amount_paid",
      "credit_memo_source",
      "po_check"
    ],
    "snapshot": false
  },
  "payments": {
    "id": 2874,
    "keys": [
      "internal_id"
    ],
    "headers": [
      "internal_id",
      "document_number",
      "transaction_date",
      "created_at",
      "last_modified_at",
      "customer_name",
      "customer_id",
      "amount",
      "status",
      "location",
      "location_id",
      "account",
      "account_id",
      "currency",
      "posting_period",
      "sales_rep",
      "sales_rep_id",
      "territory",
      "customer_location",
      "po_check",
      "payment_method",
      "payment_method_id"
    ],
    "snapshot": false
  },
  "salesDetails": {
    "id": 2875,
    "keys": [
      "internal_id",
      "line_unique_key"
    ],
    "headers": [
      "internal_id",
      "document_number",
      "transaction_date",
      "created_at",
      "last_modified_at",
      "customer_name",
      "customer_id",
      "sales_rep",
      "sales_rep_id",
      "status",
      "terms",
      "location",
      "location_id",
      "amount",
      "currency",
      "posting_period",
      "created_from",
      "territory",
      "customer_location",
      "line_unique_key",
      "quantity",
      "transaction_quantity",
      "po_check",
      "estimated_cost",
      "estimated_gross_profit",
      "gross_profit_margin",
      "estimated_unit_cost",
      "cost_estimate_type",
      "price_level",
      "item_name",
      "item_id",
      "units",
      "transaction_type",
      "unit_price"
    ],
    "snapshot": false
  },
  "items": {
    "id": 2876,
    "keys": [
      "item_id"
    ],
    "headers": [
      "item_id",
      "item_name",
      "display_name",
      "description",
      "purchase_description",
      "item_type",
      "upc_code",
      "is_inactive",
      "created_at",
      "last_modified_at",
      "department",
      "class",
      "units_type",
      "stock_unit",
      "sale_unit",
      "purchase_unit",
      "base_price",
      "average_cost",
      "last_purchase_price",
      "costing_method",
      "manufacturer",
      "manufacturer_country",
      "weight",
      "weight_unit",
      "preferred_vendor",
      "case_units",
      "pallet_quantity",
      "unit_size",
      "category",
      "ois_sales_unit",
      "ois_purchase_unit",
      "shelf_life_days",
      "minimum_price",
      "suggested_retail_price",
      "warning_price",
      "item_family",
      "item_group",
      "item_image",
      "is_approved",
      "purchase_price",
      "promo_price_active"
    ],
    "snapshot": true
  },
  "inventory": {
    "id": 2877,
    "keys": [
      "item_id",
      "location_id"
    ],
    "headers": [
      "item_id",
      "item_name",
      "display_name",
      "location_name",
      "quantity_on_hand",
      "quantity_available",
      "quantity_committed",
      "quantity_on_order",
      "quantity_in_transit",
      "quantity_external_in_transit",
      "quantity_backordered",
      "average_cost",
      "inventory_value",
      "reorder_point",
      "preferred_stock_level",
      "safety_stock_level",
      "lead_time",
      "inventory_classification",
      "stock_unit",
      "case_units",
      "is_inactive",
      "last_modified_at",
      "last_quantity_change_at",
      "location_id"
    ],
    "snapshot": true
  },
  "customerBalances": {
    "id": 2879,
    "keys": [
      "customer_id"
    ],
    "headers": [
      "customer_id",
      "customer_name",
      "company_name",
      "balance",
      "overdue_balance",
      "days_overdue",
      "credit_limit",
      "credit_hold",
      "on_credit_hold",
      "deposit_balance",
      "unbilled_orders",
      "terms",
      "terms_days",
      "sales_rep",
      "territory",
      "customer_location",
      "payment_method",
      "is_inactive",
      "last_modified_at",
      "receivables_account",
      "customer_stage",
      "sales_rep_id",
      "current_balance",
      "credit_headroom"
    ],
    "snapshot": true
  },
  "paymentApplications": {
    "id": 2880,
    "keys": [
      "payment_id",
      "applied_transaction_id",
      "line_unique_key",
      "applied_link_type"
    ],
    "headers": [
      "payment_id",
      "payment_number",
      "payment_date",
      "created_at",
      "customer_name",
      "applied_transaction",
      "applied_amount",
      "applied_link_type",
      "line_amount",
      "payment_total",
      "foreign_amount",
      "payment_method",
      "po_check",
      "status",
      "location",
      "account",
      "exchange_rate",
      "line_unique_key",
      "line_id",
      "is_posting",
      "transaction_type",
      "customer_id",
      "applied_transaction_id",
      "applied_document_number",
      "applied_transaction_type",
      "applied_transaction_date",
      "applied_due_date",
      "payment_method_id",
      "location_id",
      "last_modified_at",
      "sales_rep",
      "sales_rep_id"
    ],
    "snapshot": false
  },
  "salesOrders": {
    "id": 2881,
    "keys": [
      "sales_order_id",
      "line_unique_key"
    ],
    "headers": [
      "sales_order_id",
      "sales_order_number",
      "order_date",
      "created_at",
      "customer_name",
      "sales_rep",
      "status",
      "terms",
      "location",
      "territory",
      "customer_location",
      "customer_route",
      "item_name",
      "quantity_ordered",
      "transaction_quantity",
      "quantity_committed",
      "quantity_fulfilled",
      "quantity_billed",
      "quantity_packed",
      "quantity_picked",
      "price_level",
      "line_amount",
      "order_total",
      "amount_unbilled",
      "estimated_cost",
      "estimated_gross_profit",
      "gross_profit_margin",
      "estimated_unit_cost",
      "cost_estimate_type",
      "ship_date",
      "actual_ship_date",
      "closed_at",
      "po_check",
      "is_closed",
      "line_unique_key",
      "line_id",
      "exchange_rate",
      "approval_status",
      "ship_complete",
      "to_be_fulfilled",
      "auto_closed_backorder",
      "transaction_type",
      "customer_id",
      "sales_rep_id",
      "location_id",
      "item_id",
      "unit_price",
      "units",
      "item_description",
      "last_modified_at",
      "currency"
    ],
    "snapshot": false
  },
  "fulfillments": {
    "id": 2882,
    "keys": [
      "fulfillment_id",
      "line_unique_key"
    ],
    "headers": [
      "fulfillment_id",
      "fulfillment_number",
      "fulfillment_date",
      "created_at",
      "created_from",
      "customer_name",
      "sales_rep",
      "status",
      "location",
      "territory",
      "customer_location",
      "customer_route",
      "warehouse",
      "item_name",
      "quantity_base",
      "transaction_quantity",
      "quantity_picked",
      "quantity_packed",
      "quantity_fulfilled",
      "picked_at",
      "packed_at",
      "ship_date",
      "actual_ship_date",
      "shipping_carrier",
      "ship_via",
      "tracking_number",
      "shipment_number",
      "shipping_city",
      "shipping_state",
      "shipping_zip",
      "shipping_cost",
      "actual_shipping_cost",
      "po_check",
      "line_unique_key",
      "line_id",
      "transaction_type",
      "is_posting",
      "package_count",
      "package_weight_lbs",
      "to_location",
      "originating_order_number",
      "customer_id",
      "sales_rep_id",
      "location_id",
      "item_id",
      "units",
      "item_description",
      "last_modified_at",
      "source_transaction_id",
      "source_transaction_number",
      "source_transaction_date",
      "source_transaction_type"
    ],
    "snapshot": false
  }
};
reports.unappliedPayments = {id:2889, keys:["payment_id"], headers:["payment_id", "payment_number", "customer_name", "customer_id", "amount", "applied_amount", "unapplied_amount", "payment_date", "last_modified_at", "line_unique_key", "memo", "transaction_type"], snapshot:true};
reports.openInvoices = {...reports.invoices, id:2883, snapshot:true};
reports.openInvoiceIds = {id:2895,snapshot:true,keys:["internal_id"],headers:["internal_id","document_number","location","location_id","amount","amount_paid","amount_remaining","created_at","last_modified_at"]};
reports.openInvoicesControl = {id:2894,snapshot:true,headers:["location","location_id","Count of invoice_count","Sum of amount","Sum of amount_paid","Sum of amount_remaining","Maximum of last_modified_at"]};
reports.openCreditMemos = {...reports.creditMemos, id:2884, snapshot:true};


export function buildEvUrl(name, mode, from, to) {
  if (name === 'deletedRecords') {
    if (mode !== 'all') throw Error('La búsqueda 2890 usa su ventana guardada.');
    return 'https://5616726.app.netsuite.com/app/common/search/searchresults.csv?searchid=2890&csv=Export&OfficeXML=F';
  }
  if (!Object.hasOwn(reports, name)) throw new Error('Reporte EV desconocido.');
  const report = reports[name];
  const url = new URL('https://5616726.app.netsuite.com/app/common/search/searchresults.csv');
  url.searchParams.set('searchid', String(report.id));
  url.searchParams.set('csv', 'Export');
  url.searchParams.set('OfficeXML', 'F');
  url.searchParams.set('searchtype', ['customers','customerBalances'].includes(name) ? 'Customer' : ['items','inventory'].includes(name) ? 'Item' : 'Transaction');
  if (name === 'customers' || name === 'items') {
    const prefix = name === 'customers' ? 'Entity_LASTMODIFIEDDATE' : 'Item_LASTMODIFIEDDATE';
    url.searchParams.set(prefix+'range','ALL'); url.searchParams.set(prefix,'ALL'); url.searchParams.set(prefix+'modi','WITHIN');
  }
  if (['openInvoices','openCreditMemos','unappliedPayments'].includes(name)) {
    for (const prefix of ['Transaction_TRANDATE','Transaction_LASTMODIFIEDDATE']) { url.searchParams.set(prefix+'range','ALL'); url.searchParams.set(prefix,'ALL'); url.searchParams.set(prefix+'modi','WITHIN'); }
  }
  if (report.snapshot) {
    if (mode !== 'all') throw new Error('Este reporte requiere una descarga completa.');
    return url.href;
  }
  if (!['today', 'modified', 'historical'].includes(mode)) throw new Error('Se requiere un rango acotado.');
  const date = value => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? '')) throw new Error('Fecha inválida.');
    const parsed = new Date(value + 'T00:00:00Z');
    if (!Number.isFinite(+parsed) || parsed.toISOString().slice(0,10) !== value) throw new Error('Fecha inválida.');
    return parsed;
  };
  const p = url.searchParams;
  p.set('searchtype','Transaction');
  const prefix = mode === 'historical' ? 'Transaction_TRANDATE' : 'Transaction_LASTMODIFIEDDATE';
  const other = mode === 'historical' ? 'Transaction_LASTMODIFIEDDATE' : 'Transaction_TRANDATE';
  p.set(other+'range','ALL'); p.set(other,'ALL'); p.set(other+'modi','WITHIN');
  const range = mode === 'today' ? 'TODAY' : 'CUSTOM';
  p.set(prefix+'range',range); p.set(prefix,range); p.set(prefix+'modi','WITHIN');
  if (range === 'CUSTOM') {
    const a = date(from), b = date(to);
    if (+b < +a || +b - +a > 30*86400000) throw new Error('Rango máximo: 31 días.');
    const format = s => `${s.slice(5,7)}/${s.slice(8,10)}/${s.slice(0,4)}`;
    p.set(prefix+'from',format(from)); p.set(prefix+'to',format(to));
  }
  return url.href;
}

export function parseCsv(text) {
  const rows=[]; let row=[], field='', quoted=false, closed=false;
  text=text.replace(/^\uFEFF/,'');
  const push=()=>{row.push(field);field='';closed=false;};
  const end=()=>{push();rows.push(row);row=[];};
  for(let i=0;i<text.length;i++) {
    const c=text[i];
    if(quoted){if(c==='"'){if(text[i+1]==='"'){field+='"';i++;}else{quoted=false;closed=true;}}else field+=c;continue;}
    if(c===','){push();continue;}
    if(c==='\r'||c==='\n'){if(c==='\r'&&text[i+1]==='\n')i++;end();continue;}
    if(closed)throw new Error('CSV mal formado después de comillas.');
    if(c==='"'){if(field)throw new Error('CSV mal formado.');quoted=true;}else field+=c;
  }
  if(quoted)throw new Error('CSV truncado: comillas abiertas.');
  if(row.length||field||closed)end();
  return rows;
}

export function validateEvCsv(name,text) {
  if(!Object.hasOwn(reports,name))throw new Error('Reporte desconocido.');
  if(name==='unappliedPayments') {const rows=parseUnapplied(text);return {rows:rows.length,columns:12,complete:false};}
  const spec=reports[name], rows=parseCsv(text), headers=rows.shift()?.map(h=>h.trim())??[];
  if(new Set(headers).size!==headers.length)throw new Error('Encabezados duplicados.');
  const extra=headers.filter(h=>!spec.headers.includes(h));
  if(spec.headers.some(h=>!headers.includes(h)) || extra.some(h=>!((name==='salesDetails'&&h==='rate')||(name==='payments'&&['amount_remaining','amount_paid'].includes(h)))))throw new Error(`Estructura CSV inesperada (${name}). Faltan: ${spec.headers.filter(h=>!headers.includes(h)).join(', ')||'ninguno'}. Adicionales: ${extra.join(', ')||'ninguno'}.`);
  if(name==="openInvoicesControl") {
    if(rows.length<2||rows.some(row=>row.length!==headers.length))throw new Error("Control 2894 incompleto.");
    return {rows:rows.length,columns:headers.length,complete:false};
  }
  const seen=new Set(); let missingLocation=0;
  for(const row of rows){
    if(row.length!==headers.length)throw new Error('Fila CSV incompleta.');
    const get=h=>row[headers.indexOf(h)]?.trim()??'';
    if(extra.includes('rate')&&get('rate')!==get('unit_price'))throw new Error('rate y unit_price no coinciden.');
    const key=spec.keys.map(get);
    if(key.some((v,i)=>!v && !(name==='inventory'&&i===1) && !(name==='paymentApplications'&&[1,3].includes(i))))throw new Error('Clave faltante.');
    if(name==='inventory'&&!key[1])missingLocation++;
    const encoded=JSON.stringify(key);if(seen.has(encoded))throw new Error('Clave duplicada.');seen.add(encoded);
  }
  return {rows:rows.length,columns:headers.length,missingLocation,extraHeaders:extra,complete:false};
}

export function parseUnapplied(text) {
 const rows=parseCsv(text), headers=rows.shift()?.map(h=>h.trim())??[], spec=reports.unappliedPayments.headers;
 if(headers.length!==spec.length||new Set(headers).size!==spec.length||spec.some(h=>!headers.includes(h)))throw Error('Encabezados 2889 inválidos');
 while(rows.length && rows.at(-1).every(v=>!v.trim())) rows.pop();
 if(!rows.length||rows.length>30000)throw Error('Snapshot 2889 vacío o excesivo: revisión manual');
 const cents=v=>{if(!/^-?(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)?(?:\.[0-9]{1,2})?$/.test(v)||!v||v==='-')throw Error('Importe inválido');const n=Math.round(Number(v.replaceAll(',',''))*100);if(!Number.isSafeInteger(n))throw Error('Importe fuera de rango');return n;};
 const seen=new Set();
 return rows.map(row=>{if(row.length!==spec.length)throw Error('Fila incompleta');const r=Object.fromEntries(headers.map((h,i)=>[h,row[i].trim()]));for(const k of ['payment_id','customer_id','line_unique_key']){if(!/^[1-9][0-9]*$/.test(r[k]))throw Error(`ID inválido: ${k}`);}if(seen.has(r.payment_id))throw Error('Pago duplicado');seen.add(r.payment_id);if(r.transaction_type!=='Payment'||!r.payment_number||!r.payment_date||!r.last_modified_at)throw Error('Pago inválido');const raw=cents(r.amount),p=-raw,a=cents(r.applied_amount),u=cents(r.unapplied_amount);if(raw>=0||a<0||u<=0||p-a!==u)throw Error('Importes inconsistentes');return {...r,payment_total:p/100,applied_amount:a/100,unapplied_amount:u/100};});
}

export function parseOpenDocuments(name,text) {
 if (!['openInvoices','openCreditMemos'].includes(name)) throw Error('Reporte abierto inválido');
 const info=validateEvCsv(name,text), data=parseCsv(text), headers=data.shift().map(h=>h.trim());
 if(info.rows<1||info.rows>30000) throw Error('Captura vacía o excesiva: revisión manual');
 const cents=v=>{if(!/^-?(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)?(?:\.[0-9]{1,2})?$/.test(v)||!/[0-9]/.test(v))throw Error('Importe inválido');const n=Math.round(Number(v.replaceAll(',',''))*100);if(!Number.isSafeInteger(n))throw Error('Importe fuera de rango');return n;};
 return data.map(row=>{const r=Object.fromEntries(headers.map((h,i)=>[h,row[i].trim()]));
 if(!/^[1-9][0-9]*$/.test(r.internal_id)||!/^[1-9][0-9]*$/.test(r.customer_id)||!r.document_number||!r.last_modified_at||r.status!=='Open'||r.currency!=='USD')throw Error('Documento abierto inválido');
 const a=cents(r.amount),p=cents(r.amount_paid),b=cents(r.amount_remaining);
 if((name==='openInvoices'?a<=0:a>=0)||p<0||b<=0||Math.abs(a)!==p+b)throw Error('Saldo inconsistente: '+r.internal_id);
 return r;});
}
