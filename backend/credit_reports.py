from datetime import date
from io import BytesIO

from openpyxl import Workbook
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter

from .general_credit_excel import COLUMNS

HEADERS = {
    "PH": ("Sales Rep", "Date", "Document Number", "Customer", "Location: Name",
           "Item: Name", "Quantity", "Description", "Expired Date", "Unit Price", "Total"),
    "GNA": ("UPC Code", "Product Description", "Ordered Cases", "Delivered Cases",
            "Lote", "Exp Date", "Billed Price", "LOCACION", "Total Claim"),
}
HEADERS["Mix"] = HEADERS["GNA"]


def _is_ph_credit(row: dict) -> bool:
    cells = row["cells"]
    item = " ".join(str(cells[5] or "").lower().split()) if len(cells) > 5 else ""
    return "inventory damage" in item or "inventory expired" in item


def build_credit_workbook(rows: list[dict], report: str, ph_movement: str = "all", category: str | None = None) -> bytes:
    if report == "ph" and ph_movement != "all":
        rows = [row for row in rows if row["category"] == "PH"
                and _is_ph_credit(row) == (ph_movement == "credit")]
    groups = ("PH",) if report == "ph" else ((category,) if category else ("Mix", "GNA"))
    rows = [row for row in rows if row["category"] in groups]
    workbook = Workbook()
    workbook.remove(workbook.active)
    for category in groups:
        sheet = workbook.create_sheet("General" if category == "PH" else category)
        headers = HEADERS[category]
        sheet.append(headers)
        for cell in sheet[1]:
            cell.fill = PatternFill("solid", fgColor="164B50")
            cell.font = Font(color="FFFFFF", bold=True)
        for row in rows:
            if row["category"] != category:
                continue
            data = row["cells"][:len(headers)]
            if category in ("Mix", "GNA") and len(data) == 8:
                location = (row.get("netsuite") or {}).get("location")
                data = [*data[:7], location, data[7]]
            sheet.append([None] * len(headers))
            for index, raw in enumerate(data, 1):
                cell = sheet.cell(sheet.max_row, index)
                # Preserve text such as zero-padded UPCs and prevent user-provided formulas.
                if isinstance(raw, str):
                    if headers[index-1] in ("Date", "Expired Date", "Exp Date"):
                        try:
                            cell.value = date.fromisoformat(raw)
                            cell.number_format = "yyyy-mm-dd"
                            continue
                        except ValueError:
                            pass
                    cell.value = ILLEGAL_CHARACTERS_RE.sub("", raw)[:32767]
                    cell.data_type = "s"
                else:
                    cell.value = raw
                if headers[index-1] in ("Unit Price", "Total", "Billed Price", "Total Claim"):
                    cell.number_format = '"$"#,##0.00;-"$"#,##0.00'
        sheet.freeze_panes = "A2"
        sheet.auto_filter.ref = sheet.dimensions
        if sheet.max_row > 1:
            last = sheet.max_row
            column = get_column_letter(len(headers))
            sheet.cell(last + 1, len(headers)-1, "Total")
            sheet.cell(last + 1, len(headers), f"=SUM({column}2:{column}{last})").number_format = '"$"#,##0.00;-"$"#,##0.00'
        for index, label in enumerate(headers, 1):
            sheet.column_dimensions[get_column_letter(index)].width = 42 if label in (
                "Customer", "Description", "Product Description", "Item Name", "Sales Rep") else max(15, len(label) + 3)
    source_rows = [row for row in rows if row["category"] in groups and row.get("netsuite")]
    if source_rows:
        detail = workbook.create_sheet("Detalle NetSuite")
        detail.append(["Categoría", *[label.title() for label in COLUMNS], "Vencimiento EVA", "Lote EVA"])
        for row_number, row in enumerate(source_rows, 2):
            values = row["cells"]
            expiry, lot = (values[8], None) if row["category"] == "PH" else (values[5], values[4])
            source = [row["category"], *[row["netsuite"].get(key) for key in COLUMNS.values()], expiry, lot]
            for index, value in enumerate(source, 1):
                cell = detail.cell(row_number, index)
                if isinstance(value, str):
                    cell.value = ILLEGAL_CHARACTERS_RE.sub("", value)[:32767]
                    cell.data_type = "s"
                else:
                    cell.value = value
        for cell in detail[1]:
            cell.fill = PatternFill("solid", fgColor="164B50")
            cell.font = Font(color="FFFFFF", bold=True)
            detail.column_dimensions[cell.column_letter].width = max(17, len(cell.value) + 2)
        detail.freeze_panes = "A2"
        detail.auto_filter.ref = detail.dimensions
    output = BytesIO()
    workbook.save(output)
    return output.getvalue()
