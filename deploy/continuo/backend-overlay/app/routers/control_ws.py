"""Órdenes y confirmaciones físicas por WSS. Un worker."""
import asyncio
import hmac
import json
import logging
import os
import secrets
from dataclasses import dataclass, field
from datetime import timedelta
from time import monotonic, time_ns
from threading import RLock
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from starlette.concurrency import run_in_threadpool

from app.access.db import Session, get_db
from app.access.models import Command, Device, Execution, State, Unit, Vehicle, now
from app.access.physical_control import ROLES, physical_owner, physical_unit_ids, physical_wss_enabled as enabled
from app.access.security import COOKIE, current, digest, resolve
from app.routers.websocket import notify_monitor, trusted_origin
from app.services import simulation as orders
from app.routers.physical_catalog import ACCESSORY_CODES, CODES, PHYSICAL_MAP, STORAGE_CODES, logical_catalog_code
from app.websockets.presence import DEVICE_IDLE_SECONDS, PRESENCE_SECONDS, device_is_online, devices

router = APIRouter(tags=["Control WSS"])
PREFIX = "wss-"
BANK_PREFIX = "wss-banco-"
ACK_ORIGIN = "ESP8266_ACK"
CONTINUOUS_CODES = (1, 2, 3, 4, 5, 6, 10, 11)
CONTINUOUS_PREFIX = 'wss-continuo-'
INTENT_SECONDS = 0.9
LEASE_MS = 850
MAX_MOTION_IN_FLIGHT = 2
CONTINUOUS_STATES = ('CONTINUO_PENDIENTE', 'CONTINUO_ACTIVO')
continuity_lock = RLock()
MODALITIES = ("manual", "vision", "sensor", "voice", "demo")


def history_origin(idempotency):
    _, _, modality = idempotency.partition(":")
    return ACK_ORIGIN + ":" + modality if modality in MODALITIES else ACK_ORIGIN
BANK_VEHICLE = 1
BANK_STOP_TTL = timedelta(seconds=15)
ORDER_TTL = timedelta(seconds=3)
SLOW_POLL_SECONDS = 1.0
OPERATION_LEASE_SECONDS = 5.0
control_links = {}
logger = logging.getLogger(__name__)
timing_log = logging.getLogger("uvicorn.error")


@dataclass
class ControlLink:
    stop_id: str | None = None
    movement_id: str | None = None
    operation_id: str | None = None
    operation_until: float = 0.0
    challenge: str | None = None
    challenge_until: float = 0.0
    device_connection_id: str | None = None


@dataclass
class ContinuousMovement:
    id: str
    nonce: str
    code: int
    panel: ControlLink
    until: float
    sequence: int = 0
    ending: bool = False
    acknowledged: int = 0
    pending_event: bool = True
    end_sent: bool = False
    finished_ack: bool = False
    sent_at: dict[int, float] = field(default_factory=dict)


@dataclass
class DeviceLink:
    last_seen: float
    order_id: str | None = None
    nonce: str | None = None
    registered: bool = False
    present: bool = False
    confirmed_stop_id: str | None = None
    bank_panel: ControlLink | None = None
    normal_panel: ControlLink | None = None
    operation_capable: bool = False
    physical_map_ok: bool = False
    accessory_codes: tuple = ()
    local_consent: str | None = None
    connection_id: str = field(
        default_factory=lambda: secrets.token_hex(16)
    )
    local_operation_id: str | None = None
    local_operation_until: float = 0.0
    continuous_codes: tuple = ()
    pulse_limits: dict = field(default_factory=dict)
    continuous: ContinuousMovement | None = None
    event_capable: bool = False
    event_verified: bool = False
    event_probe: str | None = None
    event_probe_at: float = 0.0
    trace_probes: int = 0
    trace_pending: str | None = None
    send_lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    event_loop: asyncio.AbstractEventLoop | None = None
    event_ready: asyncio.Event = field(default_factory=asyncio.Event)
    stop_requested: bool = False
    stop_event: tuple[str, str] | None = None
    stop_event_pending: bool = False
    anchor_id: int = 0
    anchor_at: float = 0.0


def physical_release_validated():
    return os.getenv("IOT_PHYSICAL_RELEASE_VALIDATED") == "1"


def physical_movement_codes():
    if not physical_release_validated():
        return ()
    configured = {value.strip() for value in os.getenv("IOT_PHYSICAL_MOVEMENT_CODES", "").split(",")}
    if not configured <= {str(code) for code in CONTINUOUS_CODES + ACCESSORY_CODES}:
        return ()
    return tuple(code for code in CONTINUOUS_CODES + ACCESSORY_CODES if str(code) in configured)


def physical_codes_for(vehicle_id):
    link = devices.get(vehicle_id)
    if vehicle_id != BANK_VEHICLE or not link or not link.physical_map_ok or not device_is_online(vehicle_id):
        return ()
    return tuple(code for code in physical_movement_codes()
                 if code not in ACCESSORY_CODES or code in link.accessory_codes)


@router.get("/api/control/modo")
def control_mode(person=Depends(current), db=Depends(get_db)):
    if not enabled() or person.role not in ROLES:
        raise HTTPException(404, "Control WSS no disponible")
    units = physical_unit_ids(db, person)
    return {"modo": "wss", "parada_habilitada": bool(units),
            "control_habilitado": bool(units), "unidades_control": units,
            "movimiento_habilitado": physical_release_validated(),
            "mapa_fisico": PHYSICAL_MAP,
            "movimientos_fisicos": list(physical_codes_for(BANK_VEHICLE)) if BANK_VEHICLE in units else [],
            "pulsos_fisicos": list(pulse_codes_for(BANK_VEHICLE)) if BANK_VEHICLE in units else [],
            "continuo_configurado": os.getenv("IOT_WSS_CONTINUOUS_ENABLED") == "1",
            "movimientos_continuos_configurados": list(configured_continuous_codes()) if BANK_VEHICLE in units else [],
            "movimientos_continuos": list(continuous_codes(devices.get(BANK_VEHICLE))) if BANK_VEHICLE in units else [],
            "banco_vehiculo": BANK_VEHICLE if BANK_VEHICLE in units and not physical_release_validated() else None}


def device_control_status(vehicle_id, panel):
    link = devices.get(vehicle_id)
    authenticated = bool(link and link.registered)
    online = authenticated and device_is_online(vehicle_id)
    compatible = bool(online and link.physical_map_ok)
    bank = vehicle_id == BANK_VEHICLE and not physical_release_validated()
    return {
        "tipo": "estado_control",
        "id_vehiculo": vehicle_id,
        "autenticado": authenticated,
        "conectado": online,
        "mapa_compatible": compatible,
        "banco_configurado": bank,
        "banco_disponible": bank and compatible,
        "liberacion_normal": physical_release_validated(),
        "operacion_autorizada": operation_authorized(vehicle_id, panel),
        "movimientos_fisicos": list(physical_codes_for(vehicle_id)),
        "pulsos_fisicos": list(pulse_codes_for(vehicle_id)),
        "pulsos_banco": list(pulse_codes_for(vehicle_id, bank=True)) if bank else [],
        "accesorios_dispositivo": list(link.accessory_codes) if compatible else [],
        "continuo_configurado": os.getenv("IOT_WSS_CONTINUOUS_ENABLED") == "1",
        "movimientos_continuos_configurados": list(configured_continuous_codes()),
        "movimientos_continuos": list(continuous_codes(link)) if compatible else [],
    }


