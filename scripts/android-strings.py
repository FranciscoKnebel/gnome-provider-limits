"""Read Android labels for comparison with the gettext catalogs."""

import json
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

RES = Path(__file__).resolve().parents[1] / "android/app/src/main/res"


def labels(locale):
    suffix = "" if locale == "en" else "-" + locale.replace("_", "-r")
    resource = RES / f"values{suffix}" / "strings.xml"
    return {
        item.attrib["name"]: "".join(item.itertext()).replace("\\'", "'").replace('\\"', '"')
        for item in ET.parse(resource).findall("string")
        if item.get("translatable") != "false"
    }


print(json.dumps({code: labels(code) for code in sys.argv[1:]}))
