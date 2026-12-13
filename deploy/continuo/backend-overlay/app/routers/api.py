from datetime import datetime, timezone
from typing import Optional

import mysql.connector
from fastapi import APIRouter, HTTPException, Query, Depends
from app.access.permissions import operational_access, visible_ids
from app.access.db import get_db, Session
from app.access.models import Command, Execution
from sqlalchemy import select
from app.routers.control_ws import ACK_ORIGIN, CONTINUOUS_PREFIX, MODALITIES, device_is_online, enabled as physical_wss_enabled
from pydantic import BaseModel, Field

from app.db.connection import get_connection


router = APIRouter(prefix="/api", tags=["Vehículo IoT"], dependencies=[Depends(operational_access)])


# =========================================================
# FUNCION GENERAL PARA EJECUTAR PROCEDIMIENTOS ALMACENADOS
# =========================================================


def ejecutar_sp(nombre: str, parametros: tuple = ()) -> list:
    try:
        with get_connection() as conexion:
            cursor = conexion.cursor(dictionary=True)

            try:
                cursor.callproc(nombre, parametros)

                filas = []

                for resultado in cursor.stored_results():
                    filas.extend(resultado.fetchall())
                    resultado.close()

                conexion.commit()
                return filas

            except mysql.connector.Error as error:
                conexion.rollback()

                if error.errno in (1062, 1451, 1452):
                    raise HTTPException(
                        status_code=409,
                        detail=(
                            "La operación entra en conflicto con "
                            "los datos o las relaciones de la base de datos."
                        )
                    ) from error

                raise HTTPException(
                    status_code=500,
                    detail=f"Error al ejecutar {nombre}: {error}"
                ) from error

            except Exception as error:
                conexion.rollback()

                raise HTTPException(
                    status_code=500,
                    detail=f"Error interno al ejecutar {nombre}: {error}"
                ) from error

            finally:
                cursor.close()

    except HTTPException:
        raise

    except mysql.connector.Error as error:
        raise HTTPException(
            status_code=500,
            detail=f"Error de conexión con MySQL: {error}"
        ) from error


def obtener_uno(nombre: str, parametros: tuple = ()):
    filas = ejecutar_sp(nombre, parametros)

    if not filas:
        raise HTTPException(
            status_code=404,
            detail="No se encontró el registro solicitado."
        )

    return filas[0]


def respuesta_operacion(mensaje: str, filas: list = None):
    respuesta = {"mensaje": mensaje}

    if filas:
        respuesta["resultado"] = filas[0]

    return respuesta


# =========================================================
# MODELOS DE DATOS
# =========================================================

class VehiculoCrear(BaseModel):
    nombre: str = Field(min_length=1, max_length=80)
    modelo: Optional[str] = Field(default=None, max_length=80)
    descripcion: Optional[str] = Field(default=None, max_length=255)
    microcontrolador: Optional[str] = Field(default=None, max_length=50)


class VehiculoActualizar(BaseModel):
    nombre: str = Field(min_length=1, max_length=80)
    modelo: Optional[str] = Field(default=None, max_length=80)
    descripcion: Optional[str] = Field(default=None, max_length=255)
    microcontrolador: Optional[str] = Field(default=None, max_length=50)
    activo: bool = True


class ComandoCrear(BaseModel):
    id_vehiculo: int = Field(gt=0)
    nombre: str = Field(min_length=1, max_length=60)
    codigo: int = Field(ge=0)
    descripcion: Optional[str] = Field(default=None, max_length=255)


class ComandoActualizar(BaseModel):
    nombre: str = Field(min_length=1, max_length=60)
    codigo: int = Field(ge=0)
    descripcion: Optional[str] = Field(default=None, max_length=255)
    activo: bool = True


class EstadoActualizar(BaseModel):
    id_comando: Optional[int] = Field(default=None, gt=0)
    conectado: bool


class HistorialCrear(BaseModel):
    id_vehiculo: int = Field(gt=0)
    id_comando: Optional[int] = Field(default=None, gt=0)
    origen: str = Field(default="MANUAL", min_length=1, max_length=30)


class DemoCrear(BaseModel):
    id_vehiculo: int = Field(gt=0)
    nombre: str = Field(min_length=1, max_length=80)
    descripcion: Optional[str] = Field(default=None, max_length=255)


class DemoActualizar(BaseModel):
    nombre: str = Field(min_length=1, max_length=80)
    descripcion: Optional[str] = Field(default=None, max_length=255)
    activo: bool = True


class MovimientoDemoCrear(BaseModel):
    id_comando: int = Field(gt=0)
    orden: int = Field(gt=0)
    duracion_ms: int = Field(ge=0)
    pausa_ms: int = Field(default=0, ge=0)


class MovimientoDemoActualizar(BaseModel):
    id_comando: int = Field(gt=0)
    orden: int = Field(gt=0)
    duracion_ms: int = Field(ge=0)
    pausa_ms: int = Field(default=0, ge=0)


