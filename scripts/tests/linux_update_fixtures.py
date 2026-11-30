"""Isolated external preflight/readiness boundaries for Linux file lifecycle tests."""
from contextlib import ExitStack, contextmanager
from unittest.mock import patch


@contextmanager
def update_engine(module, state, fail_up=False):
    images = {name: 'sha256:' + 'd' * 64 for name in ('web', 'postgres', 'livekit', 'caddy')}
    receipt = {'schemaVersion': 1, 'installationId': state['installationId'], 'contentHash': 'e' * 64}
    def compose(folder, current, args, **kwargs):
        if fail_up and args[0] == 'up' and args[-1] != 'postgres': raise ValueError('unhealthy')
        return ''
    def complete(folder, current, persist=True): current['completed'] = True
    with ExitStack() as stack:
        for name, value in [('load_images', None), ('remember_images', None), ('remember_successful_release', None),
                ('verified_local_images', images), ('image_schema_contract', 'f' * 64),
                ('docker_identity', {'context': 'fixture', 'endpoint': 'unix:///fixture.sock', 'daemon': 'fixture'}),
                ('schema_receipt', receipt), ('check_update_storage', None), ('verify_running_scope', None),
                ('probe_origin', None), ('finish_retention', None)]:
            stack.enter_context(patch.object(module, name, return_value=value))
        stack.enter_context(patch.object(module, 'compose', side_effect=compose))
        stack.enter_context(patch.object(module, 'complete', side_effect=complete))
        yield
