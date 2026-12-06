import csv
import hashlib
import json
import re
from collections import Counter
from datetime import date, datetime
from decimal import Decimal
from io import StringIO

from .customer_excel import open_customer_workbook


COLUMNS = {
    "sales rep": "seller",
    "date": "credit_date",
    "document number": "document_number",
    "transaction type": "transaction_type",
    "customer project cad external id": "customer_external_id",
    "customer": "customer",
    "item vendor name code": "item_vendor",
    "location name": "location",
    "item name": "item",
    "quantity": "quantity",
    "description": "description",
    "unit price": "unit_price",
    "total": "total",
}
REQUIRED = {"credit_date", "document_number", "transaction_type", "customer", "location", "item", "quantity", "unit_price", "total"}


def label(value):
    return re.sub(r"[^a-z0-9]+", " ", str(value or "").casefold()).strip()


def parse_date(value):
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    raw = str(value or "").strip()
    for pattern in ("%Y-%m-%d", "%m/%d/%Y", "%m/%d/%y"):
        try:
            return datetime.strptime(raw, pattern).date().isoformat()
        except ValueError:
            continue
    raise ValueError("Fecha inválida. Usa el formato del reporte de NetSuite.")


def parse_general_credits(content, normalize_numbers=False):
    workbook = open_customer_workbook(content)
    try:
        for sheet in workbook:
            source = enumerate(sheet.iter_rows(max_col=100, values_only=True), 1)
            for number, row in source:
                mapped = {COLUMNS[key]: index for index, cell in enumerate(row)
                          if (key := label(cell)) in COLUMNS}
                if REQUIRED <= mapped.keys():
                    return sheet.title, extract_rows(source, mapped, normalize_numbers=normalize_numbers)
                if number >= 30:
                    break
        raise ValueError("No se encontraron los encabezados del Reporte Créditos General.")
    finally:
        workbook.close()


def extract_rows(source, mapped, normalize_numbers=False, max_rows=100_000):
    rows = []
    occurrences = Counter()
    for number, row in source:
        if number > max_rows:
            raise ValueError(f"El reporte supera las {max_rows:,} filas por archivo.")
        values = {key: row[index] for key, index in mapped.items()}
        if not str(values["document_number"] or "").strip():
            if values["credit_date"] and values["transaction_type"]:
                raise ValueError(f"Fila {number}: falta Document Number.")
            continue
        try:
            values["credit_date"] = parse_date(values["credit_date"])
        except ValueError as error:
            raise ValueError(f"Fila {number}: {error}") from error
        values = {key: str(value).strip() if value is not None else "" for key, value in values.items()}
        values["document_number"] = values["document_number"].upper()
        identity = values
        if normalize_numbers:
            identity = {key: value for key, value in values.items() if value}
            for key in ("quantity", "unit_price", "total"):
                raw = identity.get(key, "")
                if raw.startswith("(") and raw.endswith(")"):
                    raw = "-" + raw[1:-1]
                raw = re.sub(r"[$,\s]", "", raw)
                if re.fullmatch(r"[+-]?[0-9]+(?:\.[0-9]+)?", raw):
                    canonical = format(Decimal(raw), "f")
                    if "." in canonical:
                        canonical = canonical.rstrip("0").rstrip(".")
                    identity[key] = "0" if canonical == "-0" else canonical
        serialized = json.dumps(identity, sort_keys=True, ensure_ascii=False)
        digest = hashlib.sha256(serialized.encode()).hexdigest()
        occurrences[digest] += 1
        rows.append({"row_key": f"{digest}:{occurrences[digest]}", **values})
    if not rows:
        raise ValueError("El Excel no contiene líneas con número de documento.")
    return rows


def parse_general_credit_csv(content):
    try:
        decoded = content.decode("utf-8-sig")
    except UnicodeDecodeError as error:
        raise ValueError("El CSV de detalle de créditos no está codificado en UTF-8.") from error
    for delimiter in (",", ";", "\t"):
        source = enumerate(csv.reader(StringIO(decoded, newline=""), delimiter=delimiter), 1)
        for number, row in source:
            mapped = {COLUMNS[key]: index for index, cell in enumerate(row)
                      if (key := label(cell)) in COLUMNS}
            if REQUIRED <= mapped.keys():
                width = len(row)
                return extract_rows(((index, cells + [""] * max(0, width - len(cells)))
                                     for index, cells in source), mapped, normalize_numbers=True, max_rows=300_000)
            if number >= 30:
                break
    raise ValueError("El CSV de detalle de créditos no contiene los encabezados de detalle requeridos.")
