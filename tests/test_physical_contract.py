"""Exercise the deploy adapter and real physical router with a synthetic EC2 app."""

from contextlib import ExitStack
from datetime import datetime, timezone
from hashlib import sha256
from importlib import import_module
import os
from pathlib import Path
import runpy
import sys
from types import ModuleType, SimpleNamespace
import unittest
from unittest.mock import patch
from uuid import uuid4

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.testclient import TestClient
from pydantic import BaseModel
from sqlalchemy import Boolean, Column, DateTime, Integer, String, create_engine, select
from sqlalchemy.orm import declarative_base, sessionmaker
from sqlalchemy.pool import StaticPool
from starlette.websockets import WebSocketDisconnect

ROOT = Path(__file__).resolve().parents[1]
OVERLAY = ROOT / "deploy/continuo/backend-overlay"
ADAPTER = runpy.run_path(str(ROOT / "deploy/preparar-acceso-fisico.py"))
Base = declarative_base()


def now():
    return datetime.now(timezone.utc).replace(tzinfo=None)


class Unit(Base):
    __tablename__ = "unit"
    vehicle_id = Column(Integer, primary_key=True)
    owner_id = Column(Integer)
    uso = Column(String, default="PRIVADO")


class Vehicle(Base):
    __tablename__ = "vehicle"
    id_vehiculo = Column(Integer, primary_key=True)
    activo = Column(Boolean, default=True)
    microcontrolador = Column(String, default="ESP8266")


class Device(Base):
    __tablename__ = "device"
    vehicle_id = Column(Integer, primary_key=True)
    token_hash = Column(String)


class Command(Base):
    __tablename__ = "command"
    id_comando = Column(Integer, primary_key=True)
    id_vehiculo = Column(Integer)
    nombre = Column(String)
    codigo = Column(Integer)
    activo = Column(Boolean, default=True)


class Execution(Base):
    __tablename__ = "execution"
    id = Column(String, primary_key=True)
    vehicle_id = Column(Integer)
    session_hash = Column(String)
    command_id = Column(Integer)
    idempotency = Column(String)
    estado = Column(String, default="ACEPTADO")
    creado = Column(DateTime, default=now)
    actualizado = Column(DateTime, default=now)
    reportado = Column(Boolean, default=False)


class State(Base):
    __tablename__ = "state"
    id_vehiculo = Column(Integer, primary_key=True)
    conectado = Column(Boolean)
    id_comando = Column(Integer)
    fecha_actualizacion = Column(DateTime)


class Order(BaseModel):
    id_comando: int
    clave: str


QUEUE = '''def accept_order(vehicle_id, body, person, db, validate_command=command, equivalent_keys=()):
    unit = lock_unit(db, vehicle_id)
    owner(db, person, unit)
    cmd = validate_command(db, vehicle_id, body.id_comando)
    row = Execution(id=str(uuid4()), vehicle_id=vehicle_id, session_hash=person.session_hash,
                    command_id=cmd.id_comando, idempotency=body.clave)
    db.add(row)
    db.commit()
    return dict(id=row.id, estado=row.estado, confirmado=row.reportado)
'''
IDENTITY = '''def identity(user, session, db):
    return {"rol": user.rol, "control_habilitado": False, "unidades_control": []}

def me(req=Depends(current), db=Depends(get_db)):
    user = SimpleNamespace(id=req.user_id, rol=req.role, activo=True)
    return identity(user, None, db)
'''


