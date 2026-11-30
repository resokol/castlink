"""Linux update safety: real state/configuration files, isolated engine boundaries."""
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from contextlib import ExitStack, contextmanager
from unittest.mock import patch

spec = importlib.util.spec_from_file_location(
    'linux_lifecycle', Path(__file__).resolve().parents[1] / 'linux-compose-setup.py')
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)


def release(letter):
    commit = letter * 40
    return {'schemaVersion': 1, 'version': '1.0.0', 'commit': commit,
            'images': {name: 'castlink-easy-' + name + ':' + commit
                       for name in ('web', 'postgres', 'livekit', 'caddy')},
            'imageIdentities': {name: 'sha256:' + letter * 64
                                for name in ('web', 'postgres', 'livekit', 'caddy')}}


def installed(folder):
    config = {'setupMode': 'advanced', 'publicHttps': False, 'network': {
        'mode': 'http', 'publicOrigin': 'http://127.0.0.1',
        'bindAddress': '127.0.0.1', 'httpPort': 80, 'httpsPort': 443,
        'mediaIp': '127.0.0.1', 'iceTcpPort': 7881, 'iceUdpPort': 7882,
        'turnUdpPort': 3478, 'relayPortStart': 30000, 'relayPortEnd': 30031,
        'trustedProxies': []}}
    state = m.init_state(folder, config, release('a'))
    m.render(folder, state, state['release'])
    state['completed'] = True
    state['databasePhase'] = 'seed'
    m.write_private(folder / m.STATE, state)
    return state


@contextmanager
def isolated_engine(state, fail_up=False):
    images = {name: 'sha256:' + 'd' * 64 for name in ('web', 'postgres', 'livekit', 'caddy')}
    receipt = {'schemaVersion': 1, 'installationId': state['installationId'], 'contentHash': 'e' * 64}
    def compose(folder, current, args, **kwargs):
        if fail_up and args[0] == 'up' and args[-1] != 'postgres': raise ValueError('candidate unhealthy')
        return ''
    def complete(folder, current, persist=True):
        current['completed'] = True
    with ExitStack() as stack:
        for name, value in [('load_images', None), ('remember_images', None), ('remember_successful_release', None),
                ('verified_local_images', images), ('image_schema_contract', 'f' * 64),
                ('docker_identity', {'context': 'fixture', 'endpoint': 'unix:///fixture.sock', 'daemon': 'fixture'}),
                ('schema_receipt', receipt), ('check_update_storage', None),
                ('verify_running_scope', None),
                ('probe_origin', None), ('finish_retention', None)]:
            stack.enter_context(patch.object(m, name, return_value=value))
        stack.enter_context(patch.object(m, 'compose', side_effect=compose))
        stack.enter_context(patch.object(m, 'complete', side_effect=complete))
        yield