# =========================================================
# VEHICULOS
# =========================================================

@router.get("/vehiculos")
def listar_vehiculos(p=Depends(operational_access), db=Depends(get_db)):
    ids = visible_ids(db, p)
    return [v for v in ejecutar_sp("sp_obtener_vehiculos") if v['id_vehiculo'] in ids]


@router.get("/vehiculos/{id_vehiculo}")
def consultar_vehiculo(id_vehiculo: int):
    return obtener_uno("sp_obtener_vehiculo", (id_vehiculo,))


@router.post("/vehiculos", status_code=201)
def crear_vehiculo(datos: VehiculoCrear):
    filas = ejecutar_sp(
        "sp_crear_vehiculo",
        (
            datos.nombre,
            datos.modelo,
            datos.descripcion,
            datos.microcontrolador,
        ),
    )

    return respuesta_operacion("Vehículo registrado.", filas)


@router.put("/vehiculos/{id_vehiculo}")
def actualizar_vehiculo(id_vehiculo: int, datos: VehiculoActualizar):
    ejecutar_sp(
        "sp_actualizar_vehiculo",
        (
            id_vehiculo,
            datos.nombre,
            datos.modelo,
            datos.descripcion,
            datos.microcontrolador,
            datos.activo,
        ),
    )

    return {"mensaje": "Procedimiento de actualización ejecutado."}


@router.delete("/vehiculos/{id_vehiculo}")
def eliminar_vehiculo(id_vehiculo: int):
    ejecutar_sp("sp_eliminar_vehiculo", (id_vehiculo,))

    return {"mensaje": "Procedimiento de eliminación ejecutado."}


# =========================================================
# COMANDOS
# =========================================================

@router.get("/vehiculos/{id_vehiculo}/comandos")
def listar_comandos(id_vehiculo: int):
    return ejecutar_sp("sp_obtener_comandos_vehiculo", (id_vehiculo,))


@router.post("/comandos", status_code=201)
def crear_comando(datos: ComandoCrear):
    filas = ejecutar_sp(
        "sp_crear_comando",
        (
            datos.id_vehiculo,
            datos.nombre,
            datos.codigo,
            datos.descripcion,
        ),
    )

    return respuesta_operacion("Comando registrado.", filas)


@router.put("/comandos/{id_comando}")
def actualizar_comando(id_comando: int, datos: ComandoActualizar):
    ejecutar_sp(
        "sp_actualizar_comando",
        (
            id_comando,
            datos.nombre,
            datos.codigo,
            datos.descripcion,
            datos.activo,
        ),
    )

    return {"mensaje": "Procedimiento de actualización ejecutado."}


@router.delete("/comandos/{id_comando}")
def eliminar_comando(id_comando: int):
    ejecutar_sp("sp_eliminar_comando", (id_comando,))

    return {"mensaje": "Procedimiento de eliminación ejecutado."}


# =========================================================
# ESTADO DEL VEHICULO
# =========================================================

@router.get("/vehiculos/{id_vehiculo}/estado")
def consultar_estado(id_vehiculo: int):
    if physical_wss_enabled():
        rows = ejecutar_sp("sp_obtener_estado", (id_vehiculo,))
        state = rows[0] if rows else {"id_vehiculo": id_vehiculo, "fecha_actualizacion": None}
        state["conectado"] = int(device_is_online(id_vehiculo))
        return state
    return obtener_uno("sp_obtener_estado", (id_vehiculo,))


@router.put("/vehiculos/{id_vehiculo}/estado")
def actualizar_estado(id_vehiculo: int, datos: EstadoActualizar):
    ejecutar_sp(
        "sp_actualizar_estado",
        (
            id_vehiculo,
            datos.id_comando,
            datos.conectado,
        ),
    )

    return {"mensaje": "Estado del vehículo actualizado."}


# =========================================================
# HISTORIAL DE COMANDOS
# =========================================================

