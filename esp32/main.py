import sys
import machine
import ujson

# Configurar LED integrado (usualmente Pin 2 en ESP32)
led = machine.Pin(35, machine.Pin.OUT)

def procesar_comando(linea):
    try:
        datos = ujson.loads(linea)
        accion = datos.get("accion")

        if accion == "led":
            estado = datos.get("valor", 0)
            led.value(estado)
            print(ujson.dumps({"status": "ok", "led": estado}))

        elif accion == "instalar":
            nombre = datos.get("archivo", "app_usuario.py")
            codigo = datos.get("codigo", "")
            with open(nombre, "w") as f:
                f.write(codigo)
            print(ujson.dumps({"status": "instalado", "archivo": nombre}))

        elif accion == "ejecutar":
            modulo = datos.get("modulo", "app_usuario")
            if modulo in sys.modules:
                del sys.modules[modulo]
            __import__(modulo)
            print(ujson.dumps({"status": "ejecutado", "modulo": modulo}))

    except Exception as e:
        print(ujson.dumps({"status": "error", "detalle": str(e)}))

# Bucle principal de lectura por USB Serial
print(ujson.dumps({"status": "listo"}))
while True:
    linea = sys.stdin.readline()
    if linea:
        procesar_comando(linea.strip())
        if accion == "ping":
            print(ujson.dumps({"status": "pong", "firmware": "MicroPython OK"}))