class LinuxUpdateLifecycle(unittest.TestCase):
    def test_installed_postgres_environment_is_not_replaced_by_json_on_render(self):
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            state = installed(folder)
            env = folder / 'web.env'
            original = env.read_bytes().replace(b'CASTLINK_STORAGE_BACKEND=json\n',
                                              b'CASTLINK_STORAGE_BACKEND=Postgres\n')
            original += b'CASTLINK_DIAGNOSTICS_ENABLED=1\n'
            env.write_bytes(original)
            m.render(folder, state, release('b'))
            self.assertEqual(env.read_bytes(), original)

    def test_ambiguous_backend_refused_before_any_live_configuration_write(self):
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            state = installed(folder)
            with (folder / 'web.env').open('a') as output:
                output.write('CASTLINK_STORAGE_BACKEND=postgres\n')
            names = ('web.env', 'postgres.env', 'compose.json', 'Caddyfile', 'livekit.json', m.STATE)
            before = {name: (folder / name).read_bytes() for name in names}
            with self.assertRaises(ValueError):
                m.render(folder, state, release('b'))
            self.assertEqual({name: (folder / name).read_bytes() for name in names}, before)

    def test_failed_candidate_never_becomes_committed_release(self):
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            state = installed(folder)
            # Engine boundaries are isolated; renderer and durable state writes are real.
            with isolated_engine(state, fail_up=True):
                with self.assertRaisesRegex(ValueError, 'candidate unhealthy'):
                    m.apply_update(folder, state, folder, release('b'), 'en')
            persisted = json.loads((folder / m.STATE).read_text())
            self.assertEqual(persisted['release']['commit'], 'a' * 40)
            self.assertTrue(persisted['completed'])
            self.assertTrue((folder / m.UPDATE_JOURNAL).is_file())

    def test_interrupted_stages_resume_without_download_or_candidate_pointer_before_readiness(self):
        class Crash(BaseException): pass
        for interrupted in ('quiescing', 'quiesced', 'applying', 'verifying', 'committed'):
            with self.subTest(stage=interrupted), tempfile.TemporaryDirectory() as directory:
                folder = Path(directory); state = installed(folder)
                original = m.journal_stage
                def crash(folder, journal, stage):
                    original(folder, journal, stage)
                    if stage == interrupted: raise Crash()
                with isolated_engine(state), patch.object(m, 'journal_stage', side_effect=crash):
                    with self.assertRaises(Crash): m.apply_update(folder, state, folder, release('b'), 'en')
                self.assertEqual(json.loads((folder / m.STATE).read_text())['release']['commit'], 'a' * 40)
                with isolated_engine(state): m.resume_update(folder, m.load_state(folder), 'en')
                self.assertEqual(json.loads((folder / m.STATE).read_text())['release']['commit'], 'b' * 40)
                self.assertFalse((folder / m.UPDATE_JOURNAL).exists())

    def test_explicit_rollback_restores_exact_configuration_after_failed_start(self):
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory); state = installed(folder)
            env = folder / 'web.env'
            env.write_bytes(env.read_bytes().replace(b'BACKEND=json', b'BACKEND=Postgres') + b'# manual retained\r\n')
            before = {name: (folder / name).read_bytes() for name in m.RUNTIME_FILES}
            with isolated_engine(state, fail_up=True):
                with self.assertRaises(ValueError): m.apply_update(folder, state, folder, release('b'), 'en')
            with isolated_engine(state), patch.object(m, 'docker', return_value=json.dumps({'schemaVersion': 1, 'sha256': 'f' * 64})):
                m.rollback_update(folder, m.load_state(folder), 'en')
            self.assertEqual({name: (folder / name).read_bytes() for name in m.RUNTIME_FILES}, before)
            self.assertEqual(m.load_state(folder)['release']['commit'], 'a' * 40)
            self.assertFalse((folder / m.UPDATE_JOURNAL).exists())

    def test_committed_update_keeps_previous_build_for_explicit_rollback(self):
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory); state = installed(folder)
            before = {name: (folder / name).read_bytes() for name in m.RUNTIME_FILES}
            with isolated_engine(state):
                m.apply_update(folder, state, folder, release('b'), 'en')
                self.assertEqual(state['release']['commit'], 'b' * 40)
                self.assertEqual(m.last_good_references(folder), set(release('a')['images'].values()))
                m.rollback_update(folder, m.load_state(folder), 'en')
            self.assertEqual(m.load_state(folder)['release']['commit'], 'a' * 40)
            self.assertEqual({name: (folder / name).read_bytes() for name in m.RUNTIME_FILES}, before)

    def test_alias_postcommit_rollback_refuses_missing_shared_normalizer_before_changes(self):
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory); state = installed(folder)
            env = folder / 'web.env'
            env.write_bytes(env.read_bytes().replace(b'BACKEND=json', b'BACKEND=POSTGRES'))
            with isolated_engine(state): m.apply_update(folder, state, folder, release('b'), 'en')
            before = {name: (folder / name).read_bytes() for name in (*m.RUNTIME_FILES, m.STATE, m.UPDATE_LASTGOOD)}
            with isolated_engine(state), patch.object(m, 'docker', return_value='{"schemaVersion":1,"sha256":null}'):
                with self.assertRaises(ValueError): m.rollback_update(folder, m.load_state(folder), 'en')
            self.assertFalse((folder / m.UPDATE_JOURNAL).exists())
            self.assertEqual({name: (folder / name).read_bytes() for name in before}, before)

    def test_canonical_postgres_rollback_does_not_require_alias_normalizer(self):
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory); state = installed(folder)
            env = folder / 'web.env'
            env.write_bytes(env.read_bytes().replace(b'BACKEND=json', b'BACKEND=postgres'))
            with isolated_engine(state):
                m.apply_update(folder, state, folder, release('b'), 'en')
                with patch.object(m, 'docker', side_effect=AssertionError('no alias contract probe')):
                    m.rollback_update(folder, m.load_state(folder), 'en')
            self.assertEqual(m.load_state(folder)['release']['commit'], 'a' * 40)

    def test_alias_rollback_before_first_activation_does_not_require_new_contract(self):
        class Crash(BaseException): pass
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory); state = installed(folder)
            env = folder / 'web.env'; env.write_bytes(env.read_bytes().replace(b'BACKEND=json', b'BACKEND=Postgres'))
            stage = m.journal_stage
            def interrupted(folder, journal, value):
                stage(folder, journal, value)
                if value == 'quiesced': raise Crash()
            with isolated_engine(state), patch.object(m, 'journal_stage', side_effect=interrupted):
                with self.assertRaises(Crash): m.apply_update(folder, state, folder, release('b'), 'en')
            with isolated_engine(state), patch.object(m, 'docker', side_effect=AssertionError('no activated candidate')):
                m.rollback_update(folder, m.load_state(folder), 'en')
            self.assertEqual(m.load_state(folder)['release']['commit'], 'a' * 40)

    def test_alias_activation_fence_survives_interrupted_resume_requiescence(self):
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory); state = installed(folder)
            env = folder / 'web.env'; env.write_bytes(env.read_bytes().replace(b'BACKEND=json', b'BACKEND=Postgres'))
            with isolated_engine(state, fail_up=True):
                with self.assertRaises(ValueError): m.apply_update(folder, state, folder, release('b'), 'en')
            with isolated_engine(state), patch.object(m, 'schema_receipt', side_effect=ValueError('interrupted resume')):
                with self.assertRaises(ValueError): m.resume_update(folder, m.load_state(folder), 'en')
            before = (folder / m.UPDATE_JOURNAL).read_bytes()
            self.assertEqual(json.loads(before)['stage'], 'quiesced')
            with isolated_engine(state), patch.object(m, 'docker', return_value='{"schemaVersion":1,"sha256":null}'):
                with self.assertRaisesRegex(ValueError, 'aliased PostgreSQL'):
                    m.rollback_update(folder, m.load_state(folder), 'en')
            self.assertEqual((folder / m.UPDATE_JOURNAL).read_bytes(), before)

    def test_update_changes_only_image_references_in_existing_configuration(self):
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory); state = installed(folder)
            for name in ('postgres.env', 'web.env', 'Caddyfile'):
                with (folder / name).open('a') as output: output.write('# retained customization\n')
            before = {name: (folder / name).read_bytes() for name in m.RUNTIME_FILES}
            compose = json.loads(before['compose.json'])
            compose['services']['web']['mem_limit'] = '3g'
            m.write_private(folder / 'compose.json', compose)
            with isolated_engine(state): m.apply_update(folder, state, folder, release('b'), 'en')
            for name in m.RUNTIME_FILES:
                if name != 'compose.json': self.assertEqual((folder / name).read_bytes(), before[name])
            actual = json.loads((folder / 'compose.json').read_text())
            for name, service in compose['services'].items():
                service['image'] = release('b')['images']['web' if name == 'presentation-converter' else name]
            self.assertEqual(actual, compose)

    def test_installed_old_cleanup_entrypoint_is_replaced_before_pending_survives(self):
        import subprocess
        import sys
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory); state = installed(folder)
            root = folder / m.RETENTION_DIR; root.mkdir()
            helper = root / 'linux-compose-setup.py'
            # Model an installed helper whose cleanup command succeeds without
            # checking the update journal. Its saved checksum still matches.
            old = b"raise SystemExit(0)\n"
            helper.write_bytes(old)
            m.write_private(root / 'owner.json', {'owner': m.OWNER, 'installationId': state['installationId'],
                'folder': str(folder), 'docker': {'context': 'fixture', 'endpoint': 'unix:///fixture.sock', 'daemon': 'fixture'},
                'dockerConfig': str(folder), 'helperSha256': m.digest(helper), 'units': {}})
            with isolated_engine(state, fail_up=True):
                with self.assertRaises(ValueError): m.apply_update(folder, state, folder, release('b'), 'en')
            self.assertNotEqual(helper.read_bytes(), old)
            # Execute the actual independently copied scheduler. No Docker daemon
            # is required: the new pending guard must reject before contacting it.
            result = subprocess.run([sys.executable, str(helper), 'cleanup', '--state-dir', str(folder),
                '--installation-id', state['installationId'], '--lang', 'en'], capture_output=True, text=True)
            self.assertEqual(result.returncode, 1)
            self.assertIn('Pending update', result.stderr)

    def test_process_exit_after_config_switch_can_be_rolled_back(self):
        import subprocess
        import sys
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory); state = installed(folder)
            before = (folder / 'compose.json').read_bytes()
            child = r'''
import os,runpy,sys
from pathlib import Path
t=runpy.run_path(sys.argv[1]);m=t['m'];folder=Path(sys.argv[2]);state=m.load_state(folder)
original=m.journal_stage
def crash(folder,journal,stage):
 original(folder,journal,stage)
 if stage=='verifying':os._exit(17)
m.journal_stage=crash
with t['isolated_engine'](state):m.apply_update(folder,state,folder,t['release']('b'),'en')
'''
            result = subprocess.run([sys.executable, '-c', child, str(Path(__file__).resolve()), directory])
            self.assertEqual(result.returncode, 17)
            self.assertNotEqual((folder / 'compose.json').read_bytes(), before)
            self.assertEqual(m.load_state(folder)['release']['commit'], 'a' * 40)
            with isolated_engine(state): m.rollback_update(folder, m.load_state(folder), 'en')
            self.assertEqual((folder / 'compose.json').read_bytes(), before)

    def test_pending_journal_blocks_cleanup_even_if_corrupt(self):
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory); state = installed(folder)
            (folder / m.UPDATE_JOURNAL).write_text('corrupt interrupted journal')
            sentinel = folder / 'manual'; sentinel.write_bytes(b'keep')
            with patch.object(m, 'cleanup_images', side_effect=AssertionError('must not clean')), \
                    patch('builtins.print'):
                m.cleanup_installation(folder, state, 'en')
            self.assertEqual(sentinel.read_bytes(), b'keep')

    def test_legacy_backup_copy_is_not_deletion_owned_by_uuid_and_hashes(self):
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory); state = installed(folder)
            for name in ('20261020-120000-aaaaaaaa', '20261021-120000-bbbbbbbb'):
                backup = folder / 'backups' / name; backup.mkdir(parents=True)
                for filename in (m.STATE, 'secrets.json', *m.RUNTIME_FILES, 'postgres.dump', 'web-data.tar'):
                    (backup / filename).write_text(json.dumps(state) if filename == m.STATE else 'manual copy')
                (backup / 'SHA256SUMS').write_text(''.join(m.digest(p) + '  ' + p.name + '\n' for p in backup.iterdir()))
            m.cleanup_legacy_backups(folder, state)
            self.assertEqual(len(list((folder / 'backups').iterdir())), 2)

    def test_configuration_edit_during_pending_update_is_not_overwritten(self):
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory); state = installed(folder)
            with isolated_engine(state, fail_up=True):
                with self.assertRaises(ValueError): m.apply_update(folder, state, folder, release('b'), 'en')
            (folder / 'web.env').write_bytes(b'MANUAL=keep\n')
            with isolated_engine(state):
                with self.assertRaises(ValueError): m.rollback_update(folder, m.load_state(folder), 'en')
            self.assertEqual((folder / 'web.env').read_bytes(), b'MANUAL=keep\n')

    def test_private_replace_flushes_file_and_parent_directory(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / 'journal.json'
            real_fsync = m.os.fsync
            events = []
            def fsync(fd):
                import stat
                events.append('directory' if stat.S_ISDIR(m.os.fstat(fd).st_mode) else 'file')
                return real_fsync(fd)
            with patch.object(m.os, 'fsync', side_effect=fsync):
                m.write_private(target, {'stage': 'prepared'})
            self.assertEqual(events, ['file', 'directory'])
            self.assertEqual(json.loads(target.read_text()), {'stage': 'prepared'})

    def test_backend_file_drift_from_existing_container_is_refused(self):
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory); state = installed(folder)
            env = (folder / 'web.env').read_text()
            container_env = env.replace('CASTLINK_STORAGE_BACKEND=json', 'CASTLINK_STORAGE_BACKEND=postgres').splitlines()
            container = {'Id': 'c' * 64, 'Image': 'sha256:' + 'a' * 64,
                'Config': {'Env': container_env, 'Labels': {'com.docker.compose.project': state['project'], 'com.docker.compose.service': 'web'}},
                'Mounts': [{'Destination': '/data', 'Type': 'volume', 'Name': state['project'] + '_web-data'}]}
            def engine(args, **kwargs):
                return 'c' * 64 if args[0] == 'ps' else json.dumps([container])
            before = (folder / 'web.env').read_bytes()
            with patch.object(m, 'docker', side_effect=engine), self.assertRaises(ValueError):
                m.verify_running_scope(folder, state, {'web': 'sha256:' + 'a' * 64})
            self.assertEqual((folder / 'web.env').read_bytes(), before)

    def test_alternate_room_scope_or_nested_mount_is_refused(self):
        for case in ('valid', 'effective_rooms', 'outside_rooms', 'studio', 'nested_mount'):
            with self.subTest(case=case), tempfile.TemporaryDirectory() as directory:
                folder = Path(directory); state = installed(folder)
                env = (folder / 'web.env').read_text()
                if case == 'outside_rooms':
                    env += 'STUDIOLINK_ROOMS_FILE=/other/rooms.json\n'
                    (folder / 'web.env').write_text(env)
                effective = env.splitlines()
                if case == 'effective_rooms': effective.append('STUDIOLINK_ROOMS_FILE=/data/other.json')
                if case == 'studio': effective = [line.replace('STUDIOLINK_DEFAULT_STUDIO_ID=studio-default', 'STUDIOLINK_DEFAULT_STUDIO_ID=other') for line in effective]
                mounts = [{'Destination': '/data', 'Type': 'volume', 'Name': state['project'] + '_web-data'}]
                if case == 'nested_mount': mounts.append({'Destination': '/data/rooms.json', 'Type': 'bind', 'Source': '/unseen/rooms.json'})
                obj = {'Image': 'sha256:' + 'a' * 64, 'Config': {'Env': effective,
                    'Labels': {'com.docker.compose.project': state['project'], 'com.docker.compose.service': 'web'}}, 'Mounts': mounts}
                with patch.object(m, 'docker', side_effect=lambda args, **kw: 'container' if args[0] == 'ps' else json.dumps([obj])):
                    if case == 'valid': m.verify_running_scope(folder, state, {'web': 'sha256:' + 'a' * 64})
                    else:
                        with self.assertRaises(ValueError): m.verify_running_scope(folder, state, {'web': 'sha256:' + 'a' * 64})


if __name__ == '__main__':
    unittest.main()
