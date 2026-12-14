"""CLI transport tests use synthetic credentials and never reach a real host."""
import contextlib
import importlib.util
import io
import http.client
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import urllib.error
import uuid

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("client", ROOT / "scripts/client.py")
client = importlib.util.module_from_spec(spec)
spec.loader.exec_module(client)


class Response(io.BytesIO):
    def __init__(self, value, status=200):
        super().__init__(json.dumps(value).encode())
        self.status = status


class ClientTests(unittest.TestCase):
    def invoke(self, command, responder, operation="command"):
        stdout, stderr = io.StringIO(), io.StringIO()
        with tempfile.TemporaryDirectory() as directory:
            key = Path(directory) / "key"
            key.write_text("synthetic-key-not-for-logging")
            with patch.dict(client.os.environ, {
                "DRIVER_API_URL": "https://fixture.invalid/agent-driver/v1",
                "DRIVER_API_KEY_FILE": str(key),
            }, clear=True), patch.object(client.sys, "argv", ["client", operation]), \
                 patch.object(client.sys, "stdin", io.StringIO(json.dumps(command))), \
                 patch.object(client.urllib.request, "build_opener") as build, \
                 contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
                call = build.return_value.open
                call.side_effect = responder
                code = client.main()
                self.assertNotIn("synthetic-key-not-for-logging", stderr.getvalue())
                return code, stdout.getvalue(), stderr.getvalue(), call.call_count

    def test_generated_id_is_visible_before_transport_and_correlated(self):
        def respond(req, timeout):
            request = json.loads(req.data)
            self.assertEqual(str(uuid.UUID(request["id"])), request["id"])
            self.assertEqual(timeout, 70)
            self.assertIn(request["id"], client.sys.stderr.getvalue())
            return Response({"id":request["id"],"ok":True,"result":[]})
        code, out, err, calls = self.invoke({"cmd":"containers.list"}, respond)
        self.assertEqual((code,calls),(0,1))
        self.assertIn(json.loads(out)["id"],err)

    def test_connection_loss_is_unknown_and_never_retried(self):
        def respond(req, timeout):
            raise urllib.error.URLError("synthetic-key-not-for-logging")
        code, out, err, calls = self.invoke({"cmd":"containers.list","id":"known-id"}, respond)
        self.assertEqual((code,calls),(1,1))
        self.assertEqual(out,"")
        self.assertIn("outcome may be unknown",err)
        self.assertIn("do not retry under a new ID",err)

    def test_truncated_response_is_unknown(self):
        def respond(req, timeout):
            raise http.client.IncompleteRead(b"synthetic partial body")
        code, out, err, calls = self.invoke({"cmd":"containers.list","id":"known-id"}, respond)
        self.assertEqual((code,calls),(1,1))
        self.assertEqual(out,"")
        self.assertIn("outcome may be unknown",err)
        self.assertNotIn("synthetic partial body",err)

    def test_invalid_input_never_sent(self):
        for body in ([], {"cmd":"containers.list","id":123}):
            code, out, err, calls = self.invoke(body,lambda *a, **kwargs: self.fail("unexpected request"))
            self.assertEqual((code,calls),(1,0))
            self.assertNotIn("outcome may be unknown",err)

    def test_wrong_id_and_invalid_response_fail_closed(self):
        for response in ({"id":"other","ok":True,"result":[]}, [], {"ok":True}):
            code, out, err, calls = self.invoke({"cmd":"containers.list","id":"known-id"},lambda *a, **kwargs: Response(response))
            self.assertEqual((code,calls),(1,1))
            self.assertEqual(out,"")
            self.assertIn("outcome may be unknown",err)

    def test_duplicate_response_retains_structured_error(self):
        code, out, err, calls = self.invoke({"cmd":"containers.list","id":"known-id"},
            lambda *a, **kwargs: Response({"id":"known-id","ok":False,"error":{"code":"DUPLICATE_ID"}},409))
        self.assertEqual((code,calls),(1,1))
        self.assertEqual(json.loads(out)["error"]["code"],"DUPLICATE_ID")
        self.assertIn("do not retry under a new ID",err)

    def test_browser_failure_may_be_partial_and_never_retried(self):
        reply = {"id":"known-id","ok":False,"error":{"code":"BROWSER_ERROR","message":"Action failed after dispatch"}}
        def respond(req, timeout):
            self.assertEqual(json.loads(req.data)["id"], "known-id")
            raise urllib.error.HTTPError(req.full_url,422,"browser error",{},io.BytesIO(json.dumps(reply).encode()))
        code, out, err, calls = self.invoke({"cmd":"tabs.click","id":"known-id"}, respond)
        self.assertEqual((code,calls),(1,1))
        self.assertEqual(json.loads(out),reply)
        self.assertIn("outcome may be unknown",err)
        self.assertIn("do not retry under a new ID",err)

    def test_redirect_not_followed(self):
        def respond(req, timeout):
            raise urllib.error.HTTPError(req.full_url,302,"redirect",{},io.BytesIO(b""))
        code, out, err, calls = self.invoke({"cmd":"containers.list"},respond)
        self.assertEqual((code,calls),(1,1))
        self.assertIn("key was not forwarded",err)
        self.assertIn("outcome may be unknown",err)
        self.assertIsNone(client.NoRedirect().redirect_request(None,None,302,"",{},"https://other.invalid"))

    def test_status_is_diagnostics_not_command_acceptance(self):
        reply={"ok":True,"result":{"ledger":{"state":"full","used":2,"capacity":2}}}
        code, out, err, calls = self.invoke(None,lambda *a, **kwargs: Response(reply),operation="status")
        self.assertEqual((code,calls),(0,1))
        self.assertEqual(json.loads(out),reply)
        self.assertEqual(err,"")


if __name__ == "__main__":
    unittest.main()