class PhysicalContractTest(unittest.TestCase):
    def setUp(self):
        stack = self.enterContext(ExitStack())
        engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
        self.addCleanup(engine.dispose)
        Base.metadata.create_all(engine)
        self.db = sessionmaker(engine, expire_on_commit=False)
        stack.enter_context(patch.dict(os.environ, {
            "IOT_WSS_CONTROL_ENABLED": "1", "IOT_SIMULATION_ENABLED": "0",
            "IOT_PHYSICAL_RELEASE_VALIDATED": "1", "IOT_PHYSICAL_MOVEMENT_CODES": "1,2",
            "IOT_WSS_CONTINUOUS_ENABLED": "1", "IOT_WSS_CONTINUOUS_CODES": "2",
            "IOT_WSS_PULSE_CODES": "1",
        }))
        with self.db.begin() as db:
            db.add_all([Unit(vehicle_id=1, owner_id=1), Unit(vehicle_id=2, owner_id=3),
                        Unit(vehicle_id=3, owner_id=2, uso="EXHIBICION"),
                        Vehicle(id_vehiculo=1), Vehicle(id_vehiculo=2), Vehicle(id_vehiculo=3),
                        Device(vehicle_id=1, token_hash=self.digest("fixture-device")),
                        Command(id_comando=90, id_vehiculo=1, nombre="DETENER", codigo=9),
                        Command(id_comando=10, id_vehiculo=1, nombre="AVANZAR", codigo=1),
                        Command(id_comando=20, id_vehiculo=1, nombre="RETROCEDER", codigo=2)])
        self.persons = {
            name: SimpleNamespace(role=role, user_id=identifier, session_hash=name)
            for name, role, identifier in [
                ("admin", "ADMINISTRADOR", 1), ("other-admin", "ADMINISTRADOR", 2),
                ("operator", "USUARIO", 3), ("other-user", "USUARIO", 4),
            ]
        }
        self.devices = {}
        self.history = []

        def module(name, **fields):
            item = ModuleType(name)
            item.__dict__.update(fields)
            sys.modules[name] = item
            return item

        def get_db():
            with self.db() as db:
                yield db

        def resolve(db, cookie):
            if cookie not in self.persons:
                raise HTTPException(401)
            return self.persons[cookie], SimpleNamespace(csrf="fixture-csrf")

        def current(request: Request):
            return resolve(None, request.cookies.get("fixture"))[0]

        def lock_unit(db, identifier):
            unit = db.get(Unit, identifier)
            if unit is None:
                raise HTTPException(403)
            return unit

        def owner(db, person, unit):
            if person.role != "USUARIO" or unit.owner_id != person.user_id or unit.uso != "PRIVADO":
                raise HTTPException(403)

        def pending(db, identifier):
            return list(db.scalars(select(Execution).where(Execution.vehicle_id == identifier,
                                                           Execution.estado.in_(("ACEPTADO", "ENVIADO")))))

        stack.enter_context(patch.dict(sys.modules, {}))
        for name in ("app", "app.access", "app.routers", "app.services", "app.websockets"):
            module(name, __path__=[str(OVERLAY.joinpath(*name.split(".")))])
        module("app.access.models", Command=Command, Device=Device, Execution=Execution,
               Unit=Unit, Vehicle=Vehicle, State=State, now=now)
        module("app.access.db", Session=self.db, get_db=get_db)
        module("app.access.permissions", physical_owner=owner)
        module("app.access.security", COOKIE="fixture", current=current, resolve=resolve, digest=self.digest)
        module("app.routers.websocket", notify_monitor=lambda _: None,
               trusted_origin=lambda socket: socket.headers.get("origin") == "https://testserver")
        module("app.websockets.presence", DEVICE_IDLE_SECONDS=8, PRESENCE_SECONDS=3,
               devices=self.devices, device_is_online=lambda i: bool(self.devices.get(i) and self.devices[i].present))
        queue = module("app.services.simulation", Order=Order, PENDING=("ACEPTADO", "ENVIADO"),
                       pending=pending, resolve_hash=resolve, owner=owner, lock_unit=lock_unit,
                       command=lambda db, vehicle, identifier: db.get(Command, identifier),
                       Execution=Execution, uuid4=uuid4,
                       write_history=lambda db, row, origin: self.history.append((row.id, origin)))
        queue_code = ADAPTER["patch_order_queue"](QUEUE)
        self.assertEqual(ADAPTER["patch_order_queue"](queue_code), queue_code)
        exec(queue_code, queue.__dict__)
        self.router = import_module("app.routers.control_ws")
        self.app = FastAPI()
        self.app.include_router(self.router.router)
        identity_scope = dict(current=current, get_db=get_db, Depends=Depends, SimpleNamespace=SimpleNamespace)
        identity_code = ADAPTER["patch_identity"](IDENTITY)
        self.assertEqual(ADAPTER["patch_identity"](identity_code), identity_code)
        exec(identity_code, identity_scope)
        self.app.get("/api/me")(identity_scope["me"])
        self.client = stack.enter_context(TestClient(self.app, base_url="https://testserver"))

    @staticmethod
    def digest(raw):
        return sha256(raw.encode()).hexdigest()

    @staticmethod
    def headers(account):
        return {"origin": "https://testserver", "cookie": "fixture=" + account}

    def test_role_scope_rest_wss_and_exclusivity(self):
        for account, granted, denied in (("admin", [1], [2]), ("other-admin", [], [1, 3]),
                                         ("operator", [2], [1]), ("other-user", [], [2])):
            with self.subTest(account=account):
                profile = self.client.get("/api/me", headers=self.headers(account)).json()
                mode = self.client.get("/api/control/modo", headers=self.headers(account)).json()
                self.assertEqual(profile["rol"], self.persons[account].role)
                self.assertEqual(profile["unidades_control"], granted)
                self.assertEqual(mode["unidades_control"], granted)
                for identifier in denied:
                    with self.assertRaises(WebSocketDisconnect) as failure:
                        with self.client.websocket_connect(f"/ws/control/{identifier}", headers=self.headers(account)):
                            self.fail("una unidad ajena abrió el canal")
                    self.assertEqual(failure.exception.code, 1008)
                for identifier in granted:
                    with self.client.websocket_connect(f"/ws/control/{identifier}", headers=self.headers(account)) as ws:
                        ws.send_json({"tipo": "estado_control"})
                        self.assertEqual(ws.receive_json()["id_vehiculo"], identifier)
                        with self.assertRaises(WebSocketDisconnect):
                            with self.client.websocket_connect(f"/ws/control/{identifier}", headers=self.headers(account)):
                                self.fail("abrió un segundo panel")
        self.assertEqual(self.client.get("/api/me").status_code, 401)
        self.assertEqual(self.client.get("/api/control/modo").status_code, 401)
        with self.assertRaises(WebSocketDisconnect):
            with self.client.websocket_connect("/ws/control/1", headers={"origin": "https://testserver"}):
                self.fail("abrió un panel anónimo")

    def test_consent_pulse_ack_continuous_and_disconnect(self):
        r = self.router
        link = self.devices[1] = r.DeviceLink(r.monotonic(), registered=True, present=True)
        token = "fixture-device"
        probe = {"tipo": "siguiente", "protocolo": 3, "mapa_fisico": r.PHYSICAL_MAP,
                 "pulsos_ms": {"1": 47, "2": 30}, "continuo": [2], "consentimiento_local": "flash"}

        def poll(**fields):
            return r.handle_device(1, token, link, {**probe, **fields})

        with self.client.websocket_connect("/ws/control/1", headers=self.headers("admin")) as panel:
            def command(kind, **fields):
                panel.send_json({"tipo": kind, "mapa_fisico": r.PHYSICAL_MAP, "csrf": "fixture-csrf", **fields})
                return panel.receive_json()

            def ack(order):
                return r.handle_device(1, token, link, {"tipo": "ack", "id": order["id"],
                    "nonce": order["nonce"], "codigo": order["codigo"], "reposo": True})

            poll()
            self.assertEqual(command("orden", id_comando=10)["status"], 403)
            self.assertEqual(command("operacion_solicitar")["status"], 403)
            accepted = command("detener", clave="fixture-stop")
            self.assertFalse(accepted["confirmado"])
            self.assertEqual(ack(poll())["tipo"], "ack_recibido")
            self.assertTrue(command("estado", id=accepted["id"])["confirmado"])
            self.assertEqual(self.history[-1][1], r.ACK_ORIGIN)
            challenge = command("operacion_solicitar")["challenge"]
            self.assertFalse(command("operacion_estado")["autorizada"])
            poll(sesion_local=True, operation_id=challenge, challenge=challenge)
            auth = command("operacion_estado")["operation_id"]
            self.assertEqual(auth, challenge)
            self.assertEqual(command("orden", id_comando=20, clave="fixture-no-pulse", operation_id=auth)["status"], 403)
            accepted = command("orden", id_comando=10, clave="fixture-pulse", operation_id=auth)
            self.assertFalse(accepted["confirmado"])
            outgoing = poll(sesion_local=True, operation_id=auth)
            self.assertEqual(outgoing["duracion_ms"], 47)
            ack(outgoing)
            self.assertTrue(command("estado", id=accepted["id"])["confirmado"])

            link.event_verified = True
            link.anchor_id = 1
            link.anchor_at = r.monotonic()
            identifier = str(uuid4())
            self.assertEqual(command("movimiento_inicio", id=identifier, id_comando=20,
                                     modalidad="manual", operation_id=auth)["tipo"], "movimiento_iniciado")
            event = r.next_motion_event(1, link)
            self.assertEqual(event["codigo"], 2)
            self.assertGreater(event["vigencia_ms"], 0)
            self.assertLessEqual(event["vigencia_ms"], r.LEASE_MS)
            link.present = False
            self.assertFalse(command("estado_control")["conectado"])
            self.assertEqual(command("movimiento_renovar", id=identifier, operation_id=auth)["status"], 403)
            self.assertEqual(r.next_motion_event(1, link)["tipo"], "fin_movimiento_evento")
            r.revoke_device_operation(1, link)
            link.present = True
            poll()
            self.assertFalse(command("operacion_estado")["autorizada"])
            link.event_loop = SimpleNamespace(call_soon_threadsafe=lambda callback: callback())
            self.assertEqual(command("detener", clave="fixture-emergency-stop")["estado"], "ENVIADO")
            self.assertEqual(r.next_motion_event(1, link)["tipo"], "parada_evento")
            self.assertTrue(link.continuous.ending)

    def test_pulse_is_blocked_without_both_approvals(self):
        r = self.router
        link = self.devices[1] = r.DeviceLink(r.monotonic(), registered=True, present=True, physical_map_ok=True)
        self.assertEqual(r.pulse_limit(1, 1), 0)
        for invalid in (True, -1, 201, "47", 0):
            link.pulse_limits = {"1": invalid}
            self.assertEqual(r.pulse_limit(1, 1), 0)
            self.assertEqual(r.pulse_limit(1, 1, bank=True), 0)
        link.pulse_limits = {"1": 47, "2": 30}
        self.assertEqual(r.pulse_limit(1, 1), 47)
        self.assertEqual(r.pulse_limit(1, 2), 0)
        with patch.dict(os.environ, {"IOT_WSS_PULSE_CODES": ""}):
            self.assertEqual(r.pulse_limit(1, 1), 0)
        link.present = False
        self.assertEqual(r.pulse_limit(1, 1, bank=True), 0)

    def test_assignment_revocation_releases_the_exclusive_panel(self):
        with self.client.websocket_connect("/ws/control/1", headers=self.headers("admin")) as panel:
            with self.db.begin() as db:
                db.get(Unit, 1).owner_id = 3
            panel.send_json({"tipo": "estado_control"})
            with self.assertRaises(WebSocketDisconnect) as denied:
                panel.receive_json()
            self.assertEqual(denied.exception.code, 1008)
        with self.client.websocket_connect("/ws/control/1", headers=self.headers("operator")) as next_panel:
            next_panel.send_json({"tipo": "estado_control"})
            self.assertEqual(next_panel.receive_json()["id_vehiculo"], 1)

    def test_adapter_rejects_a_different_deployed_contract(self):
        with self.assertRaises(ValueError):
            ADAPTER["patch_order_queue"](QUEUE.replace("owner(db, person, unit)", "pass"))
        with self.assertRaises(ValueError):
            ADAPTER["patch_identity"](IDENTITY.replace('return identity(user, None, db)', 'return {}'))