def catalog_command(db, vehicle_id, command_id):
    cmd = db.get(Command, command_id)
    if (not cmd or cmd.id_vehiculo != vehicle_id or not cmd.activo
            or logical_catalog_code(cmd.codigo, cmd.nombre) is None):
        raise HTTPException(422, "Comando físico no autorizado")
    return cmd


def physical_command(db, vehicle_id, command_id):
    cmd = catalog_command(db, vehicle_id, command_id)
    code = logical_catalog_code(cmd.codigo, cmd.nombre)
    if code != 9 and code not in physical_codes_for(vehicle_id):
        raise HTTPException(403, "Este canal está pendiente de validación física")
    return cmd


def pulse_codes_for(vehicle_id, bank=False):
    if bank:
        return tuple(code for code in CONTINUOUS_CODES if pulse_limit(vehicle_id, code, bank=True))
    return tuple(code for code in CONTINUOUS_CODES if pulse_limit(vehicle_id, code))


def pulse_limit(vehicle_id, code, bank=False):
    link = devices.get(vehicle_id)
    if (vehicle_id != BANK_VEHICLE or not link or not link.registered or not link.physical_map_ok
            or not device_is_online(vehicle_id) or code not in CONTINUOUS_CODES):
        return 0
    if not bank:
        configured = {value.strip() for value in os.getenv("IOT_WSS_PULSE_CODES", "").split(",")}
        if (not configured <= {str(item) for item in CONTINUOUS_CODES}
                or str(code) not in configured or code not in physical_movement_codes()):
            return 0
    limit = link.pulse_limits.get(str(code))
    return limit if type(limit) is int and 0 < limit <= 200 else 0


def pulse_command(db, vehicle_id, command_id):
    cmd = physical_command(db, vehicle_id, command_id)
    code = logical_catalog_code(cmd.codigo, cmd.nombre)
    if code in CONTINUOUS_CODES and not pulse_limit(vehicle_id, code):
        raise HTTPException(403, "Pulso ordinario sin límite físico validado")
    return cmd


def bank_command(db, vehicle_id, command_id):
    cmd = catalog_command(db, vehicle_id, command_id)
    if physical_release_validated() or not pulse_limit(vehicle_id, logical_catalog_code(cmd.codigo, cmd.nombre), bank=True):
        raise HTTPException(403, "Pulso de banco no autorizado")
    return cmd


def authorize_bank_stop(db, vehicle_id, person, panel, link):
    if (panel is None or control_links.get(vehicle_id) is not panel or link is None
            or not panel.stop_id or panel.stop_id != link.confirmed_stop_id
            or not device_is_online(vehicle_id)):
        raise HTTPException(409, "Se requiere una parada confirmada en este canal")
    stop = db.get(Execution, panel.stop_id, with_for_update=True)
    if (not stop or stop.vehicle_id != vehicle_id or stop.session_hash != person.session_hash
            or stop.estado != "CONFIRMADO" or not stop.reportado
            or not stop.idempotency.startswith(PREFIX)
            or stop.actualizado + BANK_STOP_TTL <= now()
            or catalog_command(db, vehicle_id, stop.command_id).codigo != 9):
        raise HTTPException(409, "La parada ya no autoriza un pulso de banco")
    return stop.id


def authenticate_device(db, vehicle_id, token):
    record = db.get(Device, vehicle_id)
    vehicle = db.get(Vehicle, vehicle_id)
    if not record or not vehicle or not vehicle.activo or not token or not hmac.compare_digest(record.token_hash, digest(token)):
        raise HTTPException(401, "Dispositivo no autorizado")


def poll_has_pending(db, vehicle_id, token):
    pending = select(Execution.id).where(
        Execution.vehicle_id == vehicle_id, Execution.estado.in_(orders.PENDING)
    ).exists()
    row = db.execute(
        select(Device.token_hash, Vehicle.activo, Unit.vehicle_id, pending)
        .select_from(Device)
        .join(Vehicle, Vehicle.id_vehiculo == Device.vehicle_id)
        .outerjoin(Unit, Unit.vehicle_id == Device.vehicle_id)
        .where(Device.vehicle_id == vehicle_id)
    ).one_or_none()
    if not row or not row[1] or not token or not hmac.compare_digest(row[0], digest(token)):
        raise HTTPException(401, "Dispositivo no autorizado")
    if row[2] is None:
        raise HTTPException(403, "Unidad no autorizada")
    return row[3]


def expire_physical_order(row, timestamp):
    if row.creado + ORDER_TTL > timestamp:
        return False
    row.estado = "SIN_CONFIRMACION"
    row.actualizado = timestamp
    return True


def set_vehicle_state(db, vehicle_id, connected, command_id=None):
    state = db.scalar(select(State).where(State.id_vehiculo == vehicle_id).with_for_update())
    if state is None:
        state = State(id_vehiculo=vehicle_id)
        db.add(state)
    state.conectado = connected
    state.fecha_actualizacion = now()
    if command_id is not None:
        state.id_comando = command_id


def record_presence(vehicle_id, connected):
    with Session() as db:
        orders.lock_unit(db, vehicle_id)
        set_vehicle_state(db, vehicle_id, connected)
        db.commit()


def view(row, state=None):
    return {"tipo": "estado", "id": row["id"], "estado": state or row["estado"],
            "confirmado": row["confirmado"]}


def configured_continuous_codes():
    if os.getenv("IOT_WSS_CONTINUOUS_ENABLED") != "1" or not physical_release_validated():
        return ()
    configured = {code.strip() for code in os.getenv("IOT_WSS_CONTINUOUS_CODES", "").split(",")}
    if not configured <= {str(code) for code in CONTINUOUS_CODES}:
        return ()
    return tuple(code for code in physical_movement_codes() if code in CONTINUOUS_CODES and str(code) in configured)


def continuous_codes(link):
    if (not link
            or link is not devices.get(BANK_VEHICLE)
            or not link.registered
            or not link.physical_map_ok
            or not device_is_online(BANK_VEHICLE)
            or (link.event_capable and (not link.event_verified or not link.anchor_id))):
        return ()
    return tuple(code for code in configured_continuous_codes() if code in link.continuous_codes)


