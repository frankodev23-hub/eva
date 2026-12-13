import os
import unittest
from unittest.mock import patch

import httpx

from backend import main


class EmployeeInvitationTest(unittest.IsolatedAsyncioTestCase):
    async def test_new_and_existing_accounts_receive_setup_redirect(self):
        existing = False
        sent = []

        def transport(request):
            sent.append((request.url.path, request.url.params.get("redirect_to"), request.read()))
            if existing and request.url.path.endswith("/invite"):
                return httpx.Response(422, json={"error_code": "email_exists"})
            return httpx.Response(200, json={})

        real_client = httpx.AsyncClient
        configuration = {
            "SUPABASE_URL": "https://auth.example.test",
            "SUPABASE_SECRET_KEY": "sb_secret_synthetic",
            "SUPABASE_PUBLISHABLE_KEY": "synthetic",
            "EVA_WEB_ORIGIN": "https://eva.example.test",
        }
        with patch.dict(os.environ, configuration), patch.object(main.httpx, "AsyncClient",
            side_effect=lambda **kwargs: real_client(transport=httpx.MockTransport(transport), **kwargs)):
            self.assertTrue(await main.send_employee_invitation(" Employee@Example.Test "))
            self.assertEqual(len(sent), 1)
            existing = True
            self.assertTrue(await main.send_employee_invitation("employee@example.test"))

        self.assertEqual([item[0] for item in sent], ["/auth/v1/invite", "/auth/v1/invite", "/auth/v1/otp"])
        self.assertTrue(all(item[1] == "https://eva.example.test/employee/setup" for item in sent))
        self.assertIn(b'"create_user":false', sent[-1][2].replace(b" ", b""))
