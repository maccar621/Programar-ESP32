let port = null;
let writer = null;
let reader = null;
let readableStreamClosed = null;
let writableStreamClosed = null;

const consola = document.getElementById('consola');
const badge = document.getElementById('estadoBadge');
const progreso = document.getElementById('progresoFlash');

function log(texto) {
    consola.innerHTML += `<div>> ${texto}</div>`;
    consola.scrollTop = consola.scrollHeight;
}

function setEstado(texto, color = "#eee") {
    badge.textContent = texto;
    badge.style.background = color;
}

log("Sistema web inicializado correctamente. Listo para conectar.");

// ==========================================
// 1. FLASHEO DE FIRMWARE (.BIN)
// ==========================================
document.getElementById('btnFlashear').addEventListener('click', async () => {
    const fileInput = document.getElementById('archivoBin');
    if (!fileInput.files.length) return alert("Selecciona primero un archivo firmware.bin");

    if (port) await desconectarPuerto();

    const file = fileInput.files[0];
    const readerFile = new FileReader();

    readerFile.onload = async (e) => {
        const firmwareData = e.target.result;
        try {
            log("Cargando librería esptool-js...");
            const { ESPLoader, Transport } = await import("https://esm.sh");

            log("Solicitando puerto USB para flasheo...");
            const flashPort = await navigator.serial.requestPort();
            const transport = new Transport(flashPort, true);
            
            const esploader = new ESPLoader({
                transport,
                baudrate: 460800,
                terminal: {
                    clean: () => {},
                    writeLine: (data) => log(data),
                    write: (data) => {}
                }
            });

            log("Conectando con bootloader (si no avanza, mantén PRG, pulsa RST y suelta PRG)...");
            const chip = await esploader.main();
            log(`Chip detectado: ${chip}`);

            progreso.style.display = "block";
            progreso.value = 0;

            await esploader.writeFlash({
                fileArray: [{ data: firmwareData, address: 0x0 }], // 0x0 para Heltec V3 (ESP32-S3)
                flashSize: "keep",
                eraseAll: true,
                compress: true,
                reportProgress: (fileIndex, written, total) => {
                    progreso.value = Math.round((written / total) * 100);
                }
            });

            log("Flasheo completado. Reiniciando placa...");
            await esploader.after("hard_reset");
            await transport.disconnect();
            log("¡Listo! Ahora pulsa 'Conectar ESP32 (USB)'.");
        } catch (err) {
            log("Error en flasheo: " + err.message);
        }
    };

    readerFile.readAsBinaryString(file);
});

// ==========================================
// 2. CONEXIÓN Y CHEQUEO DE MICROPYTHON
// ==========================================
document.getElementById('btnConectar').addEventListener('click', async () => {
    try {
        log("Abriendo selector de puertos USB...");
        port = await navigator.serial.requestPort();
        await port.open({ baudRate: 115200 });

        const encoder = new TextEncoderStream();
        writableStreamClosed = encoder.readable.pipeTo(port.writable);
        writer = encoder.writable.getWriter();

        setEstado("Conectado (USB)", "#b7f7c4");
        log("Puerto serie abierto a 115200 baudios.");
        leerDatos();
    } catch (err) {
        log("Error al conectar: " + err.message);
    }
});

document.getElementById('btnChequear').addEventListener('click', async () => {
    if (!writer) return log("Primero conecta el puerto USB.");
    log("Enviando ping a MicroPython...");
    await enviarComando({ accion: "ping" });
});

async function desconectarPuerto() {
    if (reader) { await reader.cancel(); await readableStreamClosed.catch(() => {}); reader = null; }
    if (writer) { await writer.close(); await writableStreamClosed; writer = null; }
    if (port) { await port.close(); port = null; }
    setEstado("Desconectado", "#eee");
    log("Puerto desconectado.");
}

document.getElementById('btnDesconectar').addEventListener('click', desconectarPuerto);