def register_continuous_intent(db, vehicle_id, person, panel, message):
    op = message["tipo"]
    link = devices.get(vehicle_id)
    with continuity_lock:
        if link and op == "movimiento_inicio":
            cancel_unsent_motion_event(db, vehicle_id, link)
        movement = link.continuous if link else None
        if op == "movimiento_fin":
            if movement and movement.panel is panel and message.get("id") == movement.id:
                movement.ending = True
                if movement.sequence == 0:
                    close_continuous(db, vehicle_id, link, not_started=True)
                    return {"tipo": "movimiento_fin", "id": movement.id, "sin_inicio": True}
            return {"tipo": "movimiento_fin"}
        received = message.get("operation_id")
        if (not operation_authorized(vehicle_id, panel) or not isinstance(received, str)
                or not hmac.compare_digest(panel.operation_id, received) or vehicle_id != 1):
            raise HTTPException(403, "Movimiento continuo sin ARM SESSION vigente")
        if op == "movimiento_renovar":
            if (not movement or movement.panel is not panel or movement.id != message.get("id")
                    or movement.ending or monotonic() >= movement.until
                    or movement.code not in continuous_codes(link)):
                raise HTTPException(409, "Movimiento continuo caducado")
            renewed = monotonic()
            timing_log.info("Traccion renovacion id=%s intervalo_ms=%.0f",
                            movement.id, (renewed - (movement.until - INTENT_SECONDS)) * 1000)
            movement.until = renewed + INTENT_SECONDS
            movement.pending_event = True
            return {"tipo": "movimiento_renovado", "id": movement.id}

        command_id = message.get("id_comando")
        if type(command_id) is not int:
            raise HTTPException(422, "Comando físico no válido")
        command = physical_command(db, vehicle_id, command_id)
        code = logical_catalog_code(command.codigo, command.nombre)
        modality = message.get("modalidad")
        if code not in continuous_codes(link) or modality not in MODALITIES:
            raise HTTPException(422, "Movimiento continuo no disponible")
        if movement or orders.pending(db, vehicle_id):
            raise HTTPException(409, "Espera la confirmación de reposo")
        identifier = message.get("id")
        try:
            if not isinstance(identifier, str) or str(UUID(identifier, version=4)) != identifier:
                raise ValueError()
        except ValueError:
            raise HTTPException(422, "Identificador de movimiento no válido") from None
        if db.get(Execution, identifier):
            raise HTTPException(409, "Identificador de movimiento ya utilizado")
        db.add(Execution(id=identifier, vehicle_id=vehicle_id, command_id=command.id_comando,
                         session_hash=person.session_hash, estado=CONTINUOUS_STATES[0],
                         idempotency=CONTINUOUS_PREFIX + identifier + ":" + modality))
        db.commit()
        link.continuous = ContinuousMovement(identifier, secrets.token_hex(16), code,
                                             panel, monotonic() + INTENT_SECONDS)
        return {"tipo": "movimiento_iniciado", "id": identifier}


def close_continuous(db, vehicle_id, link, confirmed=False, not_started=False):
    movement = link.continuous
    if not movement:
        return
    row = db.get(Execution, movement.id)
    if row and row.estado in CONTINUOUS_STATES:
        if not_started:
            row.estado = "CONTINUO_CANCELADO"
        elif confirmed and row.reportado:
            row.estado = "CONTINUO_FINALIZADO"
        else:
            row.estado = "CONTINUO_INTERRUMPIDO"
        row.actualizado = now()
        if confirmed:
            set_vehicle_state(db, vehicle_id, True)
        db.commit()
    link.continuous = None


def continuous_poll(db, vehicle_id, link, message, legacy_pending):
    with continuity_lock:
        declared = message.get("continuo")
        reported_codes = {code for code in declared if type(code) is int} if isinstance(declared, list) else set()
        link.continuous_codes = tuple(code for code in CONTINUOUS_CODES if code in reported_codes)
        if link.event_capable:
            return None
        move = link.continuous
        if not move:
            return None
        if (move.ending and message.get("fin_id") == move.id and message.get("fin_nonce") == move.nonce
                and type(message.get("fin_secuencia")) is int and message["fin_secuencia"] == move.sequence):
            close_continuous(db, vehicle_id, link, confirmed=True)
            return None
        if legacy_pending:
            move.ending = True
            return None
        reported = (
            message.get("movimiento_id") == move.id and message.get("movimiento_nonce") == move.nonce
            and type(message.get("movimiento_secuencia")) is int
            and message["movimiento_secuencia"] == move.sequence and move.sequence > 0
        )
        if reported:
            row = db.get(Execution, move.id)
            if row and row.estado == CONTINUOUS_STATES[0]:
                timestamp = now()
                row.estado, row.creado, row.actualizado, row.reportado = CONTINUOUS_STATES[1], timestamp, timestamp, True
                set_vehicle_state(db, vehicle_id, True, row.command_id)
                db.commit()
        timestamp = monotonic()
        if (move.ending or timestamp >= move.until or not operation_authorized(vehicle_id, move.panel)
                or move.code not in continuous_codes(link)):
            move.ending = True
            if reported:
                return {"tipo": "fin_movimiento", "id": move.id, "nonce": move.nonce}
            close_continuous(db, vehicle_id, link)
            return None
        if move.sequence and not reported:
            close_continuous(db, vehicle_id, link)
            return None
        duration = min(LEASE_MS, int((min(move.until, move.panel.operation_until,
                                          link.local_operation_until) - timestamp) * 1000))
        if duration <= 0:
            move.ending = True
            return None
        move.sequence += 1
        return {"tipo": "movimiento_continuo", "id": move.id, "nonce": move.nonce,
                "codigo": move.code, "secuencia": move.sequence, "vigencia_ms": duration,
                "operation_id": move.panel.operation_id,
                "operacion_ms": max(duration, min(5000, int((move.panel.operation_until - timestamp) * 1000)))}


def next_motion_event(vehicle_id, link):
    with continuity_lock:
        if devices.get(vehicle_id) is not link or not link.event_capable:
            return None
        if link.stop_requested:
            link.stop_requested = False
            if link.continuous:
                link.continuous.ending = True
                link.continuous.end_sent = True
            return {"tipo": "parada_evento"}
        if link.stop_event_pending and link.stop_event:
            link.stop_event_pending = False
            return {"tipo": "parada_evento", "id": link.stop_event[0], "nonce": link.stop_event[1]}
        if not link.event_verified:
            if link.event_probe is None or monotonic() - link.event_probe_at >= 2:
                link.event_probe = secrets.token_hex(16)
                link.event_probe_at = monotonic()
                return {"tipo": "latido_evento", "id": link.event_probe}
            return None
        move = link.continuous
        if not move:
            return None
        timestamp = monotonic()
        if (move.ending or timestamp >= move.until or not operation_authorized(vehicle_id, move.panel)
                or move.code not in continuous_codes(link)):
            move.ending = True
            if move.sequence and not move.end_sent:
                move.end_sent = True
                return {"tipo": "fin_movimiento_evento", "id": move.id, "nonce": move.nonce,
                        "secuencia": move.sequence}
            return None
        if not move.pending_event or move.sequence - move.acknowledged >= MAX_MOTION_IN_FLIGHT:
            return None
        authorization = min(move.panel.operation_until, link.local_operation_until)
        duration = min(LEASE_MS, int((min(move.until, authorization) - timestamp) * 1000))
        anchor_age = int((timestamp - link.anchor_at) * 1000)
        if duration <= 0 or not link.anchor_id or not 0 <= anchor_age < 1200:
            return None
        move.pending_event = False
        move.sequence += 1
        move.sent_at[move.sequence] = timestamp
        timing_log.info("Traccion envio id=%s codigo=%d secuencia=%d vigencia_ms=%d referencia_ms=%d",
                        move.id, move.code, move.sequence, duration, anchor_age)
        return {"tipo": "movimiento_evento", "id": move.id, "nonce": move.nonce,
                "codigo": move.code, "secuencia": move.sequence, "vigencia_ms": duration,
                "referencia": link.anchor_id, "plazo_ms": anchor_age + duration,
                "operation_id": move.panel.operation_id,
                "operacion_ms": min(5000, int((authorization - timestamp) * 1000))}


