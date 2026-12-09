"""Controlled CSV staging. No publishing or checkpoint advancement."""
import csv
import io
import asyncio
import hashlib
import json
from uuid import UUID
from datetime import date
from typing import Literal
from fastapi import APIRouter, HTTPException, Request, Security
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from pydantic import BaseModel, ConfigDict

router = APIRouter()
Report = Literal['customers','invoices','creditMemos','payments','salesDetails','items','inventory','customerBalances','paymentApplications','salesOrders','fulfillments']

class ImportRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    company_id: UUID
    source: Report
    mode: Literal['all','today','modified','historical']
    window_from: date | None = None
    window_to: date | None = None
    csv: str
    historical_block: int | None = None


EMPTY_HEADERS = {'invoices': ['internal_id', 'document_number', 'transaction_date', 'created_at', 'last_modified_at', 'due_date', 'customer_name', 'customer_id', 'sales_rep', 'sales_rep_id', 'status', 'terms', 'location', 'location_id', 'amount', 'amount_paid', 'amount_remaining', 'currency', 'memo', 'posting_period', 'created_from', 'territory', 'customer_location'], 'creditMemos': ['internal_id', 'document_number', 'transaction_date', 'created_at', 'last_modified_at', 'customer_name', 'customer_id', 'amount', 'status', 'location', 'location_id', 'account', 'account_id', 'currency', 'posting_period', 'sales_rep', 'sales_rep_id', 'territory', 'customer_location', 'amount_remaining', 'amount_paid', 'credit_memo_source', 'po_check'], 'payments': ['internal_id', 'document_number', 'transaction_date', 'created_at', 'last_modified_at', 'customer_name', 'customer_id', 'amount', 'status', 'location', 'location_id', 'account', 'account_id', 'currency', 'posting_period', 'sales_rep', 'sales_rep_id', 'territory', 'customer_location', 'po_check', 'payment_method', 'payment_method_id'], 'salesDetails': ['internal_id', 'document_number', 'transaction_date', 'created_at', 'last_modified_at', 'customer_name', 'customer_id', 'sales_rep', 'sales_rep_id', 'status', 'terms', 'location', 'location_id', 'amount', 'currency', 'posting_period', 'created_from', 'territory', 'customer_location', 'line_unique_key', 'quantity', 'transaction_quantity', 'po_check', 'estimated_cost', 'estimated_gross_profit', 'gross_profit_margin', 'estimated_unit_cost', 'cost_estimate_type', 'price_level', 'item_name', 'item_id', 'units', 'transaction_type', 'unit_price'], 'paymentApplications': ['payment_id', 'payment_number', 'payment_date', 'created_at', 'customer_name', 'applied_transaction', 'applied_amount', 'applied_link_type', 'line_amount', 'payment_total', 'foreign_amount', 'payment_method', 'po_check', 'status', 'location', 'account', 'exchange_rate', 'line_unique_key', 'line_id', 'is_posting', 'transaction_type', 'customer_id', 'applied_transaction_id', 'applied_document_number', 'applied_transaction_type', 'applied_transaction_date', 'applied_due_date', 'payment_method_id', 'location_id', 'last_modified_at', 'sales_rep', 'sales_rep_id'], 'salesOrders': ['sales_order_id', 'sales_order_number', 'order_date', 'created_at', 'customer_name', 'sales_rep', 'status', 'terms', 'location', 'territory', 'customer_location', 'customer_route', 'item_name', 'quantity_ordered', 'transaction_quantity', 'quantity_committed', 'quantity_fulfilled', 'quantity_billed', 'quantity_packed', 'quantity_picked', 'price_level', 'line_amount', 'order_total', 'amount_unbilled', 'estimated_cost', 'estimated_gross_profit', 'gross_profit_margin', 'estimated_unit_cost', 'cost_estimate_type', 'ship_date', 'actual_ship_date', 'closed_at', 'po_check', 'is_closed', 'line_unique_key', 'line_id', 'exchange_rate', 'approval_status', 'ship_complete', 'to_be_fulfilled', 'auto_closed_backorder', 'transaction_type', 'customer_id', 'sales_rep_id', 'location_id', 'item_id', 'unit_price', 'units', 'item_description', 'last_modified_at', 'currency'], 'fulfillments': ['fulfillment_id', 'fulfillment_number', 'fulfillment_date', 'created_at', 'created_from', 'customer_name', 'sales_rep', 'status', 'location', 'territory', 'customer_location', 'customer_route', 'warehouse', 'item_name', 'quantity_base', 'transaction_quantity', 'quantity_picked', 'quantity_packed', 'quantity_fulfilled', 'picked_at', 'packed_at', 'ship_date', 'actual_ship_date', 'shipping_carrier', 'ship_via', 'tracking_number', 'shipment_number', 'shipping_city', 'shipping_state', 'shipping_zip', 'shipping_cost', 'actual_shipping_cost', 'po_check', 'line_unique_key', 'line_id', 'transaction_type', 'is_posting', 'package_count', 'package_weight_lbs', 'to_location', 'originating_order_number', 'customer_id', 'sales_rep_id', 'location_id', 'item_id', 'units', 'item_description', 'last_modified_at', 'source_transaction_id', 'source_transaction_number', 'source_transaction_date', 'source_transaction_type']}

