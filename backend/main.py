from datetime import date
import os
from contextlib import asynccontextmanager
from typing import Literal
from urllib.parse import urlsplit
from uuid import UUID

import httpx
from dotenv import load_dotenv
from fastapi import FastAPI, File, HTTPException, Query, Request, Security, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, ConfigDict, ValidationError
from starlette.concurrency import run_in_threadpool

from .customer_excel import MAX_UPLOAD, customers_modified_between, parse_customers
from .followup import router as followup_router
from .route_sheet import router as route_sheet_router

load_dotenv(".env.local")


@asynccontextmanager
async def lifespan(app: FastAPI):
    async with httpx.AsyncClient(
        base_url=os.environ["SUPABASE_URL"].rstrip("/") + "/rest/v1/",
        headers={"apikey": os.environ["SUPABASE_PUBLISHABLE_KEY"]},
        timeout=15,
    ) as client:
        app.state.supabase = client
        yield


app = FastAPI(title="EVA", lifespan=lifespan)
app.include_router(followup_router)
app.include_router(route_sheet_router)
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
    schema = commands[command]
    try:
        data = schema.model_validate(payload).model_dump(mode="json") if schema else {}
    except ValidationError as error:
        fields = {item["loc"][0] for item in error.errors() if item["loc"]}
        labels = {
            "target_role": "Rol principal", "extra_roles": "Roles adicionales", "additional_role_ids": "Roles de la empresa",
            "target_company": "Empresa", "employee": "Empleado", "employee_email": "Correo",
            "target_location": "Ubicación", "target_sales_rep": "Vendedor",
            "employee_active": "Estado", "company_name": "Nombre de la empresa",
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
        if locations is not None:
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
    result = await rpc(request, procedure, data, credentials.credentials)
    if command == "invite_employee_with_assignment":
        # Send only after the caller's authenticated RPC validates role and tenant.
        return {"email_submitted": await send_employee_invitation(data["employee_email"])}
    return result


async def send_employee_invitation(email: str) -> bool:
    secret = os.getenv("SUPABASE_SECRET_KEY", "").strip() or os.getenv("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    publishable = os.getenv("SUPABASE_PUBLISHABLE_KEY", "").strip()
    origin = os.getenv("EVA_WEB_ORIGIN", "").strip().rstrip("/")
    site = urlsplit(origin)
    if not secret or not publishable or site.scheme != "https" or not site.hostname or site.hostname == "localhost":
        return False

    base = os.environ["SUPABASE_URL"].rstrip("/") + "/auth/v1"
    recipient = email.strip().lower()
    admin_headers = {"apikey": secret}
    if not secret.startswith("sb_secret_"):
        admin_headers["Authorization"] = f"Bearer {secret}"
    try:
        async with httpx.AsyncClient(timeout=8) as client:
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
                params={"redirect_to": f"{origin}/business"},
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


async def rpc(request: Request, command: str, data: dict, token: str):
    try:
        response = await request.app.state.supabase.post(
            f"rpc/{command}", json=data,
            headers={"Authorization": f"Bearer {token}"},
        )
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
    code = details.get("code")
    messages = {
        "23503": "El rol no pertenece a esta empresa.",
        "23505": "Ya existe un registro con ese nombre.",
        "23514": "Revisa el nombre y su longitud.",
        "PGRST202": "Falta aplicar la migración correspondiente en Supabase.",
    }
    if code == "P0001":
        raise HTTPException(400, details.get("message", "No se pudo completar la operación."))
    if code in messages:
        raise HTTPException(400, messages[code])
    raise HTTPException(502, "Supabase no pudo completar la operación.")
