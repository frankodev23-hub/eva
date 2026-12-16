import unittest
from io import BytesIO

from openpyxl import load_workbook

from backend.credit_reports import build_credit_workbook


class DecemberCreditExportTest(unittest.TestCase):
    def test_distinct_movements_and_unknown_expiry_survive_filtered_export(self):
        rows = [
            {"key": "m1", "category": "Mix", "cells": [
                "000123", "Producto", 2, "PIEZAS", "A", "2026-12-22", 5, 10
            ], "netsuite": {"location": "009-NJ", "document_number": "CM1"}},
            {"key": "m2", "category": "Mix", "cells": [
                "000123", "Producto", 3, "PIEZAS", "B", None, 5, "009-NJ", 15
            ], "netsuite": {"location": "009-NJ", "document_number": "CM1"}},
            {"key": "g1", "category": "GNA", "cells": [
                "000999", "Otro", 1, "CAJA", None, None, 7, "009-NJ", 7
            ]},
            {"key": "p1", "category": "PH", "cells": [
                "Vendedor", "2026-12-15", "CM1", "Cliente", "009-NJ",
                "Inventory Damage", 1, "Producto", None, 4, 4
            ]},
            {"key": "p2", "category": "PH", "cells": [
                "Vendedor", "2026-12-15", "CM2", "Cliente", "009-NJ",
                "Producto devuelto", 3, "Producto", None, 4, 12
            ]},
        ]
        def export(report, movement="all", category=None):
            return load_workbook(BytesIO(build_credit_workbook(rows, report, movement, category)))
        mix = export("midway", category="Mix")["Mix"]
        self.assertEqual([mix["C2"].value, mix["C3"].value], [2, 3])
        self.assertEqual([mix["E2"].value, mix["E3"].value], ["A", "B"])
        self.assertEqual([mix["H2"].value, mix["H3"].value], ["009-NJ", "009-NJ"])
        self.assertEqual([mix["I2"].value, mix["I3"].value], [10, 15])
        self.assertEqual(mix["I4"].value, "=SUM(I2:I3)")
        self.assertIsNone(mix["F3"].value)
        self.assertEqual(export("midway").sheetnames[:2], ["Mix", "GNA"])
        gna = export("midway", category="GNA")["GNA"]
        self.assertIsNone(gna["E2"].value)
        self.assertEqual(gna["I2"].value, 7)
        self.assertEqual(export("ph", "credit")["General"]["K2"].value, 4)
        self.assertEqual(export("ph", "return")["General"]["K2"].value, 12)


if __name__ == "__main__":
    unittest.main()
