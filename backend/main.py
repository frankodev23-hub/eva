from datetime import date
import os
from time import perf_counter
from contextlib import asynccontextmanager, nullcontext
from typing import Literal
from urllib.parse import urlsplit
from uuid import UUID

import httpx
from dotenv import load_dotenv
from fastapi import FastAPI, File, HTTPException, Query, Request, Security, UploadFile
from fastapi.responses import Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, ConfigDict, ValidationError
from starlette.concurrency import run_in_threadpool

from .credit_reports import build_credit_workbook
from .general_credit_excel import parse_general_credit_csv, parse_general_credits
from .customer_excel import MAX_UPLOAD, customers_modified_between, parse_customers
from .followup import router as followup_router
from .route_sheet import router as route_sheet_router
from .ev_import import router as ev_import_router

load_dotenv(".env.local")


@asynccontextmanager
async def lifespan(app: FastAPI):
    async with httpx.AsyncClient(
        base_url=os.environ["SUPABASE_URL"].rstrip("/") + "/rest/v1/",
        headers={"apikey": os.environ["SUPABASE_PUBLISHABLE_KEY"]},
        timeout=15,
    ) as client, httpx.AsyncClient(timeout=8) as invitation_client:
        app.state.invitation_client = invitation_client
        app.state.supabase = client
        yield


app = FastAPI(title="EVA", lifespan=lifespan)
app.include_router(followup_router)
app.include_router(route_sheet_router)
app.include_router(ev_import_router)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[os.getenv("EVA_WEB_ORIGIN", "http://localhost:3000")],
    allow_methods=["GET", "POST"],
    allow_headers=["Authorization", "Content-Type"],
)
bearer = HTTPBearer()


class CompanyName(BaseModel):
    company_name: str


class CompanyTarget(BaseModel):
    model_config = ConfigDict(extra="forbid")
    target_company: UUID


class Role(CompanyTarget):
    role_name: str


class Assignment(CompanyTarget):
    target_role: UUID
    target_location: str = ""
    target_sales_rep: str = ""
    extra_roles: list[Literal["billing", "credits_returns", "collections"]] | None = None
    additional_role_ids: list[UUID] | None = None
    additional_locations: list[str] | None = None
    target_driver_label: str | None = None


class Invitation(Assignment):
    employee_email: str


class Cancellation(CompanyTarget):
    employee_email: str


class NetSuiteAccount(CompanyTarget):
    account: str


class Employee(Assignment):
    employee: UUID
    employee_active: bool


commands = {
    "create_company": CompanyName,
    "add_company_role": Role,
    "invite_employee_with_assignment": Invitation,
    "cancel_employee_invitation": Cancellation,
    "my_company_invitations": None,
    "accept_company_invitation": CompanyTarget,
    "update_employee_with_assignment": Employee,
    "set_netsuite_account": NetSuiteAccount,
}
Command = Literal[
    "create_company", "add_company_role", "invite_employee_with_assignment",
    "cancel_employee_invitation", "my_company_invitations",
    "accept_company_invitation", "update_employee_with_assignment", "set_netsuite_account",
]


@app.get("/health")
def health():
    return {"status": "ok", "employee_additional_roles": True, "employee_company_roles": True, "employee_multiple_locations": True}