@router.get("/vehiculos/{id_vehiculo}/historial")
def consultar_historial(
    id_vehiculo: int,
    limite: int = Query(default=10, ge=1, le=10),
    fisico: bool = False,
):
    filas = ejecutar_sp("sp_obtener_historial", (id_vehiculo,))
    if fisico:
        filas = [row for row in filas if row["origen"].partition(":")[0] == ACK_ORIGIN]

    # El procedimiento ya ordena el historial del más reciente
    # al más antiguo. La API devuelve como máximo diez registros.
    for row in filas[:limite]:
        origin, _, modality = row["origen"].partition(":")
        if origin == ACK_ORIGIN:
            row["origen"] = origin
            row["modalidad"] = modality if modality in MODALITIES else None
            timestamp = row["fecha_hora"]
            if isinstance(timestamp, datetime):
                row["fecha_hora_utc"] = timestamp.replace(tzinfo=timezone.utc) if timestamp.tzinfo is None else timestamp
    if not fisico:
        return filas[:limite]
    with Session() as db:
        movements = db.execute(select(Execution, Command.codigo, Command.nombre)
            .join(Command, Command.id_comando == Execution.command_id)
            .where(Execution.vehicle_id == id_vehiculo,
                   Execution.idempotency.like(CONTINUOUS_PREFIX + "%"),
                   Execution.reportado.is_(True))
            .order_by(Execution.creado.desc()).limit(limite)).all()
        for order, code, name in movements:
            start = order.creado.replace(tzinfo=timezone.utc)
            ended = order.actualizado.replace(tzinfo=timezone.utc) if order.estado != "CONTINUO_ACTIVO" else None
            filas.append({"id_ejecucion": order.id, "codigo": code, "comando": name,
                          "origen": ACK_ORIGIN, "modalidad": order.idempotency.partition(":")[2],
                          "fecha_hora_utc": start, "fecha_fin_utc": ended, "estado": order.estado})
    filas.sort(key=lambda row: str(row.get("fecha_hora_utc") or row["fecha_hora"]), reverse=True)
    return filas[:limite]


@router.post("/historial", status_code=201)
def registrar_historial(datos: HistorialCrear):
    ejecutar_sp(
        "sp_registrar_historial",
        (
            datos.id_vehiculo,
            datos.id_comando,
            datos.origen,
        ),
    )

    return {"mensaje": "Movimiento registrado en el historial."}


# =========================================================
# DEMOSTRACIONES
# =========================================================

@router.get("/vehiculos/{id_vehiculo}/demos")
def listar_demos(
    id_vehiculo: int,
    p=Depends(operational_access),
    db=Depends(get_db)
):
    from app.access.models import DemoPolicy, Demo

    filas = ejecutar_sp("sp_obtener_demos", (id_vehiculo,))
    visibles = []

    for fila in filas:
        demo_id = fila["id_demo"]
        policy = db.get(DemoPolicy, demo_id)
        demo = db.get(Demo, demo_id)

        if not policy or not demo:
            continue

        if p.role == "ADMINISTRADOR" and policy.ambito == "EMPRESA":
            visibles.append(fila)
        elif p.role == "USUARIO" and demo.activo:
            if policy.owner_id == p.user_id or policy.ambito == "EMPRESA":
                visibles.append(fila)

    return visibles


@router.post("/demos", status_code=201)
def crear_demo(datos: DemoCrear):
    filas = ejecutar_sp(
        "sp_crear_demo",
        (
            datos.id_vehiculo,
            datos.nombre,
            datos.descripcion,
        ),
    )

    return respuesta_operacion("Demostración creada.", filas)


@router.put("/demos/{id_demo}")
def actualizar_demo(id_demo: int, datos: DemoActualizar):
    ejecutar_sp(
        "sp_actualizar_demo",
        (
            id_demo,
            datos.nombre,
            datos.descripcion,
            datos.activo,
        ),
    )

    return {"mensaje": "Procedimiento de actualización ejecutado."}


@router.delete("/demos/{id_demo}")
def eliminar_demo(id_demo: int):
    ejecutar_sp("sp_eliminar_demo", (id_demo,))

    return {"mensaje": "Procedimiento de eliminación ejecutado."}


# =========================================================
# MOVIMIENTOS DE UNA DEMOSTRACION
# =========================================================

@router.get("/demos/{id_demo}/movimientos")
def listar_movimientos_demo(id_demo: int):
    return ejecutar_sp("sp_obtener_movimientos_demo", (id_demo,))


@router.post("/demos/{id_demo}/movimientos", status_code=201)
def agregar_movimiento_demo(
    id_demo: int,
    datos: MovimientoDemoCrear,
):
    ejecutar_sp(
        "sp_agregar_movimiento_demo",
        (
            id_demo,
            datos.id_comando,
            datos.orden,
            datos.duracion_ms,
            datos.pausa_ms,
        ),
    )

    return {"mensaje": "Movimiento agregado a la demostración."}


@router.put("/movimientos-demo/{id_demo_movimiento}")
def actualizar_movimiento_demo(
    id_demo_movimiento: int,
    datos: MovimientoDemoActualizar,
):
    ejecutar_sp(
        "sp_actualizar_movimiento_demo",
        (
            id_demo_movimiento,
            datos.id_comando,
            datos.orden,
            datos.duracion_ms,
            datos.pausa_ms,
        ),
    )

    return {"mensaje": "Movimiento de demostración actualizado."}


@router.delete("/movimientos-demo/{id_demo_movimiento}")
def eliminar_movimiento_demo(id_demo_movimiento: int):
    ejecutar_sp(
        "sp_eliminar_movimiento_demo",
        (id_demo_movimiento,),
    )

    return {"mensaje": "Movimiento de demostración eliminado."}
