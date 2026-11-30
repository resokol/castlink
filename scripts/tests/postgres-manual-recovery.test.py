"""Opt-in real test: CASTLINK_QA_POSTGRES_IMAGE=<local PG16 image ID> python3 scripts/tests/postgres-manual-recovery.test.py."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
import uuid

repo = Path(__file__).resolve().parents[2]
image = os.environ.get("CASTLINK_QA_POSTGRES_IMAGE")
if not image:
    raise SystemExit("Set CASTLINK_QA_POSTGRES_IMAGE to the local PostgreSQL 16 image ID")
docker = shutil.which("docker")
if not docker:
    raise SystemExit("Docker is required")
installation = "10000000-0000-4000-8000-000000000001"
foreign = "20000000-0000-4000-8000-000000000002"


def run(*args, **kwargs):
    return subprocess.run(args, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, **kwargs).stdout


def sql(container, expression):
    return run(docker, "exec", "-i", container, "psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-U", "castlink", "-d", "castlink",
               input=expression.encode()).decode().strip()


with tempfile.TemporaryDirectory(prefix="castlink-manual-recovery-") as folder:
    private = Path(folder)
    source = "castlink-restore-test-source-" + uuid.uuid4().hex[:12]
    target = "castlink-restore-test-target-" + uuid.uuid4().hex[:12]
    started = []
    try:
        for container in [source, target]:
            run(docker, "run", "-d", "--pull", "never", "--network", "none", "--name", container,
                "-e", "POSTGRES_DB=castlink", "-e", "POSTGRES_USER=castlink", "-e", "POSTGRES_HOST_AUTH_METHOD=trust", image)
            started.append(container)
            for _ in range(60):
                try:
                    version = sql(container, "SHOW server_version;")
                    assert version.startswith("16."), version
                    break
                except subprocess.CalledProcessError:
                    time.sleep(0.2)
            else:
                raise RuntimeError("PostgreSQL fixture did not start")

        wrapper = private / "docker"
        wrapper.write_text("""#!/usr/bin/env python3
import os, sys
args = sys.argv[1:]
if args == ['inspect', 'studiolink-web', '--format', '{{.State.Running}}']:
    print('false')
    raise SystemExit(0)
if args[:8] != ['compose', '-f', os.environ['FIXTURE_COMPOSE'], 'exec', '-T', 'postgres', 'sh', '-lc']:
    raise SystemExit('refusing non-fixture docker command')
container = os.environ['FIXTURE_DATABASE']
if container not in (os.environ['FIXTURE_SOURCE'], os.environ['FIXTURE_TARGET']):
    raise SystemExit('refusing unknown database container')