async function leerDatos() {
    const decoder = new TextDecoderStream();
    readableStreamClosed = port.readable.pipeTo(decoder.writable);
    reader = decoder.readable.getReader();

    let buffer = "";
    try {
        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += value;
            let lineas = buffer.split("\n");
            buffer = lineas.pop();
            for (let linea of lineas) {
                if (linea.trim()) {
                    log(linea.trim());
                    if (linea.includes("MicroPython") || linea.includes("pong") || linea.includes("listo")) {
                        setEstado("MicroPython Activo", "#8be9fd");
                    }
                }
                    try {
                        const resp = JSON.parse(linea.trim());
                        if (resp.status === "lista_apps") {
                            const select = document.getElementById('listaApps');
                            select.innerHTML = resp.archivos.length 
                                ? resp.archivos.map(a => `<option value="${a}">${a}</option>`).join("")
                                : `<option value="">(Sin apps guardadas)</option>`;
                        }
                    } catch (e) {}

            }
        }
    } catch (e) {
        log("Lectura finalizada.");
    }
}

// ==========================================
// 3. ENVÍO DE COMANDOS E INSTALACIÓN
// ==========================================
window.enviarComando = async function(objeto) {
    if (!writer) return log("Primero conecta el ESP32.");
    await writer.write(JSON.stringify(objeto) + "\n");
};

window.instalarPrograma = async function() {
    const codigo = document.getElementById('editorCodigo').value;
    await window.enviarComando({
        accion: "instalar",
        archivo: "app_usuario.py",
        codigo: codigo
    });
};

window.enviarOled = async function() {
    const texto = document.getElementById('textoOled').value;
    const lineas = texto.split("\n");
    await window.enviarComando({
        accion: "oled",
        lineas: lineas
    });
};
const CODIGO_SSD1306 = `from micropython import const
import framebuf

class SSD1306_I2C(framebuf.FrameBuffer):
    def __init__(self, width, height, i2c, addr=0x3C):
        self.width = width
        self.height = height
        self.i2c = i2c
        self.addr = addr
        self.temp = bytearray(2)
        self.write_list = [b"\\x40", None]
        self.pages = self.height // 8
        self.buffer = bytearray(self.pages * self.width)
        super().__init__(self.buffer, self.width, self.height, framebuf.MONO_VLSB)
        self.init_display()

    def write_cmd(self, cmd):
        self.temp[0] = 0x80
        self.temp[1] = cmd
        self.i2c.writeto(self.addr, self.temp)

    def init_display(self):
        for cmd in (0xAE, 0x20, 0x00, 0x40, 0xA1, 0xA8, self.height - 1, 0xC8, 0xD3, 0x00, 0xDA, 0x12, 0xD5, 0x80, 0xD9, 0xF1, 0xDB, 0x30, 0x81, 0xFF, 0xA4, 0xA6, 0x8D, 0x14, 0xAF):
            self.write_cmd(cmd)
        self.fill(0)
        self.show()

    def show(self):
        for cmd in (0x21, 0, self.width - 1, 0x22, 0, self.pages - 1):
            self.write_cmd(cmd)
        self.write_list[1] = self.buffer
        self.i2c.writevto(self.addr, self.write_list)
`;

