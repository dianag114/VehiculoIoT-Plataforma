"""Run the deployment preparation and ASGI contract against a private EC2 export.

Usage: python -B tests/verify-recovered-backend.py /path/to/private/exportacion
"""

import argparse
import os
from datetime import timedelta
from pathlib import Path
import shutil
from subprocess import run
import sys
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi.testclient import TestClient
from mysql import connector
import sqlalchemy
from sqlalchemy.pool import StaticPool
from starlette.websockets import WebSocketDisconnect


ROOT = Path(__file__).resolve().parents[1]
OVERLAY = ROOT / "deploy/continuo/backend-overlay"
PREPARE = ROOT / "deploy/preparar-acceso-fisico.py"
ORIGIN = "https://testserver"
ENV = {
    "DB_HOST": "invalid.test", "DB_USER": "fixture", "DB_PASSWORD": "fixture",
    "DB_SSL_CA": "", "API_TOKEN": "fixture", "ALLOWED_ORIGINS": ORIGIN,
    "COOKIE_SECURE": "true", "IOT_WSS_CONTROL_ENABLED": "1",
    "IOT_SIMULATION_ENABLED": "0", "IOT_PHYSICAL_RELEASE_VALIDATED": "1",
    "IOT_PHYSICAL_MOVEMENT_CODES": "1", "IOT_WSS_PULSE_CODES": "1",
    "IOT_WSS_CONTINUOUS_ENABLED": "0", "IOT_WSS_CONTINUOUS_CODES": "",
}


def prepare(source, scratch):
    backend = scratch / "backend"
    for original in (source / "app").rglob("*.py"):
        if original.is_symlink() or original.resolve() != original or not original.is_file():
            raise ValueError(f"Solo se admiten archivos de fuente sin enlaces: {original.name}")
        target = backend / original.relative_to(source)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(original, target)
    staging = scratch / "staging"
    run([sys.executable, "-B", str(PREPARE), str(backend), str(staging)], check=True, cwd=scratch)
    generated = ("app/access/api.py", "app/services/simulation.py")
    overlay = ("app/access/physical_control.py", "app/routers/control_ws.py")
    for inputs, files in ((staging, generated), (OVERLAY, overlay)):
        for relative in files:
            candidate = (inputs / relative).read_bytes()
            compile(candidate, relative, "exec")
            shutil.copyfile(inputs / relative, backend / relative)
    again = scratch / "staging-again"
    run([sys.executable, "-B", str(PREPARE), str(backend), str(again)], check=True, cwd=scratch)
    for relative in generated:
        assert (again / relative).read_bytes() == (backend / relative).read_bytes(), relative
    return backend


def reject_websocket(client, path, headers):
    try:
        with client.websocket_connect(path, headers=headers):
            raise AssertionError("Se abrió un canal sin autorización")
    except WebSocketDisconnect as exc:
        assert exc.code == 1008


