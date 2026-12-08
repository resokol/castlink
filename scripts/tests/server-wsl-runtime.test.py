import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import shutil
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('runtime', ROOT / 'scripts/server-wsl-runtime.py')
runtime = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runtime)
RELEASE = {'schemaVersion': 1, 'version': '1.2.3', 'commit': 'a' * 40, 'buildId': '1.2.3-' + 'a' * 12}
HASH = hashlib.sha256(b'creation-password').hexdigest()

class RuntimeTest(unittest.TestCase):
    def fresh(self, folder, address='192.168.1.23', media='192.168.1.23', **kw):
        return runtime.init_state(folder, address, media, RELEASE, HASH, **kw)

    def test_stopped_livekit_failed_unit_requires_no_processes(self):
        from unittest.mock import patch
        from types import SimpleNamespace
        active={name:'inactive' for name in runtime.SERVICES}
        active['castlink-livekit']='failed'
        with patch.object(runtime.subprocess,'run',return_value=SimpleNamespace(stdout='MainPID=0\nControlPID=0\n',returncode=0)):
            self.assertTrue(runtime.owned_services_stopped(active,'disabled'))
            self.assertFalse(runtime.owned_services_stopped(active,'enabled'))
        with patch.object(runtime.subprocess,'run',return_value=SimpleNamespace(stdout='MainPID=123\nControlPID=0\n',returncode=0)):
            self.assertFalse(runtime.owned_services_stopped(active,'disabled'))
        service=(ROOT/'infrastructure/server-wsl/castlink-livekit.service').read_text()
        self.assertIn('ExecStop=-/bin/kill -s TERM $MAINPID',service)
        self.assertIn('TimeoutStopSec=20',service)

    def test_flexfec_offline_toggle_preserves_other_configuration(self):
        from unittest.mock import patch
        from types import SimpleNamespace
        with tempfile.TemporaryDirectory() as temp:
            folder=Path(temp)/'state';conf=Path(temp)/'config';conf.mkdir()
            state=self.fresh(folder,'studio.example.org','203.0.113.2')
            creds=json.loads((folder/'secrets.json').read_text())
            old=runtime.configs(state,creds,set())['livekit.json'];path=conf/'livekit.json';path.write_text(old)
            def systemctl(command,**kwargs):
                return SimpleNamespace(stdout='disabled' if command[1]=='is-enabled' else 'inactive',returncode=1)
            with patch.object(runtime,'STATE',folder),patch.object(runtime,'CONFIG',conf),patch.object(runtime,'maintenance_gate',return_value=None),patch.object(runtime.subprocess,'run',side_effect=systemctl),patch.object(runtime.pwd,'getpwnam',return_value=SimpleNamespace(pw_uid=0,pw_gid=0)),patch.object(runtime.os,'chown'):
                self.assertEqual(runtime.flexfec_settings(state),{'enabled':False,'canChange':True})
                self.assertEqual(runtime.flexfec_settings(state,True),{'enabled':True,'canChange':True})
                enabled=runtime.load_state(folder);self.assertTrue(enabled['flexfecUpstreamEnabled'])
                cfg=json.loads(path.read_text());self.assertTrue(cfg['rtc'].pop('flexfec')['upstream_enabled']);self.assertEqual(cfg,json.loads(old))
                with patch.object(runtime.subprocess,'run',return_value=SimpleNamespace(stdout='active',returncode=0)):
                    with self.assertRaises(ValueError):runtime.flexfec_settings(enabled,False)
                self.assertTrue(runtime.load_state(folder)['flexfecUpstreamEnabled'])
                runtime.flexfec_settings(enabled,False)
                self.assertEqual(path.read_text(),old)
                self.assertFalse(runtime.load_state(folder)['flexfecUpstreamEnabled'])

    def test_state_rerun_preserves_every_byte_and_identity(self):
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp) / 'state'
            state = self.fresh(folder)
            before = {f.name: f.read_bytes() for f in folder.iterdir() if f.is_file()}
            again = runtime.init_state(folder, None, None, RELEASE, None)
            self.assertEqual(state, again)
            self.assertEqual(before, {f.name: f.read_bytes() for f in folder.iterdir() if f.is_file()})
            self.assertEqual((folder / 'secrets.json').stat().st_mode & 0o777, 0o600)
            self.assertNotIn(b'creation-password', (folder / 'state.json').read_bytes())

    def test_foreign_or_partial_directory_never_adopted(self):
        for name, value in [('other', 'operator data'), ('secrets.json', '{}'), ('state.json', '{}')]:
            with tempfile.TemporaryDirectory() as temp:
                folder = Path(temp)
                (folder / name).write_text(value)
                with self.assertRaises(ValueError): self.fresh(folder)
                self.assertEqual((folder / name).read_text(), value)

    def test_network_and_admission_are_not_weakened(self):
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp) / 'state'
            state = self.fresh(folder, 'studio.example.org', '203.0.113.2', turn_host='relay.example.org')
            config = runtime.configs(state, json.loads((folder / 'secrets.json').read_text()), {'127.0.0.1', '192.168.1.23'})
            env, livekit, caddy = config['web.env'], json.loads(config['livekit.json']), config['Caddyfile']
            self.assertIn('HOSTNAME=127.0.0.1', env)
            self.assertIn('@127.0.0.1:5432/castlink', env)
            self.assertIn('CASTLINK_ENFORCE_NODE_ADMISSION=1', env)
            self.assertIn('ROOM_CREATION_PASSWORD_SHA256=' + HASH, env)
            self.assertIn('forward_auth 127.0.0.1:3000', caddy)
            self.assertIn('uri /api/media-admission', caddy)
            self.assertIn('header_up -Upgrade', caddy)
            self.assertIn('allow 127.0.0.1/32', caddy)
            self.assertEqual(livekit['turn']['allow_restricted_peer_cidrs'], ['203.0.113.2/32'])
            self.assertEqual(livekit['turn']['proxy_protocol_trusted_cidrs'], ['127.0.0.1/32'])
            self.assertTrue(livekit['turn']['external_tls'])
            self.assertEqual(livekit['rtc']['node_ip'], '203.0.113.2')
            self.assertEqual(livekit['turn']['domain'], 'relay.example.org')
            self.assertIn('disable_http_challenge', caddy)

    def test_assigned_media_ip_filters_udp_mux_without_broadening_turn(self):
        for media in ['192.168.1.23', '127.0.0.1']:
            with self.subTest(media=media), tempfile.TemporaryDirectory() as temp:
                folder = Path(temp) / 'state'; state = self.fresh(folder, media, media)
                before = {f.name: f.read_bytes() for f in folder.iterdir()}
                config = runtime.configs(state, json.loads((folder / 'secrets.json').read_text()), {media, '10.8.0.2'})
                livekit = json.loads(config['livekit.json'])
                self.assertEqual(livekit['rtc'].get('ips'), {'includes': [media + '/32']})
                self.assertEqual(livekit['rtc']['node_ip'], media)
                self.assertEqual(livekit['rtc']['udp_port'], 7882)
                self.assertEqual(livekit['rtc']['enable_loopback_candidate'], media == '127.0.0.1')
                self.assertEqual(livekit['turn']['allow_restricted_peer_cidrs'], [media + '/32'])
                self.assertEqual(before, {f.name: f.read_bytes() for f in folder.iterdir()})

    def test_nonlocal_public_nat_address_does_not_filter_out_local_sockets(self):
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp) / 'state'
            state = self.fresh(folder, 'meet.example.org', '203.0.113.2', turn_host='turn.example.org')
            config = runtime.configs(state, json.loads((folder / 'secrets.json').read_text()), {'127.0.0.1', '192.168.1.23'})
            livekit = json.loads(config['livekit.json'])
            self.assertEqual(livekit['rtc'], {'tcp_port': 7881, 'udp_port': 7882, 'use_external_ip': False,
                'node_ip': '203.0.113.2', 'enable_loopback_candidate': False})
            self.assertEqual(livekit['turn']['allow_restricted_peer_cidrs'], ['203.0.113.2/32'])

    def test_local_ipv4_inventory_parses_interfaces_and_deduplicates(self):
        from unittest.mock import patch
        inventory = [{'addr_info': [{'family': 'inet', 'local': '127.0.0.1'}]},
                     {'addr_info': [{'family': 'inet', 'local': '192.168.1.23'}, {'family': 'inet', 'local': '192.168.1.23'}]},
                     {'addr_info': [{'family': 'inet', 'local': '10.8.0.2'}]}]
        with patch.object(runtime, 'run', return_value=json.dumps(inventory)) as invoke:
            self.assertEqual(runtime.local_ipv4_addresses(), {'127.0.0.1', '192.168.1.23', '10.8.0.2'})
        invoke.assert_called_once_with(['/usr/sbin/ip', '-j', '-4', 'address', 'show'], timeout=5)

    def test_unavailable_or_malformed_interface_inventory_prevents_all_config_writes(self):
        from unittest.mock import patch
        bad = ['not-json', '{}', '[]', '[{}]', '[{"addr_info":"wrong"}]',
               '[{"addr_info":[{"family":"inet","local":"not-an-ip"}]}]',
               '[{"addr_info":[{"family":"inet","local":123}]}]',
               ValueError('private command failure'), OSError('private command failure')]
        for observed in bad:
            with self.subTest(inventory=type(observed).__name__), tempfile.TemporaryDirectory() as temp:
                folder = Path(temp) / 'state'; state = self.fresh(folder)
                before = {f.name: f.read_bytes() for f in folder.iterdir()}
                config = Path(temp) / 'config'
                outcome = {'side_effect': observed} if isinstance(observed, Exception) else {'return_value': observed}
                with patch.object(runtime, 'STATE', folder), patch.object(runtime, 'CONFIG', config), patch.object(runtime, 'run', **outcome), patch.object(runtime, 'write_private') as write:
                    with self.assertRaises(ValueError) as failure: runtime.materialize(state)
                    self.assertNotIn('private command failure', str(failure.exception))
                    write.assert_not_called()
                self.assertFalse(config.exists())
                self.assertEqual(before, {f.name: f.read_bytes() for f in folder.iterdir()})

    def test_materialize_uses_one_inventory_and_preserves_existing_config(self):
        from unittest.mock import patch
        from types import SimpleNamespace
        import os
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp) / 'state'; state = self.fresh(folder)
            before = {f.name: f.read_bytes() for f in folder.iterdir()}
            config = Path(temp) / 'config'
            inventory = json.dumps([{'addr_info': [{'family': 'inet', 'local': state['mediaIp']}, {'family': 'inet', 'local': '10.8.0.2'}]}])
            def command(args, **kw): return inventory if args[0] == '/usr/sbin/ip' else ''
            with patch.object(runtime, 'STATE', folder), patch.object(runtime, 'CONFIG', config), patch.object(runtime, 'run', side_effect=command) as invoke, patch.object(runtime, 'owned_dir'), patch.object(runtime.pwd, 'getpwnam', return_value=SimpleNamespace(pw_uid=os.getuid(), pw_gid=os.getgid())), patch.object(runtime.os, 'chown'):
                runtime.materialize(state)
                self.assertEqual(sum(call.args[0][0] == '/usr/sbin/ip' for call in invoke.call_args_list), 1)
                self.assertEqual(json.loads((config / 'livekit.json').read_text())['rtc']['ips'], {'includes': [state['mediaIp'] + '/32']})
                web_env = config / 'web.env'
                generated = web_env.read_text()
                self.assertIn('CASTLINK_TURN_ENDPOINT_HOST=' + state['turnHost'] + '\n', generated)
                self.assertIn('CASTLINK_TURN_LOCAL_HOST=127.0.0.1\n', generated)
                legacy = ''.join(line for line in generated.splitlines(keepends=True)
                    if line.partition('=')[0] not in ('CASTLINK_TURN_ENDPOINT_HOST', 'CASTLINK_TURN_LOCAL_HOST', 'CASTLINK_TURN_HEALTH_CA_FILE'))
                web_env.write_text(legacy)
                runtime.materialize(state)
                self.assertEqual(web_env.read_text(), legacy, 'existing generated environment is preserved')
                (config / 'livekit.json').write_text('operator-owned configuration')
                files = {f.name: f.read_bytes() for f in config.iterdir()}
                with self.assertRaisesRegex(ValueError, 'Existing runtime configuration differs'): runtime.materialize(state)
                self.assertEqual(files, {f.name: f.read_bytes() for f in config.iterdir()})
            self.assertEqual(before, {f.name: f.read_bytes() for f in folder.iterdir()})

    def test_public_dns_issuers_use_443_but_ip_and_local_modes_are_preserved(self):
        cases = [
            ('node2.castlink.ru', 'turn.node2.castlink.ru', None, 2, 0, False),
            ('8.8.8.8', '8.8.8.8', None, 0, 1, True),
            ('8.8.8.8', 'relay.example.org', None, 1, 1, True),
            ('192.168.1.23', '192.168.1.23', None, 0, 0, False),
            ('studio.example.org', 'relay.example.org', False, 0, 0, False),
        ]
        for host, turn, public, tls_alpn_issuers, http_issuers, shortlived in cases:
            with self.subTest(host=host, turn=turn, public=public), tempfile.TemporaryDirectory() as temp:
                folder = Path(temp) / 'state'
                state = self.fresh(folder, host, turn_host=turn, public_https=public)
                caddy = runtime.configs(state, json.loads((folder / 'secrets.json').read_text()), {state['mediaIp']})['Caddyfile']
                self.assertEqual(caddy.count('disable_http_challenge'), tls_alpn_issuers)
                self.assertEqual(caddy.count('disable_tlsalpn_challenge'), http_issuers)
                self.assertEqual('profile shortlived' in caddy, shortlived)
                if not state['publicHttps']:
                    self.assertIn('tls internal', caddy)
                    self.assertNotIn('issuer acme', caddy)

    def test_acme_alpn_for_configured_names_precedes_turn_even_before_pem(self):
        with tempfile.TemporaryDirectory() as temp:
            state = self.fresh(Path(temp) / 'state', 'node2.castlink.ru', turn_host='turn.node2.castlink.ru')
            acme = '  use_backend web_tls if { req.ssl_alpn -i acme-tls/1 } { req.ssl_sni -i node2.castlink.ru turn.node2.castlink.ru }'
            turn = '  use_backend turn_entry if { req.ssl_sni -i turn.node2.castlink.ru }'
            for pem in [None, Path('/run/castlink-turn-tls/cert.pem')]:
                with self.subTest(pem=pem):
                    config = runtime.haproxy_config(state, pem)
                    self.assertIn(acme, config)
                    self.assertLess(config.index(acme), config.index(turn))
                    self.assertIn('server caddy 127.0.0.1:8443 send-proxy-v2', config)
                    self.assertIn('!{ req.ssl_sni -m found } !{ req.ssl_alpn -m found }', config)
                    self.assertEqual('frontend turn_tls' in config, pem is not None)
            local = self.fresh(Path(temp) / 'local')
            self.assertNotIn('acme-tls/1', runtime.haproxy_config(local, None))
            public_ip = self.fresh(Path(temp) / 'ip', '8.8.8.8')
            self.assertNotIn('acme-tls/1', runtime.haproxy_config(public_ip, None))

    def test_local_tls_and_address_input(self):
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp) / 'state'
            state = self.fresh(folder)
            self.assertFalse(state['publicHttps'])
            config = runtime.configs(state, json.loads((folder / 'secrets.json').read_text()), {'127.0.0.1', '192.168.1.23'})
            self.assertIn('tls internal', config['Caddyfile'])
            self.assertEqual(state['origin'], 'https://192.168.1.23')
            for bad in ['http://evil', 'host\nfoo', '0.0.0.0', 'evil:443', '127.0.0.1/path', '-bad.example']:
                with self.assertRaises(ValueError): runtime.address(bad)
            with self.assertRaises(ValueError): runtime.media_address('example.org')
            with self.assertRaises(ValueError): runtime.media_address('0.0.0.0')

    def test_changed_network_and_missing_secrets_refused_without_write(self):
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp) / 'state'; self.fresh(folder)
            before = (folder / 'state.json').read_bytes()
            with self.assertRaises(ValueError): self.fresh(folder, '192.168.1.99')
            self.assertEqual((folder / 'state.json').read_bytes(), before)
            (folder / 'secrets.json').unlink()
            with self.assertRaises(ValueError): runtime.init_state(folder, None, None, RELEASE, None)

    def test_password_exact_unicode_and_hidden_confirmation(self):
        from unittest.mock import patch
        with tempfile.TemporaryDirectory() as temp:
            file = Path(temp) / 'password'; file.write_text('valid-🔑-password')
            self.assertEqual(runtime.password_hash(file, 'en'), hashlib.sha256('valid-🔑-password'.encode()).hexdigest())
            file.write_text('password\n')
            with self.assertRaises(ValueError): runtime.password_hash(file, 'en')
        with patch.object(runtime.getpass, 'getpass', side_effect=['12345678', '87654321']):
            with self.assertRaises(ValueError): runtime.password_hash(None, 'en')

    def test_stop_waits_for_every_owned_service_job(self):
        from unittest.mock import patch
        with patch.object(runtime, 'run') as invoke:
            runtime.stop_services()
        self.assertEqual(invoke.call_args_list[0].args[0], ['/usr/bin/systemctl', 'disable', 'castlink-server.target'])
        command = invoke.call_args.args[0]
        self.assertEqual(command[:3], ['/usr/bin/systemctl', 'stop', 'castlink-server.target'])
        self.assertEqual(set(command[3:]), set(runtime.SERVICES))
        self.assertNotIn('--no-block', command)

    def test_start_enables_boot_target_only_after_explicit_start(self):
        from unittest.mock import patch
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp) / 'state'; state = self.fresh(folder)
            state.update(databasePhase='seed', postgresRoleCreated=True)
            runtime.write_private(folder / 'state.json', state)
            with patch.object(runtime, 'STATE', folder), patch.object(runtime, 'run') as invoke, patch.object(runtime, 'setup_web'), patch.object(runtime, 'health'):
                runtime.start(state)
            self.assertEqual(invoke.call_args_list[0].args[0], ['/usr/bin/systemctl', 'enable', 'castlink-server.target'])
            self.assertEqual(invoke.call_args_list[1].args[0], ['/usr/bin/systemctl', 'start', 'castlink-server.target'])

    def test_start_preserves_bootstrap_advancement_written_after_initial_load(self):
        from unittest.mock import patch
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp) / 'state'; state = self.fresh(folder)
            secret_bytes = (folder / 'secrets.json').read_bytes()
            phases = []
            def node(script, data=None):
                if script.name != 'setup-database-v1.mjs': return ''
                body = json.loads(data); phases.append(body['phase'])
                return json.dumps({**body, 'contract': 'castlink-database-v1',
                    'migrations': {'roomVersions': [1,2,3,4,5,6], 'controlVersions': [1,2,3,4,5], 'schema': True, 'hashes': True},
                    'seed': {'installations': 1, 'accounts': 1, 'organizations': 1, 'memberships': 1, 'nodes': 1, 'studios': 1, 'rooms': 0} if body['phase'] == 'seed' else None})
            def run(command, **options):
                if command == ['/usr/bin/systemctl', 'start', 'castlink-server.target']:
                    runtime.database_bootstrap()
                    latest = runtime.load_state(); latest['bootstrapReceipt'] = 'preserve-after-load'
                    runtime.write_private(folder / 'state.json', latest)
                if command[0].endswith('/psql') and options.get('data', '').startswith('SELECT count(*)'): return '0\n0\n'
                return ''
            def health(_state):
                current = runtime.load_state()
                self.assertEqual(current['databasePhase'], 'seed')
                self.assertTrue(current['postgresRoleCreated'])
            with patch.object(runtime, 'STATE', folder), patch.object(runtime, 'run', side_effect=run), patch.object(runtime, 'node', side_effect=node), patch.object(runtime, 'setup_web'), patch.object(runtime, 'health', side_effect=health):
                runtime.start(state)
            saved = runtime.load_state(folder)
            self.assertEqual(phases, ['migrations', 'seed'])
            self.assertEqual(saved['databasePhase'], 'seed')
            self.assertTrue(saved['postgresRoleCreated'])
            self.assertTrue(saved['completed'])
            self.assertEqual(saved['readiness'], 'https-db-livekit-verified')
            self.assertEqual(saved['bootstrapReceipt'], 'preserve-after-load')
            self.assertEqual((folder / 'secrets.json').read_bytes(), secret_bytes)

    def test_start_refuses_changed_or_invalid_current_state_without_overwriting_it(self):
        from unittest.mock import patch
        for change in ['installation', 'release', 'network', 'invalid', 'incomplete']:
            with self.subTest(change=change), tempfile.TemporaryDirectory() as temp:
                folder = Path(temp) / 'state'; state = self.fresh(folder)
                state.update(databasePhase='seed', postgresRoleCreated=True)
                runtime.write_private(folder / 'state.json', state)
                written = []
                def health(_state):
                    current = runtime.load_state()
                    if change == 'installation':
                        current['installationId'] = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
                        current['nodeId'] = 'srv-' + current['installationId'].replace('-', '')
                    elif change == 'release': current['release'] = {**RELEASE, 'commit': 'b' * 40, 'buildId': RELEASE['version'] + '-' + 'b' * 12}
                    elif change == 'network': current['mediaIp'] = '192.168.1.99'
                    elif change == 'incomplete': current['databasePhase'] = 'migrations'
                    else: current['owner'] = 'foreign'
                    runtime.write_private(folder / 'state.json', current)
                    written.append((folder / 'state.json').read_bytes())
                with patch.object(runtime, 'STATE', folder), patch.object(runtime, 'run'), patch.object(runtime, 'setup_web'), patch.object(runtime, 'health', side_effect=health):
                    with self.assertRaises(ValueError): runtime.start(state)
                self.assertEqual((folder / 'state.json').read_bytes(), written[0])

    def test_status_distinguishes_intentional_stop_from_degraded_running(self):
        from unittest.mock import patch
        from types import SimpleNamespace
        with tempfile.TemporaryDirectory() as temp:
            state = self.fresh(Path(temp) / 'state')
            def stopped(command, **kw):
                return SimpleNamespace(stdout='disabled\n' if command[1]=='is-enabled' else 'inactive\n', returncode=1)
            with patch.object(runtime.subprocess, 'run', side_effect=stopped), patch.object(runtime, 'health') as health:
                payload, code = runtime.runtime_status(state)
                self.assertEqual(code, 0)
                self.assertTrue(payload['stopped'])
                self.assertFalse(payload['ready'])
                self.assertEqual(payload['readiness'], 'stopped')
                health.assert_not_called()
            def degraded(command, **kw):
                if command[1]=='is-enabled': return SimpleNamespace(stdout='enabled\n', returncode=0)
                return SimpleNamespace(stdout='failed\n' if command[-1]=='castlink-livekit' else 'active\n', returncode=0)
            with patch.object(runtime.subprocess, 'run', side_effect=degraded):
                payload, code = runtime.runtime_status(state)
                self.assertEqual(code, 3)
                self.assertFalse(payload['stopped'])
                self.assertFalse(payload['ready'])

    def test_bootstrap_canonical_request_and_refused_ack_does_not_advance(self):
        from unittest.mock import patch
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp) / 'state'; state = self.fresh(folder)
            state['postgresRoleCreated'] = True
            runtime.write_private(folder / 'state.json', state)
            calls = []
            def invoke(script, data=None):
                calls.append((script, data))
                return '{}'
            with patch.object(runtime, 'STATE', folder), patch.object(runtime, 'node', side_effect=invoke):
                with self.assertRaises(ValueError): runtime.database_bootstrap()
            self.assertEqual(json.loads((folder / 'state.json').read_text())['databasePhase'], 'new')
            request = calls[0][1]
            self.assertEqual(request, json.dumps(json.loads(request), separators=(',', ':')))
            self.assertEqual(json.loads(request)['installationId'], state['installationId'])
            self.assertNotIn('password', request)

    def test_owner_access_guard_private_file_and_no_token_output(self):
        from unittest.mock import patch
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp) / 'state'; state = self.fresh(folder)
            with patch.object(runtime, 'STATE', folder):
                with self.assertRaises(ValueError): runtime.owner_access(state)
            state.update(completed=True, databasePhase='seed')
            calls = []
            def invoke(command, **options):
                calls.append((command, options))
                runtime.write_private(Path(command[-1]), 'https://private.example/#access=SECRET')
                return 'Owner invitation saved; no token output'
            with patch.object(runtime, 'STATE', folder), patch.object(runtime, 'run', side_effect=invoke), patch.object(runtime, 'web_env', return_value={'DATABASE_URL': 'private'}):
                reply = runtime.owner_access(state)
            self.assertEqual(reply['expiresInSeconds'], 900)
            self.assertEqual(Path(reply['ownerAccessFile']).stat().st_mode & 0o777, 0o600)
            self.assertNotIn('SECRET', json.dumps(reply))
            command, options = calls[0]
            self.assertNotIn('--revoke-all', command)
            self.assertIn('--origin', command)
            self.assertNotIn('private', command)
            self.assertEqual(options['env']['DATABASE_URL'], 'private')

    def test_port_preflight_refuses_conflicts_before_firewall_mutation(self):
        from unittest.mock import patch
        with patch.object(runtime, 'run', return_value='{"nftables":[]}'), patch.object(runtime.socket, 'socket') as create:
            sock = create.return_value
            sock.bind.side_effect = OSError('Address already in use')
            with self.assertRaisesRegex(ValueError, 'already in use'):
                runtime.preflight_ports()
            sock.close.assert_called_once()
        unit = (ROOT / 'infrastructure/server-wsl/castlink-private-ports.service').read_text()
        self.assertLess(unit.index('ExecStartPre='), unit.index('ExecStart='))
        self.assertIn('ExecStop=/usr/sbin/nft delete table inet castlink_private', unit)

    def test_closed_candidate_with_foreign_listener_never_mutates_media_firewall(self):
        from types import SimpleNamespace
        from unittest.mock import Mock, patch
        gate={'phase':'closed','hostInstallationId':'a'*32}
        for tables in ([],[{'table':{'family':'inet','name':'unrelated'}}],
                       [{'table':{'family':'inet','name':'castlink_maintenance'}}]):
            manager=Mock();helper=SimpleNamespace(Maintenance=Mock(return_value=manager))
            with patch.object(runtime,'maintenance_gate',return_value=gate), \
                 patch('importlib.util.module_from_spec',return_value=helper), \
                 patch('importlib.machinery.SourceFileLoader.exec_module'), \
                 patch.object(runtime,'run',return_value=json.dumps({'nftables':tables})) as invoke, \
                 patch.object(runtime.socket,'socket') as create:
                create.return_value.bind.side_effect=OSError('Foreign listener owns port')
                with self.assertRaisesRegex(ValueError,'already in use'):runtime.preflight_ports()
                manager.owned.assert_called_once_with('a'*32)
                manager.reconcile_config.assert_called_once_with()
                manager.firewall.assert_not_called()
                invoke.assert_called_once_with(['/usr/sbin/nft','-j','list','tables'])
                create.return_value.close.assert_called_once_with()

    def test_closed_candidate_restores_gate_only_after_all_ports_are_reserved(self):
        from types import SimpleNamespace
        from unittest.mock import Mock, patch
        gate={'phase':'closed','hostInstallationId':'a'*32}
        manager=Mock();helper=SimpleNamespace(Maintenance=Mock(return_value=manager))
        with patch.object(runtime,'maintenance_gate',return_value=gate), \
             patch('importlib.util.module_from_spec',return_value=helper), \
             patch('importlib.machinery.SourceFileLoader.exec_module'), \
             patch.object(runtime,'run',return_value='{"nftables":[]}'), \
             patch.object(runtime.socket,'socket') as create:
            def apply_gate(*args,**kwargs):
                self.assertGreater(create.return_value.bind.call_count,1)
                self.assertEqual(create.return_value.close.call_count,0)
            manager.firewall.side_effect=apply_gate
            runtime.preflight_ports()
            manager.firewall.assert_called_once_with('a'*32,closed=True)
            self.assertEqual(create.return_value.close.call_count,create.return_value.bind.call_count)

    def test_mirrored_loopback_exception_keeps_interface_address_and_port_guards(self):
        import re
        rules = (ROOT / 'infrastructure/server-wsl/castlink-private-ports.nft').read_text()
        accepts = [line.strip() for line in rules.splitlines() if line.strip().endswith('accept')]
        self.assertEqual(len(accepts), 1)
        self.assertRegex(accepts[0], r'^iifname "loopback0" ip saddr 127\.0\.0\.1 ip daddr 127\.0\.0\.1 tcp dport \{ [0-9, ]+ \} accept$')
        drop = next(line.strip() for line in rules.splitlines() if line.strip().endswith('drop'))
        self.assertTrue(drop.startswith('iifname != "lo" tcp dport '))
        portset = lambda line: {int(port) for port in re.search(r'\{([^}]+)\}', line).group(1).split(',')}
        self.assertEqual(portset(accepts[0]), {3000, 5432, 5348, 5349, 7880, 8443})
        self.assertEqual(portset(accepts[0]), portset(drop))
        self.assertLess(rules.index(accepts[0]), rules.index(drop))

    def test_foreign_firewall_table_is_refused_without_network_or_firewall_changes(self):
        from unittest.mock import patch
        foreign = json.dumps({'nftables': [{'table': {'family': 'inet', 'name': 'castlink_private'}}]})
        with patch.object(runtime, 'run', return_value=foreign) as invoke, patch.object(runtime.socket, 'socket') as create:
            with self.assertRaisesRegex(ValueError, 'already exists'):
                runtime.preflight_ports()
            create.assert_not_called()
            invoke.assert_called_once_with(['/usr/sbin/nft', '-j', 'list', 'tables'])
        rules = (ROOT / 'infrastructure/server-wsl/castlink-private-ports.nft').read_text()
        self.assertIn('create table inet castlink_private', rules)
        self.assertNotIn('flush table', rules)
        self.assertNotIn('add table', rules)

    @unittest.skipUnless(shutil.which('openssl'), 'OpenSSL required for certificate proof')
    def test_turn_certificate_validates_chain_host_and_matching_key(self):
        from unittest.mock import patch
        with tempfile.TemporaryDirectory() as temp:
            base = Path(temp); folder = base / 'state'; state = self.fresh(folder)
            authority = folder / 'caddy/caddy/pki/authorities/local'; authority.mkdir(parents=True)
            certdir = folder / 'caddy/caddy/certificates/local' / state['turnHost']; certdir.mkdir(parents=True)
            key = certdir / (state['turnHost'] + '.key'); cert = certdir / (state['turnHost'] + '.crt')
            def openssl(*arguments):
                subprocess.run(['openssl', *map(str, arguments)], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            openssl('ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', authority / 'root.key')
            openssl('req', '-new', '-x509', '-key', authority / 'root.key', '-subj', '/CN=CastLink test CA', '-days', '1', '-out', authority / 'root.crt')
            openssl('ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', key)
            openssl('req', '-new', '-key', key, '-subj', '/CN=' + state['turnHost'], '-out', base / 'request.csr')
            extension = base / 'san.conf'; extension.write_text('subjectAltName=IP:' + state['turnHost'] + '\n')
            openssl('x509', '-req', '-in', base / 'request.csr', '-CA', authority / 'root.crt', '-CAkey', authority / 'root.key', '-CAcreateserial', '-days', '1', '-extfile', extension, '-out', cert)
            runtime_dir = base / 'run'; runtime_dir.mkdir()
            with patch.object(runtime, 'STATE', folder):
                selected = runtime.certificate(state, runtime_dir)
                self.assertIsNotNone(selected)
                self.assertEqual(selected.stat().st_mode & 0o777, 0o600)
                key.write_text((authority / 'root.key').read_text())
                self.assertIsNone(runtime.certificate(state, runtime_dir))

    @unittest.skipUnless(shutil.which('node'), 'Node required for stdin protocol proof')
    def test_health_reads_bounded_stream_without_promises_numeric_fd_api(self):
        program = r"""
import {Readable} from 'node:stream';
const {readRequest}=await import(process.argv[1]);
const request={host:'127.0.0.1',buildId:'test'};
const actual=await readRequest(Readable.from([Buffer.from(JSON.stringify(request))]));
if(JSON.stringify(actual)!==JSON.stringify(request))throw Error('Wrong stdin request');
let refused=false;try{await readRequest(Readable.from([Buffer.alloc(65537,32)]));}catch{refused=true;}
if(!refused)throw Error('Unbounded input accepted');
"""
        result = subprocess.run(['node', '--input-type=module', '-e', program, (ROOT / 'infrastructure/server-wsl/health.mjs').as_uri()], text=True, capture_output=True, timeout=10)
        self.assertEqual(result.returncode, 0, result.stderr)

    @unittest.skipUnless(shutil.which('openssl') and shutil.which('node'), 'Node and OpenSSL required for real TLS proof')
    def test_ip_https_probe_negotiates_http_alpn_instead_of_turn_fallback(self):
        with tempfile.TemporaryDirectory() as temp:
            base = Path(temp); key = base / 'server.key'; cert = base / 'server.crt'
            subprocess.run(['openssl', 'req', '-new', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', str(key), '-out', str(cert), '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1', '-days', '1'], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            program = r"""
import https from 'node:https';import fs from 'node:fs';
const {probeOrigin}=await import(process.argv[1]);
let negotiated;let probeHeader;
const certificate=fs.readFileSync(process.argv[3]);
const server=https.createServer({key:fs.readFileSync(process.argv[2]),cert:certificate,ALPNProtocols:['http/1.1']},(req,res)=>{
 negotiated=req.socket.alpnProtocol;probeHeader=req.headers['x-castlink-maintenance-probe'];
 res.writeHead(negotiated==='http/1.1'?200:502,{'content-type':'application/json'});
 res.end(JSON.stringify({buildId:'test-build'}));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
try{await probeOrigin({host:'127.0.0.1',publicHttps:false,caPem:certificate,buildId:'test-build',maintenanceProbeToken:'test-only-probe-secret'},server.address().port);if(probeHeader!=='test-only-probe-secret')throw Error('Missing authenticated probe header');if(negotiated!=='http/1.1')throw Error('Wrong ALPN');}
finally{server.closeAllConnections();server.close();}
"""
            result = subprocess.run(['node', '--input-type=module', '-e', program, (ROOT / 'infrastructure/server-wsl/health.mjs').as_uri(), str(key), str(cert)], text=True, capture_output=True, timeout=15)
            if result.returncode and "listen EPERM" in result.stderr: self.skipTest("Sandbox denies loopback; this TLS proof requires elevated execution")
            self.assertEqual(result.returncode, 0, result.stderr)

    def test_haproxy_split_retains_no_sni_turn_fallback_and_proxy_identity(self):
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp) / 'state'; state = self.fresh(folder)
            config = runtime.haproxy_config(state, Path('/run/castlink-turn-tls/cert.pem'))
            self.assertIn('!{ req.ssl_sni -m found } !{ req.ssl_alpn -m found }', config)
            self.assertIn('server livekit 127.0.0.1:5349 send-proxy-v2', config)
            self.assertIn('server caddy 127.0.0.1:8443 send-proxy-v2', config)
            self.assertNotIn('req.ssl_sni -i 192.', config)
            self.assertNotIn('frontend turn_tls', runtime.haproxy_config(state, None))

    def test_livekit_can_enumerate_kernel_routes_without_enabling_worker_network(self):
        directory = ROOT / 'infrastructure/server-wsl'
        livekit = (directory / 'castlink-livekit.service').read_text()
        self.assertIn('RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK', livekit)
        converter = (directory / 'castlink-converter.service').read_text()
        self.assertIn('RestrictAddressFamilies=AF_UNIX\n', converter)
        self.assertIn('PrivateNetwork=yes', converter)

    def test_nonroot_services_cannot_read_manually_attached_windows_mounts(self):
        directory = ROOT / 'infrastructure/server-wsl'
        for name in ['web', 'livekit', 'caddy', 'postgres', 'bootstrap', 'turn-tls']:
            with self.subTest(service=name):
                unit = (directory / ('castlink-' + name + '.service')).read_text()
                self.assertIn('InaccessiblePaths=-/media -/run/WSL', unit)
                self.assertIn('TemporaryFileSystem=/mnt:ro', unit)
                self.assertIn('BindReadOnlyPaths=-/mnt/wsl/resolv.conf', unit)
        converter = (directory / 'castlink-converter.service').read_text()
        self.assertIn('InaccessiblePaths=-/mnt -/media -/run/WSL', converter)
        self.assertIn('ReadWritePaths=/run/castlink-converter', converter)
        self.assertIn('PrivateTmp=yes', converter)
        self.assertIn('PrivateNetwork=yes', converter)

    def test_systemd_worker_isolation_and_no_docker_runtime(self):
        directory = ROOT / 'infrastructure/server-wsl'
        unit = (directory / 'castlink-converter.service').read_text()
        for setting in ['User=castlink-converter', 'PrivateNetwork=yes', 'ProtectSystem=strict', 'PrivateTmp=yes', 'MemoryMax=2G', 'TasksMax=128', 'CPUQuota=100%', 'NoNewPrivileges=yes']:
            self.assertIn(setting, unit)
        web = (directory / 'castlink-web.service').read_text()
        self.assertIn('User=castlink', web)
        self.assertIn('Requires=castlink-bootstrap.service', web)
        firewall = (directory / 'castlink-private-ports.nft').read_text()
        self.assertIn('5349', firewall)
        self.assertIn('iifname != "lo"', firewall)
        self.assertNotIn("['docker'", (ROOT / 'scripts/server-wsl-runtime.py').read_text())

if __name__ == '__main__': unittest.main()
