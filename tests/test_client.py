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
        self.assertIn("Ledger full",err)


    def test_acceptance_before_and_after_shared_transport(self):
        probe = "12345678-1234-4234-8234-123456789abc"
        seen = set()
        calls = []
        def respond(req, timeout):
            if req.data is None:
                calls.append("status")
                return Response({"ok": True, "result": {"bridge": {"state":"ready","extensionVersion":"0.1.4"},
                    "pendingCommands":0,"ledger":{"state":"available","used":len(seen),"capacity":100}}})
            body = json.loads(req.data)
            self.assertEqual(body["cmd"], "containers.list")
            self.assertEqual(set(body), {"cmd", "id"})
            calls.append(body["id"])
            if body["id"] in seen:
                reply = {"ok":False,"id":body["id"],"error":{"code":"DUPLICATE_ID"}}
                raise urllib.error.HTTPError(req.full_url,409,"duplicate",{},io.BytesIO(json.dumps(reply).encode()))
            seen.add(body["id"])
            return Response({"ok":True,"id":body["id"],"result":[{"name":"private-fixture"}]})
        for phase, used in (("before",0),("after",1)):
            with patch.object(client.argparse.ArgumentParser, "parse_args",
                              return_value=client.argparse.Namespace(operation="acceptance-"+phase,
                              probe_id=probe,expected_version="0.1.4",expected_used=used)):
                code,out,err,n = self.invoke(None,respond)
            self.assertEqual(code,0)
            self.assertEqual(n,3 if phase=="before" else 5)
            self.assertEqual(json.loads(out)["used"],used+1)
            self.assertNotIn("private-fixture",out+err)
        self.assertEqual(calls[:6],["status",probe,"status","status",probe,"status"])
        self.assertEqual(len(seen),2)

    def test_acceptance_refuses_bad_baselines_without_dispatch(self):
        probe = "12345678-1234-4234-8234-123456789abc"
        for bridge, pending, ledger in (
            ("disconnected",0,{"state":"available","used":0,"capacity":100}),
            ("ready",1,{"state":"available","used":0,"capacity":100}),
            ("ready",0,{"state":"unavailable","used":None,"capacity":100}),
            ("ready",0,{"state":"available","used":True,"capacity":100}),
            ("ready",0,{"state":"available","used":1,"capacity":100}),
        ):
            def request(operation, body=None):
                self.assertEqual(operation,"status")
                return 200,{"ok":True,"result":{"bridge":{"state":bridge,"extensionVersion":"0.1.4"},
                    "pendingCommands":pending,"ledger":ledger}}
            with self.assertRaises(ValueError):
                client.acceptance_probe(request,"before",probe,"0.1.4",0)

    def test_acceptance_stops_on_wrong_duplicate_or_counter(self):
        probe = "12345678-1234-4234-8234-123456789abc"
        ready = {"ok":True,"result":{"bridge":{"state":"ready","extensionVersion":"0.1.4"},
            "pendingCommands":0,"ledger":{"state":"available","used":1,"capacity":100}}}
        for reply in ((200,{"ok":True,"id":probe,"result":[]}),
                      (409,{"ok":False,"id":"other","error":{"code":"DUPLICATE_ID"}}),
                      (409,{"ok":False,"id":probe,"error":{"code":"OTHER"}})):
            request = unittest.mock.Mock(side_effect=[(200,ready),reply])
            with self.assertRaises(ValueError):
                client.acceptance_probe(request,"after",probe,"0.1.4",1)
            self.assertEqual(request.call_count,2)
        changed = json.loads(json.dumps(ready))
        changed["result"]["ledger"]["used"] = 2
        request = unittest.mock.Mock(side_effect=[(200,ready),
            (409,{"ok":False,"id":probe,"error":{"code":"DUPLICATE_ID"}}),(200,changed)])
        with self.assertRaises(ValueError):
            client.acceptance_probe(request,"after",probe,"0.1.4",1)
        self.assertEqual(request.call_count,3)

    def test_supplied_id_logged_before_dispatch_and_escaped(self):
        identifier = "known-id\\nforged-line"
        def respond(req, timeout):
            self.assertIn(json.dumps(identifier), client.sys.stderr.getvalue())
            self.assertEqual(json.loads(req.data)["id"], identifier)
            raise urllib.error.URLError("synthetic transport failure")
        code, out, err, calls = self.invoke({"cmd":"containers.list","id":identifier},respond)
        self.assertEqual((code,calls),(1,1))
        self.assertIn("outcome may be unknown",err)

    def test_unexpected_error_codes_never_imply_safe_retry(self):
        for status in (400,401,403,404,429,499,500,502,504):
            reply = {"ok":False,"id":"known-id","error":{"code":"UNKNOWN"}}
            code,out,err,calls = self.invoke({"cmd":"containers.list","id":"known-id"},
                lambda *a, **kw: Response(reply,status))
            self.assertEqual((code,calls),(1,1))
            self.assertEqual(json.loads(out),reply)
            self.assertIn("do not retry under a new ID",err)

    def test_error_with_success_http_status_fails_closed(self):
        reply = {"ok":False,"id":"known-id","error":{"code":"UNKNOWN"}}
        code,out,err,calls = self.invoke({"cmd":"containers.list","id":"known-id"},
            lambda *a, **kw: Response(reply,200))
        self.assertEqual((code,calls),(1,1))
        self.assertEqual(out,"")
        self.assertIn("outcome may be unknown",err)

    def test_unavailable_or_missing_ledger_diagnostics_warn(self):
        for result, warning in (
            ({"ledger":{"state":"unavailable","used":None,"capacity":2}},"Ledger unavailable"),
            ({},"Ledger diagnostics missing"),
        ):
            reply = {"ok":True,"result":result}
            code,out,err,calls = self.invoke(None,lambda *a, **kw: Response(reply),operation="status")
            self.assertEqual((code,calls),(0,1))
            self.assertEqual(json.loads(out),reply)
            self.assertIn(warning,err)

    def test_acceptance_preserves_headroom_and_refuses_unknown_phase(self):
        probe = "12345678-1234-4234-8234-123456789abc"
        for phase, used, capacity, expected_calls in (
            ("before",98,100,1), ("after",99,100,1), ("typo",1,100,0)):
            ready = {"ok":True,"result":{"bridge":{"state":"ready","extensionVersion":"0.1.4"},
                "pendingCommands":0,"ledger":{"state":"available","used":used,"capacity":capacity}}}
            request = unittest.mock.Mock(return_value=(200,ready))
            with self.assertRaises(client.ProbeFailure):
                client.acceptance_probe(request,phase,probe,"0.1.4",used)
            self.assertEqual(request.call_count,expected_calls)
            if expected_calls:
                request.assert_called_once_with("status")

    def test_acceptance_reports_safe_specific_reason_but_not_raw_error(self):
        probe = "12345678-1234-4234-8234-123456789abc"
        args = client.argparse.Namespace(operation="acceptance-before",probe_id=probe,
            expected_version="0.1.4",expected_used=0)
        reply = {"ok":True,"result":{"bridge":{"state":"disconnected","extensionVersion":"private-value"},
            "pendingCommands":0,"ledger":{"state":"available","used":0,"capacity":100}}}
        with patch.object(client.argparse.ArgumentParser,"parse_args",return_value=args):
            code,out,err,calls = self.invoke(None,lambda *a, **kw: Response(reply))
        self.assertEqual((code,calls),(1,1))
        self.assertIn("Bridge not ready or version differs",err)
        self.assertNotIn("private-value",out+err)
        def fail(req, timeout):
            raise ValueError("private-value")
        with patch.object(client.argparse.ArgumentParser,"parse_args",return_value=args):
            code,out,err,calls = self.invoke(None,fail)
        self.assertEqual((code,calls),(1,1))
        self.assertNotIn("private-value",out+err)

    def test_inconsistent_ledger_status_warns_without_changing_query_semantics(self):
        for ledger in (
            {}, {"state":"unknown","used":0,"capacity":100},
            {"state":"available","used":100,"capacity":100},
            {"state":"available","used":True,"capacity":100},
            {"state":"available","used":0,"capacity":False},
            {"state":"full","used":99,"capacity":100},
            {"state":"unavailable","used":0,"capacity":100},
            {"state":"unavailable","capacity":100},
            {"state":"available","used":-1,"capacity":100},
        ):
            with self.subTest(ledger=ledger):
                reply = {"ok":True,"result":{"ledger":ledger}}
                code,out,err,calls = self.invoke(None,lambda *a, **kw: Response(reply),operation="status")
                self.assertEqual((code,calls),(0,1))
                self.assertEqual(json.loads(out),reply)
                self.assertIn("Ledger diagnostics invalid",err)

    def test_valid_ledger_status_preserves_capacity_semantics(self):
        for ledger, warning in (
            ({"state":"available","used":0,"capacity":100},""),
            ({"state":"full","used":100,"capacity":100},"Ledger full"),
            ({"state":"full","used":101,"capacity":100},"Ledger full"),
            ({"state":"unavailable","used":None,"capacity":100},"Ledger unavailable"),
        ):
            with self.subTest(ledger=ledger):
                reply = {"ok":True,"result":{"ledger":ledger}}
                code,out,err,calls = self.invoke(None,lambda *a, **kw: Response(reply),operation="status")
                self.assertEqual((code,calls),(0,1))
                self.assertEqual(json.loads(out),reply)
                if warning:
                    self.assertIn(warning,err)
                else:
                    self.assertEqual(err,"")

    def test_readiness_gate_is_non_consuming_and_fails_closed(self):
        for bridge, pending, ledger, minimum, expected in (
            ("ready",0,{"state":"available","used":90,"capacity":100},10,0),
            ("ready",0,{"state":"available","used":90,"capacity":100},11,1),
            ("ready",0,{"state":"full","used":100,"capacity":100},1,1),
            ("ready",0,{"state":"unavailable","used":None,"capacity":100},1,1),
            ("ready",0,{"state":"available","used":True,"capacity":100},1,1),
            ("ready",1,{"state":"available","used":0,"capacity":100},1,1),
            ("disconnected",0,{"state":"available","used":0,"capacity":100},1,1),
        ):
            with self.subTest(bridge=bridge,pending=pending,ledger=ledger,minimum=minimum):
                reply = {"ok":True,"result":{"bridge":{"state":bridge},
                    "pendingCommands":pending,"ledger":ledger}}
                def respond(req, timeout):
                    self.assertIsNone(req.data)
                    self.assertTrue(req.full_url.endswith("/status"))
                    return Response(reply)
                args = client.argparse.Namespace(operation="readiness",probe_id=None,
                    expected_version=None,expected_used=None,minimum_remaining=minimum)
                with patch.object(client.argparse.ArgumentParser,"parse_args",return_value=args):
                    code,out,err,calls = self.invoke(None,respond,operation="readiness")
                self.assertEqual((code,calls),(expected,1))
                self.assertEqual(json.loads(out),reply)
                if expected:
                    self.assertIn("reconcile uncertain outcomes",err)
                else:
                    self.assertEqual(err,"")

if __name__ == "__main__":
    unittest.main()