def acknowledge_motion_event(vehicle_id, link, message):
    with continuity_lock:
        move = link.continuous
        cutoff = message["tipo"] == "movimiento_fin_ack" and message.get("corte_local") is True
        sequence = message.get("secuencia")
        if (not link.event_capable or not move or not move.sequence
                or message.get("id") != move.id or message.get("nonce") != move.nonce
                or type(sequence) is not int or not 0 < sequence <= move.sequence):
            return None
        finishing = message["tipo"] == "movimiento_fin_ack"
        if finishing:
            if (not cutoff and (not move.ending or sequence != move.sequence)) or move.finished_ack:
                return None
            if cutoff and sequence < max(move.acknowledged, move.sequence - MAX_MOTION_IN_FLIGHT):
                return None
            move.finished_ack = True
            move.ending = True
            move.end_sent = True
            timing_log.info("Traccion fin id=%s secuencia=%d motivo=%s", move.id, sequence,
                            "Timer1" if cutoff else "reposo_solicitado")
            if cutoff:
                revoke_device_operation(vehicle_id, link)
                return move, finishing, cutoff
        if not finishing:
            if sequence <= move.acknowledged:
                return None
            first_ack = move.acknowledged == 0
            move.acknowledged = sequence
            sent = move.sent_at.get(sequence, monotonic())
            move.sent_at = {number: when for number, when in move.sent_at.items() if number > sequence}
            timing_log.info("Traccion ack id=%s secuencia=%d demora_ms=%.0f",
                            move.id, sequence, (monotonic() - sent) * 1000)
            if not first_ack:
                return None
        return move, finishing


def persist_motion_event(vehicle_id, link, move, finishing, cutoff=False):
    with Session() as db:
        row = db.get(Execution, move.id, with_for_update=True)
        changed = bool(row and (row.estado in CONTINUOUS_STATES if finishing else row.estado == CONTINUOUS_STATES[0]))
        if changed:
            timestamp = now()
            if finishing:
                row.estado = "CONTINUO_FINALIZADO" if row.reportado and not cutoff else "CONTINUO_INTERRUMPIDO"
            else:
                row.estado, row.creado, row.reportado = CONTINUOUS_STATES[1], timestamp, True
            row.actualizado = timestamp
            set_vehicle_state(db, vehicle_id, True, None if finishing else row.command_id)
            db.commit()
    if finishing:
        with continuity_lock:
            if link.continuous is move:
                link.continuous = None
    return changed


def cancel_unsent_motion_event(db, vehicle_id, link):
    with continuity_lock:
        move = link.continuous
        if move and move.sequence == 0 and (
            move.ending or monotonic() >= move.until or not operation_authorized(vehicle_id, move.panel)
        ):
            close_continuous(db, vehicle_id, link, not_started=True)


