# Los nombres se corresponden con el cableado y catálogo de Diana.
PHYSICAL_MAP = "diana-74hc595-v2"
ACCESSORY_CODES = (12, 13, 14, 15)
CODES = {
    1: ("AVANZAR", "ADELANTE"),
    2: ("RETROCEDER", "ATRAS"),
    3: ("GIRAR_ORUGAS_IZQUIERDA",),
    4: ("GIRAR_ORUGAS_DERECHA",),
    5: ("SUBIR_BRAZO",),
    6: ("BAJAR_BRAZO",),
    9: ("DETENER",),
    10: ("GIRAR_CABINA_IZQUIERDA",),
    11: ("GIRAR_CABINA_DERECHA",),
    12: ("ENCENDER_LUZ",),
    13: ("APAGAR_LUZ",),
    14: ("ENCENDER_MUSICA",),
    15: ("APAGAR_MUSICA",),
}

# Las filas antiguas conservan sus claves y descripciones. Solo cambia la traducción
# de las filas nuevas reservadas para el mapa v2.
VERSIONED_CODES = (3, 4, 10, 11, 12, 13, 14, 15)
STORAGE_CODES = {code: code + 100 if code in VERSIONED_CODES else code for code in CODES}
LOGICAL_CODES = {stored: code for code, stored in STORAGE_CODES.items()}


def logical_catalog_code(stored_code, name):
    code = LOGICAL_CODES.get(stored_code)
    return code if code is not None and name in CODES[code] else None