docker = os.environ['FIXTURE_DOCKER']
os.execv(docker, [docker, 'exec', '-i', container, 'sh', '-lc', *args[8:]])
""", encoding="utf8")
        wrapper.chmod(0o700)

        def invoke(script, container, archive, expected=None):
            compose = str(private / "fixture.yml")
            env = {**os.environ, "PATH": str(private) + os.pathsep + os.environ["PATH"], "CASTLINK_COMPOSE_FILE": compose,
                   "FIXTURE_COMPOSE": compose, "FIXTURE_DATABASE": container, "FIXTURE_DOCKER": docker,
                   "FIXTURE_SOURCE": source, "FIXTURE_TARGET": target}
            env.pop("STUDIOLINK_INSTALLATION_ID", None)
            if expected is not None:
                env["STUDIOLINK_INSTALLATION_ID"] = expected
            arguments = [str(archive)] + (["--confirm-replace"] if script == "postgres-restore.sh" else [])
            return subprocess.run(["bash", str(repo / "scripts" / script), *arguments], cwd=private, env=env,
                                  capture_output=True, text=True)

        for migration in sorted((repo / "infrastructure" / "postgres").glob("[0-9]*.sql")):
            sql(source, migration.read_text())
        for migration in sorted((repo / "infrastructure" / "control-plane").glob("[0-9]*.sql")):
            sql(source, migration.read_text())
        sql(source, f"""INSERT INTO castlink_installations (installation_id) VALUES ('{installation}');
             INSERT INTO castlink_rooms (installation_id, studio_id, name, guest_invite_version) VALUES
             ('{installation}', 'studio-default', 'recovered-room', 'fixture-invite');
             INSERT INTO castlink_caster_slots (installation_id, scope, state) VALUES
             ('{installation}', 'studio-default', '{{"schemaVersion":1,"slots":{{}},"invites":{{}}}}');
             INSERT INTO castlink_guest_admissions (installation_id, scope, state) VALUES
             ('{installation}', 'studio-default', '{{"schemaVersion":1,"sessions":{{}}}}');""")
        sql(target, "CREATE TABLE original_target AS SELECT 'preserve-until-success'::text AS marker")
        good = private / "good.dump"
        result = invoke("postgres-backup.sh", source, good)
        assert result.returncode == 0, result.stderr

        def refused(archive, expected, error, table):
            result = invoke("postgres-restore.sh", target, archive, expected)
            assert result.returncode != 0 and error in result.stderr, result.stderr
            assert sql(target, f"SELECT to_regclass('public.{table}') IS NOT NULL") == "t"
            assert sql(target, "SELECT count(*) FROM pg_database WHERE datname LIKE 'castlink_restore_%'") == "0"

        refused(good, None, "trusted installation UUID", "original_target")
        result = invoke("postgres-restore.sh", target, good, installation)
        assert result.returncode == 0, result.stderr
        assert sql(target, "SELECT name FROM castlink_rooms") == "recovered-room"
        assert sql(target, "SELECT count(*) FROM castlink_caster_slots") == "1"
        assert sql(target, "SELECT count(*) FROM castlink_guest_admissions") == "1"
        assert sql(target, "SELECT to_regclass('public.original_target') IS NULL") == "t"
        assert sql(target, "SELECT count(*) FROM pg_database WHERE datname LIKE 'castlink_previous_%'") == "1"
        sql(target, "CREATE TABLE verified_target AS SELECT 'keep'::text AS marker")

        truncated = private / "truncated.dump"
        truncated.write_bytes(good.read_bytes()[:-100])
        refused(truncated, installation, "end of file", "verified_target")
        (private / "truncated.dump.sha256").write_bytes((private / "good.dump.sha256").read_bytes())
        refused(truncated, installation, "checksum", "verified_target")
        refused(good, foreign, "Expected UUID does not match", "verified_target")
        sql(target, f"INSERT INTO castlink_installations(installation_id) VALUES ('{foreign}')")
        refused(good, installation, "ambiguous installation scope", "verified_target")
        sql(target, f"DELETE FROM castlink_installations WHERE installation_id='{foreign}'")

        incomplete_schemas = [
            ("ALTER TABLE castlink_rooms DROP COLUMN updated_at", "updated_at",
             "ALTER TABLE castlink_rooms ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now()"),
            ("DROP TABLE castlink_server_staff_access", "castlink_server_staff_access",
             (repo / "infrastructure/postgres/005_server_staff_access.sql").read_text()),
            ("ALTER TABLE castlink_control.studios DROP COLUMN owner_access_version", "owner_access_version",
             "ALTER TABLE castlink_control.studios ADD COLUMN owner_access_version text NOT NULL DEFAULT ''"),
        ]
        errors = []
        for change, missing, repair in incomplete_schemas:
            sql(source, change)
            archive = private / f"missing-{missing}.dump"
            result = invoke("postgres-backup.sh", source, archive)
            assert result.returncode == 0, result.stderr
            try:
                refused(archive, installation, missing, "verified_target")
            except AssertionError:
                errors.append(missing)
                sql(target, "CREATE TABLE IF NOT EXISTS verified_target AS SELECT 'keep'::text AS marker")
            sql(source, repair)
        assert not errors, f"incomplete schema activated: {errors}"

        sql(source, "DROP TABLE castlink_caster_slots")
        incomplete = private / "missing-table.dump"
        result = invoke("postgres-backup.sh", source, incomplete)
        assert result.returncode == 0, result.stderr
        refused(incomplete, installation, "castlink_caster_slots", "verified_target")
        assert sql(source, "SELECT name FROM castlink_rooms") == "recovered-room"
        print("PASS: PostgreSQL staged restore, exact installation and schema, preserved target on failure, retained previous database")
    finally:
        for container in started:
            subprocess.run([docker, "rm", "-f", container], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