@app.post("/v1/companies/actions/{command}")
async def company_action(
    command: Command,
    request: Request,
    payload: dict,
    credentials: HTTPAuthorizationCredentials = Security(bearer),
):
    started = perf_counter()
    schema = commands[command]
    try:
        data = schema.model_validate(payload).model_dump(mode="json") if schema else {}
    except ValidationError as error:
        fields = {item["loc"][0] for item in error.errors() if item["loc"]}
        labels = {
            "target_role": "Rol principal", "extra_roles": "Roles adicionales", "additional_role_ids": "Roles de la empresa",
            "target_company": "Empresa", "employee": "Empleado", "employee_email": "Correo",
            "target_location": "Ubicación", "target_sales_rep": "Vendedor",
            "target_driver_label": "Conductor", "employee_active": "Estado", "company_name": "Nombre de la empresa",
            "role_name": "Nombre del rol", "account": "Cuenta de NetSuite",
        }
        invalid = ", ".join(label for key, label in labels.items() if key in fields)
        detail = f"Revisa estos campos: {invalid}." if invalid else "La solicitud contiene campos incompatibles."
        raise HTTPException(422, detail) from error
    procedures = {"invite_employee_with_assignment": "invite_employee_with_roles",
                  "update_employee_with_assignment": "update_employee_with_roles"}
    procedure = command
    if command in procedures:
        selected_roles = data.pop("additional_role_ids", None)
        locations = data.pop("additional_locations", None)
        driver_label = data.pop("target_driver_label", None)
        if driver_label is not None:
            procedure = procedures[command].replace("_with_roles", "_with_driver")
            data.update(target_driver_label=driver_label, additional_locations=locations or [],
                        additional_role_ids=selected_roles or [], extra_roles=data.get("extra_roles") or [])
        elif locations is not None:
            procedure = procedures[command].replace("_with_roles", "_with_locations")
            data.update(additional_locations=locations, additional_role_ids=selected_roles or [],
                        extra_roles=data.get("extra_roles") or [])
        elif selected_roles is not None:
            procedure = procedures[command].replace("_with_roles", "_with_company_roles")
            data["additional_role_ids"] = selected_roles
            data["extra_roles"] = data.get("extra_roles") or []
        elif data.get("extra_roles") is None:
            data.pop("extra_roles", None)
        else:
            procedure = procedures[command]
    validated = perf_counter()
    result = await rpc(request, procedure, data, credentials.credentials)
    if command == "invite_employee_with_assignment":
        # Send only after the caller's authenticated RPC validates role and tenant.
        created = perf_counter()
        submitted = await send_employee_invitation(data["employee_email"], request.app.state.invitation_client)
        # Auth generates and submits the email in one HTTP operation.
        return {"email_submitted": submitted, "timing_ms": {
            "validation": round((validated - started) * 1000, 2),
            "invitation_rpc": round((created - validated) * 1000, 2),
            "auth_delivery": round((perf_counter() - created) * 1000, 2),
        }}
    return result


