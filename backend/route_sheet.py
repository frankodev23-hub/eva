from datetime import date
from decimal import Decimal
from io import BytesIO
from typing import Annotated, Literal
from uuid import UUID

import httpx
from fastapi import APIRouter, HTTPException, Request, Security
from fastapi.responses import Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.properties import PageSetupProperties
from pydantic import BaseModel, Field, StringConstraints, model_validator
from starlette.concurrency import run_in_threadpool

router = APIRouter()
bearer = HTTPBearer()
HeaderText = Annotated[str, StringConstraints(max_length=120)]
Money = Annotated[Decimal, Field(max_digits=11, decimal_places=2)]
COLUMNS = (
    "Nombre", "Tipo", "Número", "Monto $$ Invoices", "Monto $$ Créditos/Cobros",
    "Tipo de pago", "No. cheque", "Monto recibido", "Comentarios",
)
AMOUNT_FORMAT = '"$"#,##0.00;-"$"#,##0.00'


class RouteHeader(BaseModel):
    date: HeaderText
    route: Annotated[str, StringConstraints(max_length=3000)]
    driver: HeaderText
    vehicle: HeaderText
    sellers: Annotated[str, StringConstraints(max_length=3000)]
    mileage: HeaderText
    fuel: HeaderText
    extras: HeaderText
    territory: HeaderText

    @model_validator(mode="after")
    def required_route_fields(self):
        for name in ("date", "territory", "route", "driver", "vehicle", "sellers"):
            if not getattr(self, name).strip():
                raise ValueError(f"Completa el campo {name}.")
        date.fromisoformat(self.date)
        return self


class RouteRow(BaseModel):
    customer: Annotated[str, StringConstraints(min_length=1, max_length=300)]
    document: Annotated[str, StringConstraints(min_length=1, max_length=120)]
    kind: Literal["INVOICE", "CREDIT", "COBRO"]
    amount: Money
    payment: Annotated[str, StringConstraints(max_length=40)]
    check: Annotated[str, StringConstraints(max_length=40)]
    received: Annotated[Money, Field(ge=0)] | None
    comments: Annotated[str, StringConstraints(max_length=240)]


class RouteSheet(BaseModel):
    company_id: UUID
    header: RouteHeader
    rows: Annotated[list[RouteRow], Field(min_length=1, max_length=2000)]


def build_workbook(sheet: RouteSheet) -> bytes:
    book = Workbook()
    page = book.active
    page.title = "Hoja de ruta"
    page.sheet_view.showGridLines = False
    page.freeze_panes = "A9"
    page.sheet_properties.pageSetUpPr = PageSetupProperties(fitToPage=True)
    page.page_setup.orientation = "landscape"
    page.page_setup.paperSize = page.PAPERSIZE_LETTER
    page.page_setup.fitToWidth = 1
    page.page_setup.fitToHeight = 0
    page.print_title_rows = "1:8"
    page.page_margins.left = page.page_margins.right = 0.23

    def write_text(address, value):
        cell = page[address]
        cell.value = value
        cell.data_type = "s"

    header = sheet.header
    for start, end, label, value in (
        ("A1", "B1", "$$ Gasolina", header.fuel), ("D1", "E1", "Millage", header.mileage),
        ("G1", "H1", "Vehículo", header.vehicle), ("A2", "B2", "$$ Extras", header.extras),
        ("A3", "B3", "Fecha", header.date), ("D3", "E3", "Ruta", header.route),
        ("G3", "H3", "Chofer", header.driver), ("A4", "B4", "Vendedor(es)", header.sellers),
    ):
        page[start] = label
        page[start].font = Font(bold=True)
        write_text(end, value)
    if header.date:
        try:
            page["B3"] = date.fromisoformat(header.date)
            page["B3"].number_format = "mm/dd/yyyy"
        except ValueError:
            pass
    page.merge_cells("B4:I4")
    page.merge_cells("A6:C6")
    page["A6"] = "GRAN TOTAL"
    page.merge_cells("F6:G6")
    page["F6"] = "TOTAL RECIBIDO"
    end = len(sheet.rows) + 8
    page["D6"] = f"=SUM(D9:E{end})"
    page["H6"] = f"=SUM(H9:H{end})"
    page["I6"] = "E=Entregado  N=No Entregado\nNR=No recibió  RT=Retornos"
    page["I6"].alignment = Alignment(wrap_text=True)
    page.row_dimensions[6].height = 28
    page.row_dimensions[7].height = 7
    for label, value in (("A1", "B1"), ("D1", "E1"), ("G1", "H1"), ("A2", "B2"),
                         ("A3", "B3"), ("D3", "E3"), ("G3", "H3"), ("A4", "B4")):
        page[label].fill = PatternFill("solid", fgColor="EAF0E4")
        page[value].alignment = Alignment(vertical="center", wrap_text=True)
    for ref in ("A6", "D6", "F6", "H6"):
        page[ref].fill = PatternFill("solid", fgColor="DDE9D4")
    for ref in ("A6", "D6", "F6", "H6"):
        page[ref].font = Font(bold=True)
    for ref in ("D6", "H6"):
        page[ref].number_format = AMOUNT_FORMAT

    line = Side(style="thin", color="444444")
    border = Border(left=line, right=line, top=line, bottom=line)
    for index, (label, width) in enumerate(zip(COLUMNS, (33, 12, 12, 16, 18, 15, 14, 16, 33)), 1):
        page.column_dimensions[get_column_letter(index)].width = width
        cell = page.cell(8, index, label)
        cell.fill = PatternFill("solid", fgColor="BDD5AE")
        cell.font = Font(bold=True)
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = border
    page.row_dimensions[8].height = 28

    colors = {"INVOICE": "F4C9AB", "CREDIT": "D7EABF", "COBRO": "E3D1F1"}
    for index, row in enumerate(sheet.rows, 9):
        for column, value in (("A", row.customer), ("B", row.kind), ("C", row.document),
                              ("F", row.payment), ("G", row.check), ("I", row.comments)):
            write_text(f"{column}{index}", value)
        page[f"B{index}"].fill = PatternFill("solid", fgColor=colors[row.kind])
        page[f"{'D' if row.kind == 'INVOICE' else 'E'}{index}"] = row.amount
        page[f"H{index}"] = row.received
        for column in "DEH":
            page[f"{column}{index}"].number_format = AMOUNT_FORMAT
        for cell in page[index]:
            cell.border = border
            cell.alignment = Alignment(vertical="center", wrap_text=True)
        lines = max(1, (len(row.customer) + 29) // 30, (len(row.comments) + 29) // 30)
        page.row_dimensions[index].height = max(23, 15 * lines)
    page.print_area = f"A1:I{end}"
    output = BytesIO()
    book.save(output)
    return output.getvalue()


@router.post("/route-sheet")
async def export_route_sheet(
    sheet: RouteSheet, request: Request, credentials: HTTPAuthorizationCredentials = Security(bearer),
):
    try:
        company = await request.app.state.supabase.get(
            "companies", params={"id": f"eq.{sheet.company_id}", "select": "id", "limit": 1},
            headers={"Authorization": f"Bearer {credentials.credentials}"},
        )
    except httpx.HTTPError as exc:
        raise HTTPException(502, "No se pudo verificar el acceso a la empresa.") from exc
    if not company.is_success or not company.json():
        raise HTTPException(403, "Sin acceso a la empresa.")
    workbook = await run_in_threadpool(build_workbook, sheet)
    return Response(
        workbook, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="EVA-hoja-de-ruta.xlsx"', "Cache-Control": "no-store"},
    )