async def send_device_events(websocket, vehicle_id, link):
    while True:
        await link.event_ready.wait()
        link.event_ready.clear()
        waiting_at = monotonic()
        async with link.send_lock:
            acquired_at = monotonic()
            event = next_motion_event(vehicle_id, link)
            if (not event and link.event_verified and link.trace_probes
                    and not link.continuous and monotonic() - link.event_probe_at >= 2):
                link.trace_probes -= 1
                link.trace_pending = secrets.token_hex(16)
                link.event_probe_at = monotonic()
                event = {"tipo": "latido_evento", "id": link.trace_pending, "traza": True,
                         "aws_ms": time_ns() // 1_000_000}
            if event:
                sending_at = monotonic()
                await websocket.send_json(event)
                if event.get("traza") or event["tipo"] in ("movimiento_evento", "fin_movimiento_evento"):
                    timing_log.info("WSS envio tipo=%s id=%s sec=%s lock_ms=%.1f send_json_ms=%.1f",
                                    event["tipo"], event["id"][:8], event.get("secuencia", 0),
                                    (acquired_at - waiting_at) * 1000, (monotonic() - sending_at) * 1000)
        if link.stop_event_pending:
            link.event_ready.set()


async def persist_device_events(vehicle_id, link, acknowledgments):
    while True:
        record = await acknowledgments.get()
        try:
            handler = persist_stop_event if len(record) == 1 else persist_motion_event
            if await run_in_threadpool(handler, vehicle_id, link, *record):
                notify_monitor(vehicle_id)
        finally:
            acknowledgments.task_done()


def persist_stop_event(vehicle_id, link, event):
    identifier, _ = event
    with Session() as db:
        orders.lock_unit(db, vehicle_id)
        row = db.get(Execution, identifier, with_for_update=True)
        if not row or row.vehicle_id != vehicle_id or row.estado != "ENVIADO":
            return False
        cmd = physical_command(db, vehicle_id, row.command_id)
        if logical_catalog_code(cmd.codigo, cmd.nombre) != 9 or expire_physical_order(row, now()):
            db.commit()
            return False
        orders.write_history(db, row, history_origin(row.idempotency))
        set_vehicle_state(db, vehicle_id, True, row.command_id)
        row.estado, row.reportado, row.actualizado = "CONFIRMADO", True, now()
        db.commit()
        link.confirmed_stop_id = identifier
        return True


class PanelAccessDenied(HTTPException):
    pass


def handle_panel(vehicle_id, cookie, message, panel=None):
    with Session() as db:
        op = message.get("tipo") if message is not None else None
        try:
            person, session = resolve(db, cookie)
            if op in ("movimiento_renovar", "movimiento_fin", "operacion_renovar", "estado_control"):
                unit = db.get(Unit, vehicle_id)
                if unit is None:
                    raise HTTPException(403, "Unidad no autorizada")
            else:
                unit = orders.lock_unit(db, vehicle_id)
            physical_owner(db, person, unit)
        except HTTPException as error:
            raise PanelAccessDenied(error.status_code, error.detail) from error
        if message is None:
            return None
        if op in {"catalogo", "orden", "banco_pulso", "movimiento_inicio", "movimiento_renovar"} and message.get("mapa_fisico") != PHYSICAL_MAP:
            raise HTTPException(409, "Actualiza el panel al mapa físico de la excavadora")
        if op == "estado_control":
            return device_control_status(vehicle_id, panel)
        if op == "catalogo":
            rows = db.scalars(select(Command).where(
                Command.id_vehiculo == vehicle_id, Command.activo == True,
                Command.codigo.in_(tuple(STORAGE_CODES.values()))).order_by(Command.codigo))
            return {"tipo": "catalogo", "mapa_fisico": PHYSICAL_MAP, "comandos": [
                {"id_comando": cmd.id_comando, "codigo_catalogo": cmd.codigo, "codigo": code, "nombre": CODES[code][0]}
                for cmd in rows if (code := logical_catalog_code(cmd.codigo, cmd.nombre)) is not None
            ]}
        if op in {
            "operacion_solicitar",
            "operacion_estado",
            "operacion_renovar",
            "operacion_revocar",
        }:
            csrf = message.get("csrf")

            if not isinstance(csrf, str) or not hmac.compare_digest(
                    csrf, session.csrf):
                raise HTTPException(403, "CSRF invalido")

            if panel is None or control_links.get(vehicle_id) is not panel:
                raise HTTPException(403, "Canal de control inactivo")

            if op == "operacion_revocar":
                revoke_operation(panel)
                panel.movement_id = None
                return {"tipo": "operacion_revocada"}

            if op == "operacion_solicitar":
                return request_operation(vehicle_id, panel)

            if op == "operacion_estado":
                authorized = operation_authorized(vehicle_id, panel)
                return {
                    "tipo": "operacion_estado",
                    "autorizada": authorized,
                    "operation_id": panel.operation_id if authorized else None,
                }

            if op == "operacion_renovar":
                token = renew_operation(
                    vehicle_id, panel, message.get("operation_id")
                )
                return {
                    "tipo": "operacion_renovada",
                    "operation_id": token,
                    "caducidad_ms": 5000,
                }

        if op in {"movimiento_inicio", "movimiento_renovar", "movimiento_fin"}:
            csrf = message.get("csrf")
            if (panel is None or control_links.get(vehicle_id) is not panel or not isinstance(csrf, str)
                    or not hmac.compare_digest(csrf, session.csrf)):
                raise HTTPException(403, "Canal inactivo o CSRF inválido")
            return register_continuous_intent(db, vehicle_id, person, panel, message)

        if op in {"orden", "detener", "banco_pulso"}:
            csrf = message.get("csrf")
            if not isinstance(csrf, str) or not hmac.compare_digest(csrf, session.csrf):
                raise HTTPException(403, "CSRF inválido")
            if not device_is_online(vehicle_id):
                raise HTTPException(409, "ESP8266 desconectado")
            link = devices.get(vehicle_id)
            with continuity_lock:
                if op == "detener" and link and link.event_capable and link.event_loop:
                    link.stop_requested = True
                    link.event_loop.call_soon_threadsafe(link.event_ready.set)
                if link and link.continuous:
                    if op != "detener":
                        raise HTTPException(409, "Hay un movimiento continuo activo")
                    link.continuous.ending = True
            if op == "banco_pulso":
                code = message.get("codigo")
                if (vehicle_id != BANK_VEHICLE or physical_release_validated()
                        or type(code) is not int or code not in CONTINUOUS_CODES
                        or message.get("armado_local") is not True):
                    raise HTTPException(403, "Se requiere un pulso de banco y ARM ONE local")
                stop_id = authorize_bank_stop(db, vehicle_id, person, panel, devices.get(vehicle_id))
                if message.get("parada_id") != stop_id:
                    raise HTTPException(409, "La parada seleccionada ya no es la vigente")
                candidates = db.scalars(select(Command).where(
                    Command.id_vehiculo == vehicle_id, Command.activo.is_(True),
                    Command.codigo == STORAGE_CODES[code], Command.nombre.in_(CODES[code])
                ).limit(2)).all()
                if len(candidates) != 1:
                    raise HTTPException(409, "Comando de banco no disponible o ambiguo")
                body = orders.Order(id_comando=candidates[0].id_comando, clave=BANK_PREFIX + stop_id)
                result = orders.accept_order(vehicle_id, body, person, db, validate_command=bank_command,
                                             validate_owner=physical_owner)
                return view(result)
            if op == "orden":
                operation_id = message.get("operation_id")
                if (not operation_authorized(vehicle_id, panel)
                        or not isinstance(operation_id, str)
                        or not hmac.compare_digest(panel.operation_id, operation_id)):
                    raise HTTPException(403, "Sesion de operacion no autorizada o vencida")

            command_id = message.get("id_comando")
            if op == "detener":
                stops = db.scalars(select(Command.id_comando).where(
                    Command.id_vehiculo == vehicle_id, Command.activo.is_(True),
                    Command.codigo == 9, Command.nombre == "DETENER"
                ).limit(2)).all()
                if len(stops) != 1:
                    raise HTTPException(409, "Parada no disponible en el catálogo de esta unidad")
                command_id = stops[0]
            try:
                body = orders.Order.model_validate({
                    "id_comando": command_id, "clave": message.get("clave"),
                })
            except ValidationError:
                raise HTTPException(422, "Orden inválida") from None
            modality = message.get("modalidad")
            if modality is not None and modality not in MODALITIES:
                raise HTTPException(422, "Modalidad de control no válida")
            base_key = PREFIX + digest(body.clave)
            variants = (base_key, *(base_key + ":" + name for name in MODALITIES))
            key = base_key if modality is None else base_key + ":" + modality
            result = orders.accept_order(
                vehicle_id, body.model_copy(update={"clave": key}), person, db,
                validate_command=pulse_command, equivalent_keys=tuple(k for k in variants if k != key),
                validate_owner=physical_owner,
            )
            if panel is not None:
                if op == "detener":
                    revoke_operation(panel)
                    panel.stop_id = result["id"]
                    panel.movement_id = None
                    if link and link.event_capable and link.anchor_id and result["estado"] == "ACEPTADO":
                        orders.lock_unit(db, vehicle_id)
                        row = db.get(Execution, result["id"], with_for_update=True)
                        if row and row.estado == "ACEPTADO" and not expire_physical_order(row, now()):
                            row.estado, row.actualizado = "ENVIADO", now()
                            db.commit()
                            with continuity_lock:
                                link.stop_event = (row.id, secrets.token_hex(16))
                                link.stop_event_pending = True
                            return view(result, state="ENVIADO")
                elif result["estado"] in orders.PENDING:
                    panel.movement_id = result["id"]
            return view(result)
        if op == "estado":
            key = message.get("id")
            row = db.get(Execution, key, with_for_update=True) if isinstance(key, str) and len(key) == 36 else None
            if (not row or row.vehicle_id != vehicle_id or row.session_hash != person.session_hash
                    or not row.idempotency.startswith(PREFIX)):
                raise HTTPException(404, "Orden no disponible")
            if row.estado in orders.PENDING:
                expire_physical_order(row, now())
            db.commit()
            response = {"tipo": "estado", "id": row.id, "estado": row.estado, "confirmado": bool(row.reportado)}
            if response["estado"] == "CONFIRMADO" and response["confirmado"]:
                response["latencia_orden_ack_ms"] = round((row.actualizado - row.creado).total_seconds() * 1000)
            return response
        raise HTTPException(422, "Mensaje no admitido")


def handle_device(vehicle_id, token, link, message):
    with Session() as db:
        polling = message is not None and message.get("tipo") == "siguiente"
        if polling:
            has_pending = poll_has_pending(db, vehicle_id, token)
            link.physical_map_ok = message.get("mapa_fisico") == PHYSICAL_MAP
            declared_pulses = message.get("pulsos_ms")
            link.pulse_limits = declared_pulses if link.physical_map_ok and isinstance(declared_pulses, dict) else {}
            accessories = message.get("accesorios")
            link.accessory_codes = tuple(code for code in ACCESSORY_CODES if code in accessories
                                         ) if link.physical_map_ok and isinstance(accessories, list) else ()
            protocol = message.get("protocolo")
            link.operation_capable = link.physical_map_ok and type(protocol) is int and protocol in (2, 3)
            link.local_consent = "flash" if message.get("consentimiento_local") == "flash" else None
            link.event_capable = type(protocol) is int and protocol == 3
            cancel_unsent_motion_event(db, vehicle_id, link)

            if not link.operation_capable:
                revoke_device_operation(vehicle_id, link)
            else:
                confirm_device_operation(vehicle_id, link, message)

            response = continuous_poll(db, vehicle_id, link, message, has_pending)
            if response:
                return response

            # Si se crea una orden en paralelo, la encontrará el siguiente sondeo.
            if not has_pending:
                if (
                    link.registered
                    and link.operation_capable
                ):
                    offer = prepare_operation_offer(
                        vehicle_id, link, message
                    )

                    if offer is not None:
                        return offer

                    panel = control_links.get(vehicle_id)

                    if operation_authorized(vehicle_id, panel):
                        remaining_ms = int(
                            min(
                                panel.operation_until,
                                link.local_operation_until
                            ) * 1000 - monotonic() * 1000
                        )

                        if remaining_ms > 0:
                            return {
                                "tipo": "operacion_autorizada",
                                "operation_id": panel.operation_id,
                                "caducidad_ms": min(5000, remaining_ms),
                            }

                    if message.get("operation_id"):
                        revoke_device_operation(vehicle_id, link)
                        return {
                            "tipo": "operacion_revocada"
                        }

                return {"tipo": "sin_orden"}
        else:
            authenticate_device(db, vehicle_id, token)
        unit = orders.lock_unit(db, vehicle_id)
        if message is None:
            # Una conexión nueva nunca reanuda una entrega de otra conexión.
            for row in orders.pending(db, vehicle_id):
                if row.idempotency.startswith(PREFIX):
                    row.estado = "CANCELADO_RECONEXION"
                    row.actualizado = now()
            for row in db.scalars(select(Execution).where(
                Execution.vehicle_id == vehicle_id, Execution.estado.in_(CONTINUOUS_STATES)
            )):
                row.estado, row.actualizado = "CONTINUO_INTERRUMPIDO", now()
            db.commit()
            link.registered = True
            return None

        active = []
        timestamp = now()
        for row in orders.pending(db, vehicle_id):
            if not row.idempotency.startswith(PREFIX):
                continue
            if not expire_physical_order(row, timestamp):
                active.append(row)
        if polling:
            row = next((r for r in active if r.estado == "ACEPTADO"), None)
            if not row:
                db.commit()
                return {"tipo": "sin_orden"}
            bank = row.idempotency.startswith(BANK_PREFIX)
            panel = control_links.get(vehicle_id) if bank else None
            try:
                person, _ = orders.resolve_hash(db, row.session_hash)
                physical_owner(db, person, unit)
                if bank:
                    stop_id = authorize_bank_stop(db, vehicle_id, person, panel, link)
                    if row.idempotency != BANK_PREFIX + stop_id:
                        raise HTTPException(409, "Pulso de banco sin canal activo")
                    cmd = bank_command(db, vehicle_id, row.command_id)
                else:
                    cmd = pulse_command(db, vehicle_id, row.command_id)
                    if logical_catalog_code(cmd.codigo, cmd.nombre) != 9:
                        normal_panel = control_links.get(vehicle_id)
                        if (not operation_authorized(vehicle_id, normal_panel) or
                                normal_panel.movement_id != row.id):
                            raise HTTPException(409, "Canal de movimiento inactivo")
            except HTTPException:
                row.estado = "CANCELADO_PERMISO"
                row.actualizado = now()
                db.commit()
                return {"tipo": "sin_orden"}
            code = logical_catalog_code(cmd.codigo, cmd.nombre)
            duration = pulse_limit(vehicle_id, code, bank=bank) if code in CONTINUOUS_CODES else 0
            if code in CONTINUOUS_CODES and not duration:
                row.estado, row.actualizado = "CANCELADO_PERMISO", now()
                db.commit()
                return {"tipo": "sin_orden"}
            timestamp = now()
            if expire_physical_order(row, timestamp):
                db.commit()
                return {"tipo": "sin_orden"}
            row.estado = "ENVIADO"
            row.actualizado = timestamp
            order_id, nonce = row.id, secrets.token_hex(16)
            db.commit()
            link.order_id, link.nonce = order_id, nonce
            link.bank_panel = panel
            link.normal_panel = (
                normal_panel if not bank and code != 9 else None
            )
            response = {
                "tipo": "orden",
                "id": order_id,
                "nonce": nonce,
                "codigo": code,
                "duracion_ms": duration,
            }

            if code == 9:
                response["modo"] = "parada"

            elif bank:
                response["modo"] = "banco"

            else:
                response["modo"] = "operacion"
                response["operation_id"] = normal_panel.operation_id

            return response

        nonce = message.get("nonce")
        if (message.get("tipo") not in {"ack", "rechazo"} or not link.order_id or message.get("id") != link.order_id
                or not isinstance(nonce, str) or not hmac.compare_digest(nonce, link.nonce)
                or message.get("reposo") is not True or type(message.get("codigo")) is not int):
            raise HTTPException(422, "Confirmación no válida")
        row = db.get(Execution, link.order_id)
        if not row or row.vehicle_id != vehicle_id:
            raise HTTPException(409, "Orden no disponible")
        validator = bank_command if row.idempotency.startswith(BANK_PREFIX) else physical_command
        cmd = validator(db, vehicle_id, row.command_id)
        if logical_catalog_code(cmd.codigo, cmd.nombre) != message["codigo"]:
            raise HTTPException(422, "Código de confirmación incorrecto")
        if row.estado == "CONFIRMADO" and row.reportado:
            return {"tipo": "ack_recibido", "id": row.id}
        if row.estado != "ENVIADO":
            db.commit()
            raise HTTPException(409, "Orden cancelada o vencida")
        person, _ = orders.resolve_hash(db, row.session_hash)
        physical_owner(db, person, unit)
        if expire_physical_order(row, now()):
            db.commit()
            raise HTTPException(409, "Orden cancelada o vencida")
        if message["tipo"] == "rechazo":
            row.estado, row.actualizado = "RECHAZADO_DISPOSITIVO", now()
            db.commit()
            return {"tipo": "ack_recibido", "id": row.id}
        orders.write_history(db, row, history_origin(row.idempotency))
        set_vehicle_state(db, vehicle_id, True, row.command_id)
        row.estado, row.reportado, row.actualizado = "CONFIRMADO", True, now()
        db.commit()
        if logical_catalog_code(cmd.codigo, cmd.nombre) == 9:
            link.confirmed_stop_id = row.id
        return {"tipo": "ack_recibido", "id": row.id}


def cancel_unsent_bank_order(vehicle_id, order_id):
    with Session() as db:
        orders.lock_unit(db, vehicle_id)
        row = db.get(Execution, order_id, with_for_update=True)
        if row and row.estado == "ENVIADO" and row.idempotency.startswith(BANK_PREFIX):
            row.estado, row.actualizado = "CANCELADO_PERMISO", now()
            db.commit()


def operation_authorized(vehicle_id, panel):
    link = devices.get(vehicle_id)
    timestamp = monotonic()

    return (
        physical_release_validated()
        and panel is not None
        and control_links.get(vehicle_id) is panel
        and panel.operation_id is not None
        and timestamp < panel.operation_until
        and device_is_online(vehicle_id)
        and link is not None
        and link.operation_capable
        and panel.device_connection_id == link.connection_id
        and link.local_operation_id == panel.operation_id
        and timestamp < link.local_operation_until
    )


def request_operation(vehicle_id, panel):
    link = devices.get(vehicle_id)

    if (
        not physical_release_validated()
        or panel is None
        or control_links.get(vehicle_id) is not panel
        or not device_is_online(vehicle_id)
        or link is None
        or not link.operation_capable
        or not panel.stop_id
        or panel.stop_id != link.confirmed_stop_id
        or panel.movement_id is not None
    ):
        raise HTTPException(403, "Solicitud de operacion no autorizada")

    revoke_operation(panel)

    panel.device_connection_id = link.connection_id
    panel.challenge = secrets.token_hex(16)
    panel.challenge_until = monotonic() + 15.0

    return {
        "tipo": "operacion_pendiente",
        "challenge": panel.challenge,
        "consentimiento_local": link.local_consent,
        "caducidad_ms": 15000
    }


def grant_operation(vehicle_id, panel, local_verified=False):
    if (
        not physical_release_validated()
        or panel is None
        or control_links.get(vehicle_id) is not panel
        or not device_is_online(vehicle_id)
        or local_verified is not True
    ):
        raise HTTPException(403, "Operacion no autorizada")

    panel.operation_id = secrets.token_hex(16)
    panel.operation_until = monotonic() + OPERATION_LEASE_SECONDS

    return panel.operation_id


def renew_operation(vehicle_id, panel, operation_id):
    if (
        not operation_authorized(vehicle_id, panel)
        or not isinstance(operation_id, str)
        or not hmac.compare_digest(panel.operation_id, operation_id)
    ):
        raise HTTPException(403, "Autorizacion invalida o vencida")

    panel.operation_until = monotonic() + OPERATION_LEASE_SECONDS

    return panel.operation_id


def revoke_operation(panel):
    if panel is not None:
        panel.operation_id = None
        panel.operation_until = 0.0
        panel.challenge = None
        panel.challenge_until = 0.0
        panel.device_connection_id = None


def confirm_device_operation(vehicle_id, link, message):
    panel = control_links.get(vehicle_id)
    timestamp = monotonic()

    if panel is None:
        revoke_device_operation(vehicle_id, link)
        return False

    if panel.device_connection_id != link.connection_id:
        return False

    if message.get("sesion_local") is not True:
        if panel.operation_id is not None:
            revoke_device_operation(vehicle_id, link)
        return False

    operation_id = message.get("operation_id")

    if (
        not physical_release_validated()
        or not link.registered
        or devices.get(vehicle_id) is not link
        or not device_is_online(vehicle_id)
    ):
        revoke_device_operation(vehicle_id, link)
        return False

    if not isinstance(operation_id, str):
        return False

    if panel.operation_id is None:
        if (
            not panel.challenge
            or timestamp >= panel.challenge_until
            or not hmac.compare_digest(panel.challenge, operation_id)
            or not isinstance(message.get("challenge"), str)
            or not hmac.compare_digest(
                panel.challenge, message["challenge"]
            )
            or not panel.stop_id
            or panel.stop_id != link.confirmed_stop_id
        ):
            revoke_device_operation(vehicle_id, link)
            return False

        panel.operation_id = operation_id
        panel.operation_until = timestamp + OPERATION_LEASE_SECONDS
        panel.challenge = None
        panel.challenge_until = 0.0

    else:
        if (
            timestamp >= panel.operation_until
            or timestamp >= link.local_operation_until
            or not hmac.compare_digest(panel.operation_id, operation_id)
        ):
            revoke_device_operation(vehicle_id, link)
            return False

    link.local_operation_id = operation_id
    link.local_operation_until = timestamp + OPERATION_LEASE_SECONDS

    return True


def prepare_operation_offer(vehicle_id, link, message):
    panel = control_links.get(vehicle_id)
    timestamp = monotonic()

    if (
        not physical_release_validated()
        or panel is None
        or devices.get(vehicle_id) is not link
        or not link.operation_capable
        or not device_is_online(vehicle_id)
        or panel.device_connection_id != link.connection_id
        or not panel.challenge
        or timestamp >= panel.challenge_until
        or not panel.stop_id
        or panel.stop_id != link.confirmed_stop_id
    ):
        return None

    remaining_ms = int(
        (panel.challenge_until - timestamp) * 1000
    )

    if remaining_ms <= 0:
        return None

    if message.get("sesion_local") is not True:
        return {
            "tipo": "operacion_desafio",
            "challenge": panel.challenge,
            "caducidad_ms": min(15000, remaining_ms),
        }

    consent = message.get("challenge")

    if (
        not isinstance(consent, str)
        or not hmac.compare_digest(panel.challenge, consent)
    ):
        revoke_device_operation(vehicle_id, link)
        return {"tipo": "operacion_revocada"}

    return {
        "tipo": "operacion_autorizada",
        "operation_id": panel.challenge,
        "caducidad_ms": min(5000, remaining_ms),
    }


def revoke_device_operation(vehicle_id, link):
    link.local_operation_id = None
    link.local_operation_until = 0.0

    panel = control_links.get(vehicle_id)

    if (panel is not None and
            panel.device_connection_id == link.connection_id):
        revoke_operation(panel)


def cancel_normal_order(vehicle_id, order_id):
    if not order_id:
        return

    with Session() as db:
        orders.lock_unit(db, vehicle_id)
        row = db.get(Execution, order_id, with_for_update=True)

        if (row and row.vehicle_id == vehicle_id
                and row.estado in orders.PENDING
                and row.idempotency.startswith(PREFIX)
                and not row.idempotency.startswith(BANK_PREFIX)):
            row.estado = "CANCELADO_PERMISO"
            row.actualizado = now()
            db.commit()


async def receive(websocket, timeout):
    frame = await asyncio.wait_for(websocket.receive(), timeout)
    if frame["type"] == "websocket.disconnect":
        raise WebSocketDisconnect(frame["code"])
    raw = frame.get("text") or ""
    try:
        data = json.loads(raw) if len(raw) <= 1024 else None
    except ValueError:
        data = None
    if not isinstance(data, dict) or not isinstance(data.get("tipo"), str):
        raise HTTPException(422, "Mensaje inválido")
    return data


async def receive_device(websocket, vehicle_id, link):
    if not link.present:
        return await receive(websocket, DEVICE_IDLE_SECONDS)
    remaining = link.last_seen + PRESENCE_SECONDS - monotonic()
    if remaining > 0:
        try:
            return await receive(websocket, remaining)
        except asyncio.TimeoutError:
            pass
    link.present = False
    link.confirmed_stop_id = None
    revoke_device_operation(vehicle_id, link)
    await run_in_threadpool(record_presence, vehicle_id, False)
    return await receive(websocket, link.last_seen + DEVICE_IDLE_SECONDS - monotonic())


@router.websocket("/ws/control/{vehicle_id}")
async def control(websocket: WebSocket, vehicle_id: int):
    if not enabled() or not trusted_origin(websocket):
        await websocket.close(code=1008)
        return
    cookie = websocket.cookies.get(COOKIE)
    panel = ControlLink()
    claimed = False
    try:
        await run_in_threadpool(handle_panel, vehicle_id, cookie, None)
        if vehicle_id in control_links:
            await websocket.close(code=1008, reason="Canal de control ocupado")
            return
        control_links[vehicle_id] = panel
        claimed = True
        await websocket.accept()
        while True:
            try:
                message = await receive(websocket, 60)
            except asyncio.TimeoutError:
                await websocket.close(code=1000)
                return
            request_id = message.get("request_id")
            request_started = monotonic()
            try:
                result = await run_in_threadpool(handle_panel, vehicle_id, cookie, message, panel)
            except PanelAccessDenied:
                await websocket.close(code=1008)
                return
            except HTTPException as error:
                result = {"tipo": "error", "detalle": error.detail, "status": error.status_code}
                if message.get("tipo") == "movimiento_inicio":
                    logger.info("Inicio continuo rechazado vehiculo=%d estado=%d motivo=%s",
                                vehicle_id, error.status_code, error.detail)
            if result.get("tipo") == "movimiento_iniciado":
                logger.info("Inicio continuo aceptado vehiculo=%d id=%s", vehicle_id, result["id"])
            if message["tipo"] in {"movimiento_inicio", "movimiento_renovar", "movimiento_fin"}:
                timing_log.info("Traccion panel operacion=%s resultado=%s procesamiento_ms=%.0f",
                                message["tipo"], result["tipo"], (monotonic() - request_started) * 1000)
            link = devices.get(vehicle_id)
            if link and message.get("tipo") in {"movimiento_inicio", "movimiento_renovar", "movimiento_fin",
                                                "detener", "operacion_revocar"}:
                link.event_ready.set()
            await websocket.send_json({**result, "request_id": request_id})
    except HTTPException:
        await websocket.close(code=1008)
    except SQLAlchemyError:
        await websocket.close(code=1011)
    except (WebSocketDisconnect, OSError):
        pass
    finally:
        if claimed and control_links.get(vehicle_id) is panel:
            revoke_operation(panel)
            control_links.pop(vehicle_id, None)
            link = devices.get(vehicle_id)
            if link:
                link.event_ready.set()
            try:
                await run_in_threadpool(
                    cancel_normal_order,
                    vehicle_id,
                    panel.movement_id
                )
            except (HTTPException, SQLAlchemyError):
                logger.warning(
                    "Error cancelando orden del canal cerrado: %d",
                    vehicle_id
                )


def close_disconnected_movement(vehicle_id, link):
    with Session() as db, continuity_lock:
        close_continuous(db, vehicle_id, link)


@router.websocket("/ws/dispositivo/{vehicle_id}")
async def device(websocket: WebSocket, vehicle_id: int):
    auth = websocket.headers.get("authorization", "")
    token = auth[7:] if auth.startswith("Bearer ") else ""
    if not enabled() or not 32 <= len(token) <= 128 or vehicle_id in devices:
        await websocket.close(code=1008)
        return
    link = DeviceLink(monotonic() - 10)
    link.event_loop = asyncio.get_running_loop()
    devices[vehicle_id] = link
    event_sender = event_writer = None
    acknowledgments = asyncio.Queue(maxsize=8)
    try:
        await run_in_threadpool(handle_device, vehicle_id, token, link, None)
        await websocket.accept()
        await websocket.send_json({"tipo": "conexion", "id_vehiculo": vehicle_id, "eventos_movimiento": True, "mapa_fisico": PHYSICAL_MAP})
        event_sender = asyncio.create_task(send_device_events(websocket, vehicle_id, link))
        event_writer = asyncio.create_task(persist_device_events(vehicle_id, link, acknowledgments))
        while True:
            message = await receive_device(websocket, vehicle_id, link)
            started = monotonic()
            reference = message.get("referencia")
            if message["tipo"] == "siguiente" and type(reference) is int and 0 < reference <= 0xFFFFFFFF:
                link.anchor_id, link.anchor_at = reference, started
            if event_sender.done() or event_writer.done():
                event_sender.result() if event_sender.done() else event_writer.result()
            if message.get("tipo") in {"movimiento_ack", "movimiento_fin_ack"}:
                record = acknowledge_motion_event(vehicle_id, link, message)
                if record:
                    acknowledgments.put_nowait(record)
                link.event_ready.set()
                continue
            if message["tipo"] == "parada_evento_ack":
                event = link.stop_event
                if event and not link.stop_event_pending and (message.get("id"), message.get("nonce")) == event:
                    link.stop_event = None
                    acknowledgments.put_nowait((event,))
                continue
            if message.get("tipo") == "latido_evento_ack":
                if link.trace_pending and message.get("id") == link.trace_pending:
                    values = tuple(message.get(key) for key in ("aws_ms", "rx_ms", "ack_ms", "loop_ms", "rssi"))
                    if all(type(value) is int for value in values):
                        aws, rx, ack, loop_ms, rssi = values
                        timing_log.info("WSS traza id=%s RTT_ms=%.0f bajada_bruta_ms=%d firmware_ms=%d subida_bruta_ms=%d loop_ms=%d rssi=%d",
                                        link.trace_pending[:8], (started - link.event_probe_at) * 1000,
                                        rx - aws, ack - rx, time_ns() // 1_000_000 - ack, loop_ms, rssi)
                    link.trace_pending = None
                if (link.event_capable and not link.event_verified and link.event_probe is not None
                        and message.get("id") == link.event_probe):
                    link.event_verified = True
                    logging.getLogger("uvicorn.error").info(
                        "Eventos WSS confirmados vehiculo=%d ida_vuelta_ms=%.0f",
                        vehicle_id, (started - link.event_probe_at) * 1000,
                    )
                continue
            result = await run_in_threadpool(handle_device, vehicle_id, token, link, message)
            processed = monotonic()
            if message["tipo"] == "siguiente" and message.get("trazar_wss") is True:
                link.trace_probes = 20
            link.last_seen = started
            if not link.present:
                await run_in_threadpool(record_presence, vehicle_id, True)
                link.present = True
            if result["tipo"] == "orden" and link.bank_panel is not None:
                panel = link.bank_panel
                if (control_links.get(vehicle_id) is not panel
                        or panel.stop_id != link.confirmed_stop_id or not device_is_online(vehicle_id)):
                    await run_in_threadpool(cancel_unsent_bank_order, vehicle_id, result["id"])
                    result = {"tipo": "sin_orden"}
            if result["tipo"] == "orden" and link.normal_panel is not None:
                panel = link.normal_panel

                if (not operation_authorized(vehicle_id, panel)
                        or panel.movement_id != result["id"]):
                    await run_in_threadpool(
                        cancel_normal_order,
                        vehicle_id,
                        result["id"]
                    )
                    result = {"tipo": "sin_orden"}

            if result["tipo"] == "movimiento_continuo":
                with continuity_lock:
                    motion = link.continuous
                    valid = bool(motion and motion.id == result["id"] and not motion.ending
                                 and monotonic() < motion.until and operation_authorized(vehicle_id, motion.panel))
                if not valid:
                    result = {"tipo": "fin_movimiento", "id": result["id"], "nonce": result["nonce"]}
            async with link.send_lock:
                # Una parada pendiente se transmite antes de la respuesta ordinaria.
                if link.stop_requested and (event := next_motion_event(vehicle_id, link)):
                    await websocket.send_json(event)
                await websocket.send_json(result)
            if link.event_capable:
                link.event_ready.set()
            sent = monotonic()
            if message.get("tipo") == "siguiente" and sent - started >= SLOW_POLL_SECONDS:
                logger.warning(
                    "Sondeo WSS lento vehiculo=%d procesamiento_ms=%.0f envio_ms=%.0f",
                    vehicle_id, (processed - started) * 1000, (sent - processed) * 1000,
                )
    except (HTTPException, asyncio.TimeoutError):
        await websocket.close(code=1008)
    except (SQLAlchemyError, asyncio.QueueFull):
        await websocket.close(code=1011)
    except (WebSocketDisconnect, OSError):
        pass
    finally:
        if event_sender:
            event_sender.cancel()
            await asyncio.gather(event_sender, return_exceptions=True)
        if event_writer:
            if not event_writer.done():
                try:
                    await asyncio.wait_for(acknowledgments.join(), timeout=2)
                except asyncio.TimeoutError:
                    pass
            event_writer.cancel()
            await asyncio.gather(event_writer, return_exceptions=True)
        link.present = False
        revoke_device_operation(vehicle_id, link)
        try:
            if link.registered:
                await run_in_threadpool(close_disconnected_movement, vehicle_id, link)
                await run_in_threadpool(record_presence, vehicle_id, False)
        except (HTTPException, SQLAlchemyError):
            logger.warning("No se pudo registrar la desconexión del vehículo %d", vehicle_id)
        finally:
            devices.pop(vehicle_id, None)