def verify(backend):
    engine = sqlalchemy.create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})

    def local_engine(url, **_):
        assert url.get_backend_name() == "mysql"
        return engine

    os.chdir(backend)
    sys.path.insert(0, str(backend))
    try:
        with patch.dict(os.environ, ENV), patch.object(sqlalchemy, "create_engine", local_engine), \
                patch.object(connector, "connect", side_effect=AssertionError("MySQL está aislado")):
            from app.access.db import Base, Session
            from app.access.models import Assignment, Command, Consent, Device, Unit, User, Vehicle, now
            from app.access.security import COOKIE, digest, hash_password
            from app.main import app
            from app.routers.control_ws import PHYSICAL_MAP

            Base.metadata.create_all(engine)
            password = "test-password-for-local-sqlite"
            device_token = "simulated-device-token-0000000000000001"
            with Session.begin() as db:
                db.add_all([
                    User(id=1, email="admin@example.test", nombre="Admin", rol="ADMINISTRADOR",
                         password_hash=hash_password(password)),
                    User(id=2, email="owner@example.test", nombre="Owner", rol="USUARIO",
                         password_hash=hash_password(password)),
                    Vehicle(id_vehiculo=1, nombre="Unidad sintética", microcontrolador="ESP8266"),
                    Unit(vehicle_id=1, owner_id=2, serial="fixture", uso="PRIVADO"),
                    Assignment(vehicle_id=1, user_id=2, actor_id=1),
                    Consent(vehicle_id=1, owner_id=2, admin_id=1, expires=now() + timedelta(minutes=5)),
                    Device(vehicle_id=1, token_hash=digest(device_token)),
                    Command(id_comando=90, id_vehiculo=1, codigo=9, nombre="DETENER"),
                    Command(id_comando=10, id_vehiculo=1, codigo=1, nombre="AVANZAR"),
                ])

            headers = {"origin": ORIGIN}
            with TestClient(app, base_url=ORIGIN) as client:
                assert client.get("/api/me").status_code == 401
                login = client.post("/api/auth/login", headers=headers,
                                    json={"email": "admin@example.test", "password": password})
                assert login.status_code == 200 and login.json()["unidades_control"] == []
                session = client.cookies[COOKIE]
                csrf = login.json()["csrf"]
                assert client.get("/api/control/modo").json()["control_habilitado"] is False
                deny_write = client.put("/api/vehiculos/1", headers={**headers, "x-csrf-token": csrf},
                                        json={"nombre": "Cambio simulado"})
                assert deny_write.status_code == 403 and "escritura" in deny_write.json()["detail"]
                reject_websocket(client, "/ws/control/1", headers)

                # Exercise the existing assignment schema against SQLite only.
                with Session.begin() as db:
                    db.get(Assignment, 1).fin = now()
                    db.get(Unit, 1).owner_id = 1
                    db.add(Assignment(vehicle_id=1, user_id=1, actor_id=1))
                me = client.get("/api/me").json()
                assert me["rol"] == "ADMINISTRADOR" and me["unidades_control"] == [1]
                assert client.get("/api/control/modo").json()["unidades_control"] == [1]
                with TestClient(app, base_url=ORIGIN) as other:
                    assert other.post("/api/auth/login", headers=headers,
                                      json={"email": "owner@example.test", "password": password}).status_code == 200
                    assert other.get("/api/control/modo").json()["unidades_control"] == []
                    reject_websocket(other, "/ws/control/1", headers)

                ws_headers = {**headers, "cookie": f"{COOKIE}={session}"}
                with client.websocket_connect("/ws/control/1", headers=ws_headers) as panel:
                    def request(kind, **fields):
                        panel.send_json({"tipo": kind, "mapa_fisico": PHYSICAL_MAP,
                                         "csrf": csrf, **fields})
                        return panel.receive_json()

                    assert request("estado_control")["conectado"] is False
                    reject_websocket(client, "/ws/control/1", ws_headers)
                    device_headers = {"authorization": f"Bearer {device_token}"}
                    with client.websocket_connect("/ws/dispositivo/1", headers=device_headers) as device:
                        assert device.receive_json()["mapa_fisico"] == PHYSICAL_MAP

                        def poll(**fields):
                            device.send_json({"tipo": "siguiente", "protocolo": 2,
                                              "mapa_fisico": PHYSICAL_MAP, "pulsos_ms": {"1": 47},
                                              "consentimiento_local": "flash", **fields})
                            return device.receive_json()

                        def ack(order):
                            device.send_json({"tipo": "ack", "id": order["id"], "codigo": order["codigo"],
                                              "nonce": order["nonce"], "reposo": True})
                            assert device.receive_json()["tipo"] == "ack_recibido"

                        assert poll()["tipo"] == "sin_orden"
                        assert request("orden", id_comando=10)["status"] == 403
                        stop = request("detener", clave="fixture-stop-key")
                        ack(poll())
                        assert request("estado", id=stop["id"])["confirmado"] is True

                        challenge = request("operacion_solicitar")["challenge"]
                        assert request("operacion_estado")["autorizada"] is False
                        poll(sesion_local=True, operation_id=challenge, challenge=challenge)
                        authorization = request("operacion_estado")["operation_id"]
                        assert authorization == challenge
                        pulse = request("orden", id_comando=10, clave="fixture-pulse-key",
                                        operation_id=authorization)
                        outgoing = poll(sesion_local=True, operation_id=authorization)
                        assert (outgoing["codigo"], outgoing["duracion_ms"]) == (1, 47)
                        ack(outgoing)
                        assert request("estado", id=pulse["id"])["confirmado"] is True

                    with Session.begin() as db:
                        db.get(Unit, 1).owner_id = 2
                    assert client.get("/api/me").json()["unidades_control"] == []
                    panel.send_json({"tipo": "estado_control"})
                    try:
                        panel.receive_json()
                    except WebSocketDisconnect as exc:
                        assert exc.code == 1008
                    else:
                        raise AssertionError("La revocación no cerró el canal")
    finally:
        engine.dispose()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("exported_backend", type=Path)
    source = parser.parse_args().exported_backend.resolve(strict=True)
    if source.is_relative_to(ROOT) or not (source / "app/main.py").is_file():
        parser.error("La exportación debe estar fuera del repositorio y contener app/main.py")
    cwd = Path.cwd()
    with TemporaryDirectory(dir=source.parent, prefix="integracion-") as temp:
        backend = prepare(source, Path(temp))
        try:
            verify(backend)
        finally:
            os.chdir(cwd)
    print("APROBADA exportación real: preparación idempotente, login administrador, asignación, WSS, pulso y revocación")