async def send_employee_invitation(email: str, pool: httpx.AsyncClient | None = None) -> bool:
    secret = os.getenv("SUPABASE_SECRET_KEY", "").strip() or os.getenv("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    publishable = os.getenv("SUPABASE_PUBLISHABLE_KEY", "").strip()
    origin = os.getenv("EVA_WEB_ORIGIN", "").strip().rstrip("/")
    site = urlsplit(origin)
    if (not secret or not publishable or site.scheme != "https" or not site.hostname
            or site.hostname == "localhost" or site.username or site.password or site.path or site.query or site.fragment):
        return False

    base = os.environ["SUPABASE_URL"].rstrip("/") + "/auth/v1"
    recipient = email.strip().lower()
    admin_headers = {"apikey": secret}
    if not secret.startswith("sb_secret_"):
        admin_headers["Authorization"] = f"Bearer {secret}"
    try:
        async with (nullcontext(pool) if pool is not None else httpx.AsyncClient(timeout=8)) as client:
            invitation = await client.post(
                f"{base}/invite", headers=admin_headers,
                params={"redirect_to": f"{origin}/employee/setup"},
                json={"email": recipient},
            )
            if invitation.is_success:
                return True
            try:
                code = invitation.json().get("error_code")
            except (AttributeError, ValueError):
                return False
            if code not in {"email_exists", "user_already_exists"}:
                return False
            link = await client.post(
                f"{base}/otp", headers={"apikey": publishable},
                params={"redirect_to": f"{origin}/employee/setup"},
                json={"email": recipient, "create_user": False},
            )
            return link.is_success
    except httpx.RequestError:
        return False


@app.post("/v1/companies/{company_id}/customers/import")
async def customer_import(
    company_id: UUID, request: Request, file: UploadFile = File(),
    preview: bool = Query(True),
    modified_from: date | None = Query(None), modified_to: date | None = Query(None),
    credentials: HTTPAuthorizationCredentials = Security(bearer),
):
    filename = (file.filename or "").replace("\\", "/").split("/")[-1]
    if not filename.lower().endswith(".xlsx") or len(filename) > 255:
        raise HTTPException(422, "Selecciona un archivo Excel .xlsx.")
    content = await file.read(MAX_UPLOAD + 1)
    if len(content) > MAX_UPLOAD:
        raise HTTPException(413, "El Excel supera los 10 MB permitidos.")
    try:
        sheet, columns, customers = await run_in_threadpool(parse_customers, content)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    if modified_from is not None or modified_to is not None:
        if modified_from is None or modified_to is None or modified_from > modified_to:
            raise HTTPException(422, "Indica un rango válido de modificación de clientes.")
        try:
            customers = customers_modified_between(columns, customers, modified_from, modified_to)
        except ValueError as error:
            raise HTTPException(422, str(error)) from error
        totals = await rpc(request, "sync_eva_customer_catalog", {
            "target_company": str(company_id), "customer_rows": customers, "preview": preview,
        }, credentials.credentials)
    else:
        totals = await rpc(request, "import_customers", {
            "target_company": str(company_id), "file_name": filename,
            "customer_rows": customers, "preview": preview,
        }, credentials.credentials)
    return {"sheet": sheet, "columns": columns, "totals": totals,
            "sample": customers[:5] if preview else []}


@app.post("/v1/companies/{company_id}/credits/general-import")
async def import_general_credits(
    company_id: UUID, request: Request, file: UploadFile = File(),
    preview: bool = Query(True),
    credentials: HTTPAuthorizationCredentials = Security(bearer),
):
    if not (file.filename or "").lower().endswith(".xlsx"):
        raise HTTPException(422, "Selecciona un archivo Excel .xlsx.")
    params = {"target_company": str(company_id)}
    token = credentials.credentials
    await rpc(request, "import_eva_general_credit_lines", {**params, "records": []}, token)
    content = await file.read(MAX_UPLOAD + 1)
    if len(content) > MAX_UPLOAD:
        raise HTTPException(413, "El Excel supera los 10 MB permitidos.")
    try:
        sheet, rows = await run_in_threadpool(parse_general_credits, content)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error

    inserted = 0
    if not preview:
        for offset in range(0, len(rows), 250):
            try:
                inserted += await rpc(request, "import_eva_general_credit_lines", {
                    **params, "records": rows[offset:offset + 250],
                }, token)
            except HTTPException as error:
                raise HTTPException(error.status_code,
                                    f"{error.detail} Líneas nuevas confirmadas: {inserted}. "
                                    "Puedes repetir la carga del mismo Excel.") from error
    return {"sheet": sheet, "count": len(rows), "inserted": inserted, "sample": rows[:5] if preview else []}


@app.post("/v1/companies/{company_id}/credits/sync-2870")
@app.post("/v1/companies/{company_id}/credits/sync-934")
async def sync_general_credit_report(
    company_id: UUID, request: Request, file: UploadFile = File(),
    from_day: date | None = Query(None), to_day: date | None = Query(None),
    credentials: HTTPAuthorizationCredentials = Security(bearer),
):
    if (from_day is None) != (to_day is None) or (from_day and to_day and from_day > to_day):
        raise HTTPException(422, "Indica un período válido para el detalle de créditos.")
    params = {"target_company": str(company_id)}
    token = credentials.credentials
    command = "sync_eva_general_credit_934"
    await rpc(request, command, {**params, "records": []}, token)
    excel = (file.filename or "").lower().endswith(".xlsx")
    limit = MAX_UPLOAD if excel else 20 * 1024 * 1024
    content = await file.read(limit + 1)
    if len(content) > limit:
        raise HTTPException(413, "El archivo de detalle de créditos supera el tamaño permitido.")
    try:
        if excel:
            _, rows = await run_in_threadpool(parse_general_credits, content, True)
        else:
            rows = await run_in_threadpool(parse_general_credit_csv, content)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    if from_day and to_day:
        first_day, last_day = from_day.isoformat(), to_day.isoformat()
        rows = [row for row in rows if first_day <= row["credit_date"] <= last_day]
    inserted = 0
    processed = 0
    pending = [(offset, rows[offset:offset + 100]) for offset in range(0, len(rows), 100)]
    while pending:
        offset, batch = pending.pop(0)
        try:
            inserted += await rpc(request, command, {**params, "records": batch}, token, timeout=30)
        except HTTPException as error:
            if error.status_code == 504 and len(batch) > 25:
                middle = len(batch) // 2
                pending[:0] = [(offset, batch[:middle]), (offset + middle, batch[middle:])]
                continue
            raise HTTPException(
                error.status_code,
                f"{error.detail} Lote {offset + 1}–{offset + len(batch)} de {len(rows)}. "
                f"Líneas verificadas: {processed}. Líneas nuevas confirmadas: {inserted}.",
            ) from error
        processed += len(batch)
    return {"count": len(rows), "inserted": inserted}


@app.get("/v1/companies/{company_id}/credits/monthly-export")
async def export_credit_month(company_id: UUID, request: Request, month: str, report: Literal["ph","midway"],
                              credentials: HTTPAuthorizationCredentials = Security(bearer),
                              location: str | None = Query(None, max_length=250),
                              ph_movement: Literal["all", "credit", "return"] = "all",
                              category: Literal["GNA", "Mix"] | None = None):
    try:
        first = date.fromisoformat(month + "-01").isoformat()
    except ValueError as error:
        raise HTTPException(422, "Selecciona un mes válido.") from error
    payload = await rpc(request, "credit_month_report", {
        "target_company": str(company_id), "target_month": first, "target_location": location,
    },
                        credentials.credentials)
    workbook = await run_in_threadpool(build_credit_workbook, payload["rows"], report, ph_movement, category)
    suffix = {"credit": "-creditos", "return": "-retornos"}.get(ph_movement, "") if report == "ph" else ""
    return Response(workbook, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": f'attachment; filename="{report}{suffix}-{first[:7]}.xlsx"'})


async def rpc(request: Request, command: str, data: dict, token: str, *, timeout: float = 15):
    try:
        response = await request.app.state.supabase.post(
            f"rpc/{command}", json=data,
            headers={"Authorization": f"Bearer {token}"}, timeout=timeout,
        )
    except httpx.TimeoutException as error:
        raise HTTPException(504, "Supabase no confirmó la operación dentro del tiempo permitido.") from error
    except httpx.RequestError as error:
        raise HTTPException(502, "No se pudo conectar con Supabase.") from error
    if response.is_success:
        return response.json() if response.content else None
    if response.status_code in (401, 403):
        raise HTTPException(response.status_code, "Tu sesión no tiene acceso a esta operación.")
    try:
        details = response.json()
    except ValueError:
        details = {}
    code = details.get("code") if isinstance(details, dict) else None
    messages = {
        "23503": "El rol no pertenece a esta empresa.",
        "23505": "Ya existe un registro con ese nombre.",
        "23514": "Revisa el nombre y su longitud.",
        "PGRST202": "Falta aplicar la migración correspondiente en Supabase.",
    }
    if code == "57014":
        raise HTTPException(504, "Supabase canceló la consulta por tiempo de ejecución.")
    if code == "P0001":
        raise HTTPException(400, details.get("message", "No se pudo completar la operación."))
    if code in messages:
        raise HTTPException(400, messages[code])
    raise HTTPException(502, "Supabase no pudo completar la operación.")
