"""Canal de invalidación del historial. Nunca recibe ni retransmite comandos."""
import asyncio
import hashlib
import json
from urllib.parse import urlsplit

from fastapi import APIRouter, HTTPException, WebSocket, WebSocketDisconnect
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from starlette.concurrency import run_in_threadpool

from app.access.db import Session
from app.routers.physical_catalog import logical_catalog_code
from app.access.models import History, Command, Execution, State
from app.access.security import COOKIE, ORIGINS, resolve, monitoring_allowed
from app.websockets.presence import device_is_online

router = APIRouter(tags=['WebSocket'])
CHECK_SECONDS = 1.0
HEARTBEAT_CHECKS = 10
monitor_notifications: dict[int, set[asyncio.Event]] = {}


def notify_monitor(vehicle_id):
    for notification in monitor_notifications.get(vehicle_id, ()):
        notification.set()


def monitor_snapshot(raw_cookie, vehicle_id):
    # Una sesión DB nueva evita permisos cacheados y snapshots antiguos de MySQL.
    # No se mantiene conexión DB mientras se espera al navegador.
    with Session() as db:
        person, _ = resolve(db, raw_cookie)
        monitoring_allowed(db, person, vehicle_id)
        rows = db.execute(select(History.id_historial, History.id_vehiculo,
            History.fecha_hora, History.origen, Command.nombre, Command.codigo)
            .outerjoin(Command, Command.id_comando == History.id_comando)
            .where(History.id_vehiculo == vehicle_id)
            .order_by(History.fecha_hora.desc(), History.id_historial.desc()).limit(10)).all()
        state = db.execute(select(State.conectado, State.id_comando, State.fecha_actualizacion)
                           .where(State.id_vehiculo == vehicle_id)).first()
        entries = db.execute(select(Execution.id, Execution.estado, Execution.reportado,
            Execution.creado, Execution.actualizado, Execution.idempotency, Command.codigo, Command.nombre)
            .join(Command, Command.id_comando == Execution.command_id)
            .where(Execution.vehicle_id == vehicle_id, Execution.idempotency.like("wss-%"),
                   Execution.estado.in_(("ACEPTADO", "ENVIADO", "CONFIRMADO", "CONTINUO_ACTIVO",
                                         "CONTINUO_FINALIZADO", "CONTINUO_INTERRUMPIDO")))
            .order_by(Execution.actualizado.desc(), Execution.creado.desc(), Execution.id.desc())
            .limit(10)).all()
        orders = [{
            "id": item.id, "codigo": logical_catalog_code(item.codigo, item.nombre) or item.codigo, "comando": item.nombre, "estado": item.estado,
            "confirmado": bool(item.reportado),
            "inicio": item.creado.isoformat() + "Z",
            "fin": item.actualizado.isoformat() + "Z" if item.estado in
                   {"CONTINUO_FINALIZADO", "CONTINUO_INTERRUMPIDO"} else None,
            "actualizado": item.actualizado.isoformat() + "Z",
            "modalidad": ("banco" if item.idempotency.startswith("wss-banco-")
                          else item.idempotency.partition(":")[2] or None),
        } for item in reversed(entries)]
        revision = hashlib.sha256(json.dumps(
            [tuple(state) if state else None, orders, *map(tuple, rows)],
            default=str, ensure_ascii=False).encode()).hexdigest()
        return revision, orders


def snapshot(raw_cookie, vehicle_id):
    return monitor_snapshot(raw_cookie, vehicle_id)[0]


def trusted_origin(websocket):
    origins = websocket.headers.getlist('origin')
    if len(origins) != 1 or origins[0] not in ORIGINS:
        return False
    origin = urlsplit(origins[0])
    return (origin.scheme == 'https' and bool(origin.hostname)
            and not origin.username and not origin.password
            and not origin.path and not origin.query and not origin.fragment)


@router.websocket('/ws/{id_vehiculo}')
async def legacy_control(websocket: WebSocket, id_vehiculo: int):
    await websocket.close(code=1008, reason='Control deshabilitado')


@router.websocket('/ws/monitoreo/{id_vehiculo}')
async def monitor(websocket: WebSocket, id_vehiculo: int):
    if id_vehiculo <= 0 or not trusted_origin(websocket):
        await websocket.close(code=1008, reason='Acceso no autorizado')
        return
    raw_cookie = websocket.cookies.get(COOKIE)
    notification = asyncio.Event()
    subscribers = monitor_notifications.setdefault(id_vehiculo, set())
    subscribers.add(notification)
    incoming = None
    try:
        revision, orders = await run_in_threadpool(monitor_snapshot, raw_cookie, id_vehiculo)
        online = device_is_online(id_vehiculo)
        await websocket.accept()
        await websocket.send_json({'tipo': 'conexion', 'id_vehiculo': id_vehiculo,
            'revision': revision, 'solo_lectura': True, 'conectado_wss': online, 'ejecuciones': orders})
        checks = 0
        incoming = asyncio.create_task(websocket.receive())
        while True:
            notice = asyncio.create_task(notification.wait())
            try:
                done, _ = await asyncio.wait((incoming, notice), timeout=CHECK_SECONDS,
                                             return_when=asyncio.FIRST_COMPLETED)
            finally:
                notice.cancel()
                await asyncio.gather(notice, return_exceptions=True)
            if incoming in done:
                message = incoming.result()
                if message['type'] == 'websocket.disconnect':
                    return
                # Frames de aplicación prohibidos. Ping/pong lo maneja Uvicorn.
                await websocket.close(code=1008, reason='Canal de solo lectura')
                return
            notification.clear()
            updated, orders = await run_in_threadpool(monitor_snapshot, raw_cookie, id_vehiculo)
            online_now = device_is_online(id_vehiculo)
            checks += 1
            if updated != revision or online_now != online or checks % HEARTBEAT_CHECKS == 0:
                await websocket.send_json({
                    'tipo': 'historial_actualizado' if updated != revision else 'latido',
                    'id_vehiculo': id_vehiculo, 'revision': updated, 'conectado_wss': online_now, 'ejecuciones': orders})
            revision = updated
            online = online_now
    except HTTPException:
        await websocket.close(code=1008, reason='Sesion o permiso no vigente')
    except SQLAlchemyError:
        await websocket.close(code=1011, reason='No fue posible verificar el acceso')
    except (WebSocketDisconnect, OSError):
        pass
    finally:
        if incoming:
            incoming.cancel()
            await asyncio.gather(incoming, return_exceptions=True)
        subscribers.discard(notification)
        if not subscribers:
            monitor_notifications.pop(id_vehiculo, None)
