import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { isApiError } from '../errors';
import { HttpVisionClient } from '../vision/http';

/**
 * PE12: `vision` duerme, y el primer llamado despues del reposo paga el
 * despertar. Estos tests fijan la politica: un fallo transitorio se reintenta
 * una vez, un rechazo determinista no, y el timeout nunca deja la peticion
 * colgada.
 */

interface Respuesta {
  status: number;
  body?: unknown;
}
type Responder = (intento: number) => Respuesta | 'silencio' | 'espera';

const abiertos: Array<() => Promise<void>> = [];

afterEach(async () => {
  await Promise.all(abiertos.splice(0).map((cerrar) => cerrar()));
});

async function arrancar(responder: Responder): Promise<{ url: string; pedidos: () => number }> {
  let intentos = 0;
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    intentos += 1;
    req.resume();
    const resultado = responder(intentos);
    if (resultado === 'silencio') return;
    if (resultado === 'espera') {
      // Responde tarde: el cliente ya habra abortado.
      setTimeout(() => {
        try {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end('{}');
        } catch {
          // el socket ya estaba cerrado por el abort del cliente
        }
      }, 300);
      return;
    }
    res.writeHead(resultado.status, { 'content-type': 'application/json' });
    res.end(resultado.body === undefined ? '' : JSON.stringify(resultado.body));
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address() as AddressInfo;

  abiertos.push(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );

  return { url: `http://127.0.0.1:${port}`, pedidos: () => intentos };
}

const ANALISIS = {
  embedding: [0.1, 0.2],
  color_lab: [10, 20, 30],
  calidad: { laplaciano: 42, brillo: 0.5, aceptable: true },
  recorte_key: 'tmp/recorte.jpg',
};

const FOTO = { bytes: Buffer.from('foto'), mime: 'image/jpeg' };

async function capturarError(promesa: Promise<unknown>): Promise<unknown> {
  try {
    await promesa;
  } catch (error) {
    return error;
  }
  throw new Error('se esperaba un error y la promesa resolvio');
}

function esVisionNoDisponible(error: unknown): boolean {
  return isApiError(error) && error.code === 'VISION_NO_DISPONIBLE' && error.status === 503;
}

describe('HttpVisionClient.analyze', () => {
  it('devuelve el analisis cuando vision responde 200', async () => {
    const servidor = await arrancar(() => ({ status: 200, body: ANALISIS }));
    const client = new HttpVisionClient(servidor.url);

    const result = await client.analyze(FOTO);

    expect(result.embedding).toEqual([0.1, 0.2]);
    expect(result.colorLab).toEqual([10, 20, 30]);
    expect(result.calidad).toEqual({ laplaciano: 42, brillo: 0.5, aceptable: true });
    expect(result.recorteKey).toBe('tmp/recorte.jpg');
    expect(servidor.pedidos()).toBe(1);
  });

  it('reintenta el 503 del arranque en frio y devuelve el segundo intento', async () => {
    const servidor = await arrancar((intento) =>
      intento === 1 ? { status: 503 } : { status: 200, body: ANALISIS },
    );
    const client = new HttpVisionClient(servidor.url);

    const result = await client.analyze(FOTO);

    expect(result.colorLab).toEqual([10, 20, 30]);
    expect(servidor.pedidos()).toBe(2);
  });

  it('mapea un 422 IMAGE_INVALID a IMAGEN_INVALIDA sin reintentar', async () => {
    const servidor = await arrancar(() => ({
      status: 422,
      body: { error: 'IMAGE_INVALID', message: 'calidad insuficiente' },
    }));
    const client = new HttpVisionClient(servidor.url);

    const error = await capturarError(client.analyze(FOTO));

    expect(
      isApiError(error) && error.code === 'IMAGEN_INVALIDA' && error.status === 422,
    ).toBe(true);
    expect(servidor.pedidos()).toBe(1);
  });

  it('no reintenta un 403 de acceso publico', async () => {
    const servidor = await arrancar(() => ({
      status: 403,
      body: { detail: { error: 'ACCESO_PUBLICO_NO_PERMITIDO' } },
    }));
    const client = new HttpVisionClient(servidor.url);

    const error = await capturarError(client.analyze(FOTO));

    expect(esVisionNoDisponible(error)).toBe(true);
    expect(servidor.pedidos()).toBe(1);
  });

  it('no reintenta el 501 de embed no implementado', async () => {
    const servidor = await arrancar(() => ({ status: 501 }));
    const client = new HttpVisionClient(servidor.url);

    const error = await capturarError(client.analyze(FOTO));

    expect(esVisionNoDisponible(error)).toBe(true);
    expect(servidor.pedidos()).toBe(1);
  });

  it('abandona tras dos 503 con VISION_NO_DISPONIBLE', async () => {
    const servidor = await arrancar(() => ({ status: 503 }));
    const client = new HttpVisionClient(servidor.url);

    const error = await capturarError(client.analyze(FOTO));

    expect(esVisionNoDisponible(error)).toBe(true);
    expect(servidor.pedidos()).toBe(2);
  });

  it('respeta el timeout por intento y no deja la peticion colgada', async () => {
    const servidor = await arrancar(() => 'espera');
    const client = new HttpVisionClient(servidor.url, 50);

    const error = await capturarError(client.analyze(FOTO));

    expect(esVisionNoDisponible(error)).toBe(true);
    expect(servidor.pedidos()).toBe(2);
  });
});

describe('HttpVisionClient.health', () => {
  it('lee el par de modelos y los backends de /ready', async () => {
    const servidor = await arrancar(() => ({
      status: 200,
      body: {
        status: 'ready',
        segmentacion: 'onnx',
        embedding: 'onnx',
        model_pair: {
          nombre: 'dino_v3_vitb16_ben2',
          seg_model_id: 'PramaLLC/BEN2',
          seg_input_size: 1024,
          seg_quant: 'fp32',
          embed_model_id: 'onnx-community/dinov3',
          embed_dim: 768,
          embed_pooling: 'cls',
        },
      },
    }));
    const client = new HttpVisionClient(servidor.url);

    const health = await client.health();

    expect(health.ready).toBe(true);
    expect(health.segmentacion).toBe('onnx');
    expect(health.embedding).toBe('onnx');
    expect(health.modelPair?.nombre).toBe('dino_v3_vitb16_ben2');
    expect(health.modelPair?.embed_dim).toBe(768);
  });

  it('un 503 en /ready sigue siendo alcanzable', async () => {
    const servidor = await arrancar(() => ({ status: 503, body: { status: 'not_ready' } }));
    const client = new HttpVisionClient(servidor.url);

    const health = await client.health();

    expect(health.reachable).toBe(true);
    expect(health.ready).toBe(false);
  });

  it('sin servicio el enlace consta roto', async () => {
    const client = new HttpVisionClient('http://127.0.0.1:1');

    const health = await client.health();

    expect(health.reachable).toBe(false);
    expect(health.ready).toBe(false);
  });
});
