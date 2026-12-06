from datetime import date
from io import BytesIO

from openpyxl import Workbook
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter

HEADERS = {
    "PH": ("Sales Rep", "Date", "Document Number", "Customer", "Location: Name",
           "Item: Name", "Quantity", "Description", "Expired Date", "Unit Price", "Total"),
    "GNA": ("UPC Code", "Product Description", "Ordered Cases", "Delivered Cases",
            "Lote", "Exp Date", "Billed Price", "Total Claim"),
}
HEADERS["Mix"] = HEADERS["GNA"]


def build_credit_workbook(rows: list[dict], report: str) -> bytes:
    workbook = Workbook()
    workbook.remove(workbook.active)
    for category in (("PH",) if report == "ph" else ("Mix", "GNA")):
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
    output = BytesIO()
    workbook.save(output)
    return output.getvalue()
