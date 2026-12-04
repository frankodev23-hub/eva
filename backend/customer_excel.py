import math
import re
from datetime import date, datetime, time
from io import BytesIO
from zipfile import BadZipFile, ZipFile

from openpyxl import load_workbook


MAX_UPLOAD = 10 * 1024 * 1024
MAX_ROWS = 10000
MAX_COLUMNS = 100


def open_customer_workbook(content: bytes):
    try:
        with ZipFile(BytesIO(content)) as archive:
            if sum(entry.file_size for entry in archive.infolist()) > 80 * 1024 * 1024:
                raise ValueError("El Excel supera el tamaño permitido al descomprimirse.")
    except BadZipFile as error:
        raise ValueError("El archivo debe ser un Excel .xlsx válido.") from error

    try:
        return load_workbook(BytesIO(content), read_only=True, data_only=True, keep_links=False)
    except Exception as error:
        raise ValueError("No se pudo abrir el Excel.") from error

def parse_customers(content: bytes):
    workbook = open_customer_workbook(content)
    try:
        sheet = workbook["Customers"] if "Customers" in workbook.sheetnames else workbook.worksheets[0]
        if (sheet.max_column or 0) > MAX_COLUMNS:
            raise ValueError("El Excel supera las 100 columnas permitidas.")
        source = sheet.iter_rows(max_col=MAX_COLUMNS, values_only=True)
        header_row = next(source, ())
        headers = [str(value).strip() if value is not None else "" for value in header_row]
        while headers and not headers[-1]:
            headers.pop()
        normalized = [header.casefold() for header in headers]
        if "internal id" not in normalized:
            raise ValueError("El Excel debe incluir la columna INTERNAL ID en la primera fila.")
        if any(not header for header in headers) or len(set(normalized)) != len(normalized):
            raise ValueError("Los encabezados deben tener nombres únicos y sin columnas intermedias vacías.")
        canonical = {"name": "Name", "company name": "Company Name", "billing city": "Billing City",
                     "customer location": "Customer Location", "cat territory": "CAD Territory",
                     "cad territory": "CAD Territory", "sales rep": "Sales Rep",
                     "phone": "Phone", "terms": "Terms", "internal id": "Internal ID"}
        headers = [canonical.get(header.casefold(), header) for header in headers]
        if len(set(headers)) != len(headers):
            raise ValueError("El Excel incluye más de una columna para el mismo campo.")
        id_column = normalized.index("internal id")
        customers = []
        seen = {}
        for row_number, row in enumerate(source, start=2):
            if row_number > MAX_ROWS + 1:
                raise ValueError("Cada archivo admite hasta 10,000 filas de clientes.")
            if not any(value is not None and value != "" for value in row):
                continue
            customer_id = internal_id(row[id_column], row_number)
            if customer_id in seen:
                raise ValueError(
                    f"Internal ID duplicado en las filas {seen[customer_id]} y {row_number}."
                )
            seen[customer_id] = row_number
            fields = {
                header: json_value(value)
                for index, (header, value) in enumerate(zip(headers, row))
                if index != id_column and value is not None
                and (not isinstance(value, str) or value.strip())
            }
            customers.append({"internal_id": customer_id, "fields": fields})
        if not customers:
            raise ValueError("El archivo no contiene clientes.")
        return sheet.title, headers, customers
    finally:
        workbook.close()


def internal_id(value, row_number):
    if type(value) is float and value.is_integer() and abs(value) < 10**15:
        value = int(value)
    if type(value) is int and not 0 < value < 10**15:
        value = None
    match = re.fullmatch(r"0*([1-9][0-9]{0,17})(?:\.0+)?", str(value).strip())
    if not match:
        raise ValueError(f"Fila {row_number}: INTERNAL ID debe ser un número entero positivo.")
    return match[1]


def json_value(value):
    if isinstance(value, (datetime, date, time)):
        return value.isoformat()
    if isinstance(value, float) and not math.isfinite(value):
        return str(value)
    return value

def customers_modified_between(columns, customers, first_day, last_day):
    heading = next((header for header in columns if " ".join(header.casefold().split()) in {
        "last modified", "date last modified", "last modified date", "fecha de última modificación",
    }), None)
    if heading is None:
        raise ValueError("El reporte 2865 debe incluir Last Modified para sincronizar clientes por período.")
    filtered = []
    for customer in customers:
        raw = str(customer["fields"].get(heading, "")).strip()
        try:
            modified = date.fromisoformat(raw[:10])
        except ValueError:
            match = re.fullmatch(r"(\d{1,2}/\d{1,2}/\d{4})(?:\s+.+)?", raw)
            if not match:
                raise ValueError("El reporte 2865 incluye un cliente sin Last Modified verificable.") from None
            try:
                modified = datetime.strptime(match[1], "%m/%d/%Y").date()
            except ValueError:
                raise ValueError("El reporte 2865 incluye una fecha de modificación inválida.") from None
        if first_day <= modified <= last_day:
            filtered.append(customer)
    return filtered
