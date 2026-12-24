import base64
import json
import re
import unittest
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import yaml
from jsonschema import Draft202012Validator
from openapi_spec_validator import OpenAPIV31SpecValidator

API_DIR = Path(__file__).resolve().parents[2] / "api"
EXAMPLES = API_DIR / "examples"


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def operation_media_types(spec):
    for path in spec["paths"].values():
        for operation in path.values():
            request = operation.get("requestBody")
            if request:
                yield request["content"]["application/json"]
            for response in operation["responses"].values():
                if "$ref" in response:
                    name = response["$ref"].rsplit("/", 1)[1]
                    response = spec["components"]["responses"][name]
                if "content" in response:
                    yield response["content"]["application/json"]


class ApiContractTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.spec = yaml.safe_load((API_DIR / "openapi.yaml").read_text(encoding="utf-8"))

    def test_openapi_document(self):
        OpenAPIV31SpecValidator(self.spec).validate()

    def test_examples_match_their_operation_schemas(self):
        checked = {"pair-uri.json"}
        for media in operation_media_types(self.spec):
            schema = {**media["schema"], "components": self.spec["components"]}
            validator = Draft202012Validator(schema)
            for example in media["examples"].values():
                path = API_DIR / example["externalValue"]
                with self.subTest(example=path.name):
                    errors = list(validator.iter_errors(read_json(path)))
                    self.assertEqual(
                        [(list(error.absolute_path), error.validator) for error in errors],
                        [],
                    )
                checked.add(path.name)
        self.assertEqual(checked, {path.name for path in EXAMPLES.glob("*.json")})

    def test_request_constraints_match_shared_examples(self):
        cases = read_json(API_DIR.parent / "tests/fixtures/server/request-constraints.json")
        schemas = self.spec["components"]["schemas"]
        pair = Draft202012Validator({**schemas["PairRequest"], "components": self.spec["components"]})
        route = self.spec["paths"]["/api/v1/monitors/{id}"]["get"]
        path_schema = route["parameters"][0]["schema"]
        self.assertEqual(path_schema, schemas["MonitorBase"]["properties"]["id"])
        identifier = Draft202012Validator({**path_schema, "components": self.spec["components"]})
        for case in cases["metadata"]:
            request = read_json(EXAMPLES / "pair-request.json")
            request[case["field"]] = case["value"] * case.get("repeat", 1)
            self.assertEqual(pair.is_valid(request), "normalized" in case, case)
        for case in cases["ids"]:
            self.assertEqual(identifier.is_valid(case["value"] * case.get("repeat", 1)), case["valid"], case)

    def test_pairing_credentials_require_exact_unpadded_encoding(self):
        schemas = self.spec["components"]["schemas"]
        for kind, field in (("Request", "code"), ("Response", "deviceToken")):
            body = read_json(EXAMPLES / f"pair-{kind.lower()}.json")
            schema = {**schemas["Pair" + kind], "components": self.spec["components"]}
            validate = Draft202012Validator(schema)
            original = body[field]
            for value in (original + "\n", original + "=", original[:-1], original[:-1] + "B"):
                with self.subTest(field=field, length=len(value)):
                    self.assertFalse(validate.is_valid({**body, field: value}))

    def test_primary_percentages_are_bounded(self):
        primary = read_json(EXAMPLES / "monitor.json")["monitor"]["primary"]
        validate = Draft202012Validator(self.spec["components"]["schemas"]["PrimaryField"])
        for field in ("usedPercent", "remainingPercent"):
            for value in (-0.1, 0, 42.5, 100, 100.1):
                with self.subTest(field=field, value=value):
                    self.assertEqual(validate.is_valid({**primary, field: value}), 0 <= value <= 100)

    def test_pairing_fixtures_describe_the_same_exchange(self):
        qr = urlsplit(read_json(EXAMPLES / "pair-uri.json")["uri"])
        query = parse_qs(qr.query, strict_parsing=True)
        request = read_json(EXAMPLES / "pair-request.json")
        response = read_json(EXAMPLES / "pair-response.json")
        self.assertEqual((qr.scheme, qr.netloc, qr.path, qr.fragment), ("providerlimits", "pair", "", ""))
        self.assertEqual(set(query), {"v", "url", "code", "server", "name"})
        self.assertEqual(query["v"], ["1"])
        self.assertEqual(query["server"], [response["serverId"]])
        self.assertEqual(query["name"], [response["serverName"]])
        self.assertTrue(query["code"] == [request["code"]], "QR and request codes must match")
        self.assertTrue(request["code"] != response["deviceToken"], "Token must differ from the code")
        url = urlsplit(query["url"][0])
        self.assertEqual((url.scheme, url.hostname, url.port), ("http", "192.0.2.10", 47821))
        self.assertEqual((url.path, url.query, url.fragment), ("", "", ""))
        self.assertIsNone(url.username)
        self.assertIsNone(url.password)
        for credential in (request["code"], response["deviceToken"]):
            self.assertTrue(re.fullmatch(r"[A-Za-z0-9_-]{43}", credential))
            self.assertEqual(len(base64.urlsafe_b64decode(credential + "=")), 32)

    def test_list_detail_and_usage_examples_agree(self):
        monitors = read_json(EXAMPLES / "monitors.json")["monitors"]
        usage = read_json(EXAMPLES / "usage.json")["monitors"]
        detail = read_json(EXAMPLES / "monitor.json")["monitor"]
        self.assertEqual(monitors, usage)
        self.assertEqual({key: detail[key] for key in monitors[0]}, monitors[0])
        self.assertTrue({"ok", "pending", "partial", "error", "disabled"} <= {
            monitor["status"] for monitor in monitors
        })
        self.assertTrue(any(monitor["fromCache"] for monitor in monitors))
        self.assertTrue(any(monitor["primary"] is None for monitor in monitors))
        self.assertTrue(all(monitor["id"] != "hidden-monitor" for monitor in monitors))


if __name__ == "__main__":
    unittest.main()
