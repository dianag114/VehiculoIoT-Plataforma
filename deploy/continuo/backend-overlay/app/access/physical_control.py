"""Physical access for explicitly assigned accounts."""

import os
from types import SimpleNamespace

from fastapi import HTTPException
from sqlalchemy import select

from app.access.models import Unit, Vehicle
from app.access.permissions import physical_owner as user_physical_owner


ROLES = {"ADMINISTRADOR", "USUARIO"}


def physical_wss_enabled():
    return os.getenv("IOT_WSS_CONTROL_ENABLED") == "1" and os.getenv("IOT_SIMULATION_ENABLED") != "1"


def physical_owner(db, principal, unit):
    if principal.user_id is None or unit.owner_id != principal.user_id:
        raise HTTPException(403, "Control físico no autorizado para esta unidad")
    if principal.role == "USUARIO":
        return user_physical_owner(db, principal, unit)
    if principal.role != "ADMINISTRADOR" or unit.uso != "PRIVADO":
        raise HTTPException(403, "Control físico no autorizado para esta unidad")
    vehicle = db.get(Vehicle, unit.vehicle_id)
    if not vehicle or not vehicle.activo or vehicle.microcontrolador != "ESP8266":
        raise HTTPException(403, "Control físico no autorizado para esta unidad")


def physical_unit_ids(db, principal):
    if principal.role not in ROLES or principal.user_id is None:
        return []
    assigned = db.scalars(select(Unit).where(Unit.owner_id == principal.user_id).order_by(Unit.vehicle_id))
    result = []
    for unit in assigned:
        try:
            physical_owner(db, principal, unit)
        except HTTPException as error:
            if error.status_code != 403:
                raise
        else:
            result.append(unit.vehicle_id)
    return result


def with_physical_identity(db, user, profile):
    if user and user.activo and user.rol in ROLES:
        principal = SimpleNamespace(role=user.rol, user_id=user.id)
        units = physical_unit_ids(db, principal)
        profile.update(control_habilitado=bool(units) and physical_wss_enabled(), unidades_control=units)
    return profile
