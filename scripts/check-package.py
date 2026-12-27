import gettext
import io
import json
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from xml.etree import ElementTree
from zipfile import ZipFile

schema_id = 'org.gnome.shell.extensions.gnome-provider-limits'
schema_path = f'schemas/{schema_id}.gschema.xml'


def check_mobile_schema(bundle):
    schema_xml = bundle.read(schema_path)
    root = ElementTree.fromstring(schema_xml)
    schemas = {schema.attrib['id']: schema for schema in root.findall('schema')}
    expected_defaults = {
        schema_id: {
            'mobile-server-enabled': 'false',
            'mobile-bind': "'loopback'",
            'mobile-port': '47821',
            'mobile-server-status': "'stopped'",
            'mobile-server-id': "''",
            'mobile-pairing-code': "''",
            'mobile-pairing-expires-at': '0',
            'mobile-pairing-address': "''",
            'mobile-device-order': '[]',
        },
        f'{schema_id}.monitor': {'mobile-visible': 'true'},
        f'{schema_id}.mobile-device': {
            'name': "''",
            'platform': "''",
            'app-version': "''",
            'token-hash': "''",
            'created-at': '0',
            'last-seen-at': '0',
        },
    }
    for current_schema_id, defaults in expected_defaults.items():
        for key, expected in defaults.items():
            actual = schemas[current_schema_id].findtext(f"key[@name='{key}']/default")
            assert actual == expected, f'{current_schema_id}:{key} default {actual!r}, expected {expected!r}'

    with TemporaryDirectory() as directory:
        (Path(directory) / Path(schema_path).name).write_bytes(schema_xml)
        subprocess.run(['glib-compile-schemas', '--strict', directory], check=True)
        assert (Path(directory) / 'gschemas.compiled').is_file()


path = Path('dist/gnome-provider-limits@franciscoknebel.com.shell-extension.zip')
with ZipFile(path) as bundle:
    entries = set(bundle.namelist())
    assert bundle.read('provider-telemetry.py') == Path('src/provider-telemetry.py').read_bytes()
    assert bundle.read('provider-usage.py') == Path('src/provider-usage.py').read_bytes()
    assert 'helpers/keyring.js' not in entries and 'readers/claudeProbe.js' not in entries
    for entry in entries:
        if entry == 'provider-telemetry.py' or (entry.endswith('.js') and entry.startswith(('readers/', 'helpers/'))):
            source = bundle.read(entry)
            for retired in (b'/backend-api/wham/', b'/api/oauth/usage', b'/zen/go/',
                            b'cli-chat-proxy.grok.com', b'api2.cursor.sh', b'secret-tool',
                            b'auth.json', b'.credentials.json', b'FROM credential'):
                assert retired not in source, f'Retired Provider access in {entry}: {retired!r}'
    description = json.loads(bundle.read('metadata.json'))['description']
    for disclosure in ('off by default', 'IPv4 loopback', 'unencrypted HTTP', 'token digest'):
        assert disclosure in description, f'Missing Mobile disclosure: {disclosure}'
    assert 'schemas/gschemas.compiled' not in entries
    assert 'ui/displayStatus.js' not in entries
    assert 'ui/gaugeTypes.js' not in entries
    for source_dir in ('src/server', 'src/qr'):
        for source in Path(source_dir).rglob('*.ts'):
            if not source.name.endswith('.d.ts'):
                module = source.relative_to('src').with_suffix('.js').as_posix()
                assert module in entries, f'Missing Mobile runtime module: {module}'
    assert 'ui/prefs/mobile-page.js' in entries
    check_mobile_schema(bundle)

    languages = json.loads(bundle.read('locale/languages.json'))
    mobile_label = 'Enable Mobile server'
    assert {'en', 'pt_BR'} <= {language['code'] for language in languages}
    for language in languages:
        catalog_path = f"locale/{language['code']}/LC_MESSAGES/gnome-provider-limits.mo"
        catalog = gettext.GNUTranslations(io.BytesIO(bundle.read(catalog_path)))
        assert catalog.gettext('LANGUAGE_NAME') == language['name'], catalog_path
        assert mobile_label in catalog._catalog, catalog_path
        if language['code'] == 'pt_BR':
            assert catalog.gettext('Settings') == 'Configurações', catalog_path
            assert catalog.gettext(mobile_label) == 'Ativar servidor Mobile', catalog_path
print(f'Validated packaged Mobile modules, schemas and {len(languages)} translation catalogs')