const CODIGO_MAIN = `import sys, os, time, machine, ujson
from ssd1306 import SSD1306_I2C

led = machine.Pin(35, machine.Pin.OUT)
vext = machine.Pin(36, machine.Pin.OUT)
vext.value(0)
time.sleep(0.05)

rst_oled = machine.Pin(21, machine.Pin.OUT)
rst_oled.value(0)
time.sleep(0.05)
rst_oled.value(1)

i2c = machine.SoftI2C(scl=machine.Pin(18), sda=machine.Pin(17))
oled = SSD1306_I2C(128, 64, i2c)

def mostrar_oled(lineas):
    oled.fill(0)
    for idx, texto in enumerate(lineas[:5]):
        oled.text(str(texto)[:16], 0, idx * 12)
    oled.show()

mostrar_oled(["Heltec V3 Listo", "Esperando Web..."])

def listar_apps():
    archivos = [f for f in os.listdir() if f.endswith(".py") and f not in ("main.py", "boot.py", "ssd1306.py")]
    print(ujson.dumps({"status": "lista_apps", "archivos": archivos}))

def procesar_comando(linea):
    try:
        datos = ujson.loads(linea)
        accion = datos.get("accion")
        if accion == "ping":
            print(ujson.dumps({"status": "pong", "placa": "Heltec V3"}))
        elif accion == "led":
            estado = datos.get("valor", 0)
            led.value(estado)
            print(ujson.dumps({"status": "ok", "led": estado}))
        elif accion == "oled":
            lineas = datos.get("lineas", [])
            mostrar_oled(lineas)
            print(ujson.dumps({"status": "ok", "oled": lineas}))
        elif accion == "listar":
            listar_apps()
        elif accion == "instalar":
            nombre = datos.get("archivo", "app_usuario.py")
            if not nombre.endswith(".py"):
                nombre += ".py"
            codigo = datos.get("codigo", "")
            with open(nombre, "w") as f:
                f.write(codigo)
            mostrar_oled(["App Instalada:", nombre])
            print(ujson.dumps({"status": "instalado", "archivo": nombre}))
            listar_apps()
        elif accion == "ejecutar":
            nombre = datos.get("archivo", "")
            modulo = nombre.replace(".py", "")
            if modulo in sys.modules:
                del sys.modules[modulo]
            mostrar_oled(["Ejecutando:", nombre])
            __import__(modulo)
            print(ujson.dumps({"status": "ejecutado", "archivo": nombre}))
        elif accion == "borrar":
            nombre = datos.get("archivo", "")
            if nombre in os.listdir() and nombre not in ("main.py", "ssd1306.py"):
                os.remove(nombre)
                mostrar_oled(["App Borrada:", nombre])
                print(ujson.dumps({"status": "borrado", "archivo": nombre}))
                listar_apps()
    except Exception as e:
        print(ujson.dumps({"status": "error", "detalle": str(e)}))

print(ujson.dumps({"status": "listo"}))
listar_apps()
while True:
    linea = sys.stdin.readline()
    if linea:
        procesar_comando(linea.strip())
`;

// Función auxiliar para enviar archivos largos por REPL sin saturar el buffer
async function subirArchivoPorBloques(nombreArchivo, contenido) {
    const b64 = btoa(contenido);
    await writer.write(`f = open('${nombreArchivo}', 'wb')\r\n`);
    await new Promise(r => setTimeout(r, 80));
    
    const tamanoBloque = 120;
    for (let i = 0; i < b64.length; i += tamanoBloque) {
        const trozo = b64.slice(i, i + tamanoBloque);
        await writer.write(`f.write(ubinascii.a2b_base64('${trozo}'))\r\n`);
        await new Promise(r => setTimeout(r, 60));
    }
    await writer.write(`f.close(); print('OK_${nombreArchivo}')\r\n`);
    await new Promise(r => setTimeout(r, 100));
}

document.getElementById('btnInstalarBase').addEventListener('click', async () => {
    if (!writer) return alert("Primero conecta el ESP32.");
    log("Instalando sistema base en bloques seguros (tarda ~3 segundos)...");
    
    await writer.write("\x03\x03\r\n");
    await new Promise(r => setTimeout(r, 200));
    await writer.write("import ubinascii\r\n");
    await new Promise(r => setTimeout(r, 100));

    await subirArchivoPorBloques("ssd1306.py", CODIGO_SSD1306);
    await subirArchivoPorBloques("main.py", CODIGO_MAIN);

    log("Reiniciando placa para arrancar main.py...");
    await writer.write("\x04");
});

// Funciones del gestor de múltiples apps
window.instalarPrograma = async function() {
    let nombre = document.getElementById('nombreArchivo').value.trim();
    if (!nombre) return alert("Escribe un nombre para el archivo (ej. sensor.py)");
    const codigo = document.getElementById('editorCodigo').value;
    await window.enviarComando({
        accion: "instalar",
        archivo: nombre,
        codigo: codigo
    });
};

window.ejecutarAppSeleccionada = async function() {
    const select = document.getElementById('listaApps');
    if (!select.value) return alert("Selecciona una aplicación de la lista.");
    await window.enviarComando({ accion: "ejecutar", archivo: select.value });
};

window.borrarAppSeleccionada = async function() {
    const select = document.getElementById('listaApps');
    if (!select.value) return alert("Selecciona una aplicación para borrar.");
    if (confirm(`¿Eliminar ${select.value} del ESP32?`)) {
        await window.enviarComando({ accion: "borrar", archivo: select.value });
    }
};

window.enviarOled = async function() {
    const texto = document.getElementById('textoOled').value;
    await window.enviarComando({ accion: "oled", lineas: texto.split("\n") });
};
