import net from "node:net";
import { isAllowedLanPrinterHost, isValidPrinterPort } from "./validation";

export const MAX_ESCPOS_PAYLOAD_BYTES = 65_536;

export type NetworkPrintErrorCode =
  | "INVALID_PRINTER_CONFIG"
  | "PAYLOAD_TOO_LARGE"
  | "PRINTER_UNREACHABLE"
  | "PRINTER_TIMEOUT"
  | "PRINTER_WRITE_FAILED";

export class NetworkPrintError extends Error {
  readonly code: NetworkPrintErrorCode;

  constructor(code: NetworkPrintErrorCode, message: string) {
    super(message);
    this.name = "NetworkPrintError";
    this.code = code;
  }
}

export interface SendEscPosOverTcpOptions {
  host: string;
  port: number;
  payload: Uint8Array;
  connectTimeoutMs?: number;
  totalTimeoutMs?: number;
}

/**
 * Sends raw ESC/POS bytes to a local LAN thermal printer over TCP/9100 with
 * strict IPv4 SSRF validation, bounded payload size, and guaranteed socket cleanup.
 */
export function validateNetworkPrintRequest({
  host,
  port,
  payload,
}: Pick<SendEscPosOverTcpOptions, "host" | "port" | "payload">): void {
  if (!isAllowedLanPrinterHost(host) || !isValidPrinterPort(port)) {
    throw new NetworkPrintError(
      "INVALID_PRINTER_CONFIG",
      "La dirección o puerto de la impresora no es una IP local válida.",
    );
  }

  if (payload.byteLength === 0 || payload.byteLength > MAX_ESCPOS_PAYLOAD_BYTES) {
    throw new NetworkPrintError(
      "PAYLOAD_TOO_LARGE",
      "El recibo excede el tamaño máximo de impresión.",
    );
  }
}

export async function sendEscPosOverTcp({
  host,
  port,
  payload,
  connectTimeoutMs = 3000,
  totalTimeoutMs = 5000,
}: SendEscPosOverTcpOptions): Promise<{ bytesSent: number }> {
  validateNetworkPrintRequest({ host, port, payload });

  return new Promise<{ bytesSent: number }>((resolve, reject) => {
    let settled = false;
    let connected = false;
    const socket = net.createConnection({ host, port });

    const cleanup = () => {
      clearTimeout(connectTimer);
      clearTimeout(totalTimer);
      socket.removeAllListeners();
      if (!socket.destroyed) {
        socket.destroy();
      }
    };

    const fail = (code: NetworkPrintErrorCode, message: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new NetworkPrintError(code, message));
    };

    const succeed = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ bytesSent: payload.byteLength });
    };

    const connectTimer = setTimeout(() => {
      fail(
        "PRINTER_TIMEOUT",
        "La impresora no respondió al intentar conectar.",
      );
    }, connectTimeoutMs);

    const totalTimer = setTimeout(() => {
      fail(
        "PRINTER_TIMEOUT",
        "Se agotó el tiempo de espera al enviar el recibo a la impresora.",
      );
    }, totalTimeoutMs);

    socket.once("connect", () => {
      connected = true;
      clearTimeout(connectTimer);
      const buffer = Buffer.from(
        payload.buffer,
        payload.byteOffset,
        payload.byteLength,
      );
      socket.end(buffer, (err?: Error) => {
        if (err) {
          fail(
            "PRINTER_WRITE_FAILED",
            "No se pudieron enviar los datos a la impresora.",
          );
        }
      });
    });

    socket.once("finish", () => {
      succeed();
    });

    socket.once("close", (hadError) => {
      if (!settled && !hadError && connected) {
        succeed();
      }
    });

    socket.once("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "ETIMEDOUT") {
        fail("PRINTER_TIMEOUT", "Tiempo de espera agotado con la impresora.");
        return;
      }
      if (!connected) {
        fail(
          "PRINTER_UNREACHABLE",
          "No se pudo conectar con la impresora de red.",
        );
        return;
      }
      fail(
        "PRINTER_WRITE_FAILED",
        "Error de comunicación al imprimir en la impresora de red.",
      );
    });
  });
}