def parse_rows(text, source=None, mode=None):
    if len(text.encode('utf-8')) > 16 * 1024 * 1024:
        raise ValueError('CSV demasiado grande.')
    reader = csv.reader(io.StringIO(text, newline=''), strict=True)
    headers = [h.strip().lstrip('\ufeff').strip() for h in next(reader, [])]
    if not headers or len(headers) != len(set(headers)) or any(not h for h in headers):
        raise ValueError('Encabezados inválidos.')
    if source == 'payments':
        expected = set(EMPTY_HEADERS['payments'])
        actual = set(headers)
        if not expected <= actual or actual - expected - {'amount_remaining', 'amount_paid'}:
            raise ValueError('Payments: encabezados incompatibles.')
    rows = []
    for row in reader:
        if len(row) != len(headers):
            raise ValueError('Fila CSV incompleta.')
        record = dict(zip(headers, row))
        if source == 'payments':
            # Keep the established staging contract; these NetSuite fields are not authoritative for unapplied payments.
            record.pop('amount_remaining', None)
            record.pop('amount_paid', None)
        rows.append(record)
        if len(rows) > 30000:
            raise ValueError('Máximo 30,000 filas por prueba.')
    if not rows:
        if mode != 'modified' or source not in EMPTY_HEADERS:
            raise ValueError('CSV vacío: no se reemplaza staging.')
        expected = set(EMPTY_HEADERS[source])
        actual = set(headers)
        if not expected <= actual or actual - expected - ({'rate'} if source == 'salesDetails' else {'amount_remaining', 'amount_paid'} if source == 'payments' else set()):
            raise ValueError('CSV vacío con encabezados inesperados.')
    return rows

async def retry_rpc(rpc, request, command, data, token):
    for attempt in range(3):
        try:
            return await rpc(request, command, data, token, timeout=30)
        except HTTPException as exc:
            if exc.status_code not in (502, 504) or attempt == 2:
                raise
            await asyncio.sleep(2 ** attempt)

@router.post('/v1/ev-sync/stage')
async def stage(request: Request, payload: ImportRequest, credentials: HTTPAuthorizationCredentials = Security(HTTPBearer())):
    from .main import rpc
    token = credentials.credentials
    company = {'target_company': str(payload.company_id)}
    historical = payload.mode == 'historical'
    if historical and (not payload.historical_block or not payload.window_from or not payload.window_to):
        raise HTTPException(422, 'El histórico requiere un bloque y su rango.')
    if not historical and payload.historical_block is not None:
        raise HTTPException(422, 'Bloque histórico incompatible con este modo.')
    await rpc(request, 'ev_stage_authorize', company, token)
    try:
        rows = parse_rows(payload.csv, payload.source, payload.mode)
    except (ValueError, csv.Error) as exc:
        raise HTTPException(422, str(exc)) from exc
    # Stable order-sensitive identity; database checks each batch independently.
    manifest = hashlib.sha256(json.dumps(rows, sort_keys=True, ensure_ascii=False, separators=(',', ':')).encode('utf-8')).hexdigest()
    async def events():
        try:
            args = {**company, 'target_source':payload.source, 'target_mode':payload.mode, 'total_rows':len(rows), 'manifest':manifest}
            if payload.mode in ('modified', 'historical'):
                args.update(window_from=str(payload.window_from) if payload.window_from else None, window_to=str(payload.window_to) if payload.window_to else None)
            if historical:
                args.pop('target_mode')
                args['target_block'] = payload.historical_block
                run = await retry_rpc(rpc, request, 'ev_stage_begin_history', args, token)
                if 'confirmed' in run:
                    yield json.dumps({'result': {'run_id': run['run_id'], 'reused': True}})+'\n'
                    return
            else:
                command = 'ev_stage_begin_window' if payload.mode == 'modified' else 'ev_stage_begin'
                run = await retry_rpc(rpc, request, command, args, token)
            scope = {**company, 'target_run':run['run_id']}
            reused = True
            for offset in range(0, len(rows), 500):
                batch = rows[offset:offset+500]
                result = await retry_rpc(rpc, request, 'ev_stage_batch', {**scope, 'batch_index':offset//500, 'input_rows':batch}, token)
                reused = reused and result['reused']
                yield json.dumps({'progress':offset+len(batch),'total':len(rows)})+'\n'
            result = await retry_rpc(rpc, request, 'ev_stage_finish', scope, token)
            result['reused'] = reused and result['reused']
            yield json.dumps({'result':result})+'\n'
        except HTTPException as exc:
            yield json.dumps({'error':str(exc.detail)})+'\n'
    from fastapi.responses import StreamingResponse
    return StreamingResponse(events(), media_type='application/x-ndjson', headers={'Cache-Control':'no-store','X-Accel-Buffering':'no'})
