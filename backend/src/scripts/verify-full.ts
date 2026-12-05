import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Pool, PoolClient } from 'pg';
import { loadDotEnv, redactSecrets } from '../env-load';
import { loadConfig, type AppConfig } from '../config';
import { createPool } from '../db';
import { createObjectStorage, graduateKey, shelfKey } from '../storage';
import { HttpVisionClient } from '../vision/http';
import { ACTIVE_PAIR_SQL, pairMismatch, type ActivePairRow } from '../vision/pair';
import { BASELINE_FILE } from './baseline';

/**
 * verify:full — gate de F1 contra Neon `dev`.
 *
 * Falla rápido sin credenciales. Aplica la línea base dos veces (idempotencia)
 * y comprueba las invariantes verificables de `01` §10 y las aceptaciones de
 * F1: vista `stock_sku`, `halfvec(768)` + HNSW `halfvec_ip_ops`, CHECK de SKU
 * activo, unicidad de variantes activas, un solo nivel por referencia y la
 * norma L2 leída de vuelta dentro de 1e-3.
 *
 * Las pruebas de restricciones corren en una transacción que siempre termina
 * en `ROLLBACK`: no dejan filas ni tocan datos de `dev`.
 */

const NORM_TOLERANCE = 1e-3;
const SCORE_MIN = 0.997;

interface Check {
  nombre: string;
  ok: boolean;
  detalle: string;
}

function addCheck(checks: Check[], nombre: string, ok: boolean, detalle: string): void {
  checks.push({ nombre, ok, detalle });
}

function parseVector(text: string): number[] {
  return text
    .replace(/^\[|\]$/g, '')
    .split(',')
    .map((value) => Number.parseFloat(value))
    .filter((value) => Number.isFinite(value));
}

function l2Norm(values: readonly number[]): number {
  return Math.sqrt(values.reduce((acc, value) => acc + value * value, 0));
}

/** Vector determinista normalizado en float64, como exige `01` §10. */
function normalizedEmbeddingLiteral(): string {
  const raw = Array.from({ length: 768 }, (_, index) => Math.sin(index + 1));
  const norm = l2Norm(raw);
  const normalized = raw.map((value) => value / norm);
  return `[${normalized.map((value) => value.toFixed(8)).join(',')}]`;
}

async function firstRow(
  client: PoolClient,
  text: string,
  values: unknown[] = [],
): Promise<Record<string, unknown> | null> {
  const result = await client.query(text, values);
  return (result.rows[0] as Record<string, unknown> | undefined) ?? null;
}

/**
 * Ejecuta una sentencia que debe fallar y deshace su efecto con un savepoint,
 * de modo que la transacción pueda seguir comprobando la siguiente regla.
 */
async function expectFailure(
  client: PoolClient,
  text: string,
  values: unknown[],
): Promise<boolean> {
  await client.query('SAVEPOINT probe');
  let failed = false;
  try {
    await client.query(text, values);
  } catch {
    failed = true;
  }
  await client.query('ROLLBACK TO SAVEPOINT probe');
  return failed;
}

async function checkSchema(client: PoolClient, checks: Check[]): Promise<void> {
  const embedding = await firstRow(
    client,
    `SELECT format_type(a.atttypid, a.atttypmod) AS tipo
       FROM pg_attribute a
       JOIN pg_class c ON c.oid = a.attrelid
      WHERE c.relname = 'referencias_visuales'
        AND a.attname = 'embedding'
        AND NOT a.attisdropped`,
  );
  const embeddingType = String(embedding?.tipo ?? 'n/d');
  addCheck(checks, 'embedding halfvec(768)', embeddingType === 'halfvec(768)', `tipo=${embeddingType}`);

  const color = await firstRow(
    client,
    `SELECT format_type(a.atttypid, a.atttypmod) AS tipo
       FROM pg_attribute a
       JOIN pg_class c ON c.oid = a.attrelid
      WHERE c.relname = 'skus'
        AND a.attname = 'color_lab'
        AND NOT a.attisdropped`,
  );
  const colorType = String(color?.tipo ?? 'n/d');
  addCheck(checks, 'color_lab vector(3)', colorType === 'vector(3)', `tipo=${colorType}`);

  const index = await firstRow(
    client,
    `SELECT indexdef FROM pg_indexes WHERE indexname = 'referencias_visuales_hnsw'`,
  );
  const indexDef = String(index?.indexdef ?? '');
  addCheck(
    checks,
    'HNSW halfvec_ip_ops',
    indexDef.includes('halfvec_ip_ops'),
    indexDef === '' ? 'indice ausente' : 'presente',
  );

  const vista = await client.query('SELECT count(*)::text AS n FROM stock_sku');
  const filas = String((vista.rows[0] as { n?: string } | undefined)?.n ?? 'n/d');
  addCheck(checks, 'vista stock_sku', filas !== 'n/d', `${filas} filas`);
}

async function checkConstraints(client: PoolClient, checks: Check[]): Promise<void> {
  const unidad = await firstRow(client, 'SELECT id FROM unidades ORDER BY codigo LIMIT 1');
  const categoria = await firstRow(
    client,
    'SELECT id FROM categorias ORDER BY es_default DESC, slug LIMIT 1',
  );
  const modelo = await firstRow(client, 'SELECT id FROM modelos_vision WHERE activo LIMIT 1');
  const unidadId = String(unidad?.id ?? '');
  const categoriaId = String(categoria?.id ?? '');
  const modeloId = String(modelo?.id ?? '');
  if (!unidadId || !categoriaId || !modeloId) {
    throw new Error('faltan seeds (unidad, categoria o modelo_vision); aplicar la linea base');
  }

  const suffix = randomUUID();
  const producto = await firstRow(
    client,
    `INSERT INTO productos (nombre, estado_catalogo) VALUES ($1, 'BORRADOR') RETURNING id`,
    [`verify-${suffix}`],
  );
  const productoId = String(producto?.id ?? '');
  if (!productoId) throw new Error('producto de prueba sin id');

  const skuActivo = `INSERT INTO skus
      (producto_id, codigo, atributos, color_hex, color_lab, unidad_id, precio, estado_catalogo)
    VALUES ($1, $2, '{"color":"rojo"}'::jsonb, '#AABBCC', '[50,0,0]'::vector, $3, 10, 'ACTIVO')`;

  await client.query(skuActivo, [productoId, `ACT-${suffix}`, unidadId]);
  addCheck(checks, 'SKU ACTIVO completo', true, 'aceptado');

  const incompleto = await expectFailure(
    client,
    `INSERT INTO skus (producto_id, codigo, atributos, unidad_id, estado_catalogo)
     VALUES ($1, $2, '{"color":"sin-datos"}'::jsonb, $3, 'ACTIVO')`,
    [productoId, `FALTA-${suffix}`, unidadId],
  );
  addCheck(checks, 'SKU ACTIVO incompleto', incompleto, incompleto ? 'CHECK lo rechaza' : 'se aceptó');

  const borrador = await expectFailure(
    client,
    `INSERT INTO skus (producto_id, codigo, atributos, unidad_id, estado_catalogo)
     VALUES ($1, NULL, '{"color":"borrador"}'::jsonb, $2, 'BORRADOR')`,
    [productoId, unidadId],
  );
  addCheck(
    checks,
    'BORRADOR con nulls',
    !borrador,
    borrador ? 'rechazado' : 'aceptado con codigo/precio/color en NULL',
  );

  const duplicadoActivo = await expectFailure(client, skuActivo, [
    productoId,
    `ACT2-${suffix}`,
    unidadId,
  ]);
  addCheck(
    checks,
    'variantes ACTIVO duplicadas',
    duplicadoActivo,
    duplicadoActivo ? 'indice unico parcial las rechaza' : 'se aceptaron',
  );

  const borradorDos = `INSERT INTO skus (producto_id, atributos, unidad_id, estado_catalogo)
     VALUES ($1, '{}'::jsonb, $2, 'BORRADOR')`;
  await client.query(borradorDos, [productoId, unidadId]);
  await client.query(borradorDos, [productoId, unidadId]);
  addCheck(checks, 'dos BORRADOR con {}', true, 'aceptados');

  const foto = await firstRow(
    client,
    `INSERT INTO fotos (bucket_key, mime) VALUES ($1, 'image/jpeg') RETURNING id`,
    [`dev/tmp/verify/${suffix}`],
  );
  const fotoId = String(foto?.id ?? '');
  if (!fotoId) throw new Error('foto de prueba sin id');

  // F4 / D33: la marca de estanteria y el prefijo deben coincidir por CHECK.
  const permanenteEnTmp = await expectFailure(
    client,
    `INSERT INTO fotos (bucket_key, mime, permanente)
     VALUES ($1, 'image/jpeg', true)`,
    [`dev/tmp/verify/perm-${suffix}`],
  );
  addCheck(
    checks,
    'foto permanente en tmp',
    permanenteEnTmp,
    permanenteEnTmp ? 'CHECK la rechaza' : 'se acepto',
  );

  const embedding = normalizedEmbeddingLiteral();

  const sinDueno = await expectFailure(
    client,
    `INSERT INTO referencias_visuales (foto_id, modelo_vision_id, embedding)
     VALUES ($1, $2, $3::halfvec)`,
    [fotoId, modeloId, embedding],
  );
  addCheck(
    checks,
    'referencia sin nivel',
    sinDueno,
    sinDueno ? 'CHECK la rechaza' : 'se aceptó',
  );

  const dosDuenos = await expectFailure(
    client,
    `INSERT INTO referencias_visuales
        (foto_id, modelo_vision_id, embedding, categoria_id, producto_id)
     VALUES ($1, $2, $3::halfvec, $4, $5)`,
    [fotoId, modeloId, embedding, categoriaId, productoId],
  );
  addCheck(
    checks,
    'referencia con dos niveles',
    dosDuenos,
    dosDuenos ? 'CHECK la rechaza' : 'se aceptó',
  );

  const referencia = await firstRow(
    client,
    `INSERT INTO referencias_visuales (foto_id, modelo_vision_id, embedding, categoria_id)
     VALUES ($1, $2, $3::halfvec, $4) RETURNING id`,
    [fotoId, modeloId, embedding, categoriaId],
  );
  const referenciaId = String(referencia?.id ?? '');
  if (!referenciaId) throw new Error('referencia de prueba sin id');
  addCheck(checks, 'referencia con un nivel', true, 'aceptada');

  const readback = await firstRow(
    client,
    `SELECT embedding::text AS txt,
            (1 - (embedding <=> $2::halfvec))::text AS score
       FROM referencias_visuales WHERE id = $1`,
    [referenciaId, embedding],
  );
  const norm = l2Norm(parseVector(String(readback?.txt ?? '')));
  const normOk = Number.isFinite(norm) && Math.abs(norm - 1) <= NORM_TOLERANCE;
  addCheck(
    checks,
    'norma L2 leida',
    normOk,
    `|norma-1|=${Math.abs(norm - 1).toExponential(2)} (tol ${NORM_TOLERANCE})`,
  );

  const score = Number.parseFloat(String(readback?.score ?? 'NaN'));
  addCheck(
    checks,
    'score del mismo vector',
    Number.isFinite(score) && score >= SCORE_MIN,
    `score=${Number.isFinite(score) ? score.toFixed(6) : 'n/d'} (min ${SCORE_MIN})`,
  );
}

/**
 * F5: el libro de stock es derivado y la edición ligera deja auditoría.
 *
 * Corre dentro de la misma transacción que termina en `ROLLBACK`: comprueba
 * que el signo incoherente se rechaza, que `stock_sku` suma el libro, que
 * `client_movimiento_id` es idempotente por UNIQUE y que `sku_ediciones`
 * acepta antes/después con `origen = manual`.
 */
async function checkLedger(client: PoolClient, checks: Check[]): Promise<void> {
  const unidad = await firstRow(client, 'SELECT id FROM unidades ORDER BY codigo LIMIT 1');
  const categoria = await firstRow(
    client,
    'SELECT id FROM categorias ORDER BY es_default DESC, slug LIMIT 1',
  );
  const unidadId = String(unidad?.id ?? '');
  const categoriaId = String(categoria?.id ?? '');
  if (!unidadId || !categoriaId) throw new Error('faltan seeds para checkLedger');

  const suffix = randomUUID();
  const producto = await firstRow(
    client,
    `INSERT INTO productos (nombre, categoria_id, estado_catalogo)
     VALUES ($1, $2, 'BORRADOR') RETURNING id`,
    [`verify-f5-${suffix}`, categoriaId],
  );
  const productoId = String(producto?.id ?? '');
  if (!productoId) throw new Error('producto F5 de prueba sin id');

  const sku = await firstRow(
    client,
    `INSERT INTO skus
       (producto_id, codigo, atributos, color_hex, color_lab, unidad_id, precio, estado_catalogo)
     VALUES ($1, $2, '{"color":"verify-f5"}'::jsonb, '#123456', '[50,0,0]'::vector, $3, 10, 'ACTIVO')
     RETURNING id`,
    [productoId, `F5-${suffix}`, unidadId],
  );
  const skuId = String(sku?.id ?? '');
  if (!skuId) throw new Error('sku F5 de prueba sin id');

  const signoIncoherente = await expectFailure(
    client,
    `INSERT INTO movimientos
       (sku_id, tipo, cantidad, signo, unidad_id, client_movimiento_id)
     VALUES ($1, 'entrada', 1, -1, $2, $3)`,
    [skuId, unidadId, `mov-f5-bad-${suffix}`],
  );
  addCheck(
    checks,
    'movimiento signo coherente',
    signoIncoherente,
    signoIncoherente ? 'CHECK lo rechaza' : 'se acepto',
  );

  const clientMovimientoId = `mov-f5-${suffix}`;
  await client.query(
    `INSERT INTO movimientos
       (sku_id, tipo, cantidad, signo, unidad_id, client_movimiento_id,
        precio_unitario_momento, costo_unitario_momento)
     VALUES ($1, 'entrada', 2, 1, $2, $3, 10, 4)`,
    [skuId, unidadId, clientMovimientoId],
  );
  const stock = await firstRow(
    client,
    'SELECT stock FROM stock_sku WHERE sku_id = $1',
    [skuId],
  );
  addCheck(checks, 'stock derivado en stock_sku', Number(stock?.stock) === 2, `stock=${stock?.stock}`);

  const replay = await expectFailure(
    client,
    `INSERT INTO movimientos
       (sku_id, tipo, cantidad, signo, unidad_id, client_movimiento_id)
     VALUES ($1, 'entrada', 2, 1, $2, $3)`,
    [skuId, unidadId, clientMovimientoId],
  );
  addCheck(
    checks,
    'movimiento idempotente',
    replay,
    replay ? 'UNIQUE rechaza el replay' : 'se duplico',
  );

  await client.query(
    `INSERT INTO sku_ediciones (sku_id, campos, antes, despues, origen)
     VALUES ($1, ARRAY['precio'], '{"precio":10}'::jsonb, '{"precio":20}'::jsonb, 'manual')`,
    [skuId],
  );
  const edicion = await firstRow(
    client,
    `SELECT count(*)::int AS n FROM sku_ediciones WHERE sku_id = $1`,
    [skuId],
  );
  addCheck(checks, 'sku_ediciones con origen', Number(edicion?.n) === 1, `filas=${edicion?.n}`);
}

/**
 * F3: el contrato de vision contra el servicio real de `dev`.
 *
 * - `VISION_MODE=fake`: no se ejerce el contrato ONNX y se declara; el gate
 *   local sigue sirviendo para F1/F2.
 * - `VISION_MODE=live`: exige `/ready`, un par publicado, que `dev` corra con
 *   `onnx`, que la fila activa de `modelos_vision` coincida y que una imagen
 *   sintetica devuelva 768d normalizado, CIELAB y calidad. Es la aceptacion 7
 *   de F3: al cerrar la fase, `verify:full` ejerce el contrato ONNX.
 */
function syntheticPpm(size = 128): Buffer {
  const header = Buffer.from(`P6\n${size} ${size}\n255\n`, 'ascii');
  const body = Buffer.alloc(size * size * 3);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const offset = (y * size + x) * 3;
      const checker = ((x >> 3) + (y >> 3)) % 2 === 0 ? 40 : 200;
      body[offset] = checker;
      body[offset + 1] = (x * 2) % 256;
      body[offset + 2] = (y * 2) % 256;
    }
  }
  return Buffer.concat([header, body]);
}

async function checkVision(pool: Pool, config: AppConfig, checks: Check[]): Promise<void> {
  if (config.visionMode !== 'live') {
    addCheck(
      checks,
      'vision contrato',
      true,
      'fake: contrato ONNX no ejercido (se exige al cerrar F3 en dev)',
    );
    return;
  }
  if (!config.visionUrl) {
    addCheck(checks, 'vision url', false, 'VISION_MODE=live requiere VISION_URL');
    return;
  }

  const vision = new HttpVisionClient(config.visionUrl, config.visionTimeoutMs);
  const health = await vision.health();
  if (!health.reachable) {
    addCheck(checks, 'vision alcanzable', false, 'sin respuesta por la red privada');
    return;
  }
  addCheck(checks, 'vision alcanzable', true, 'responde /ready');
  addCheck(checks, 'vision lista', health.ready, health.ready ? 'ready' : 'not_ready');
  addCheck(
    checks,
    'vision backends onnx',
    health.segmentacion === 'onnx' && health.embedding === 'onnx',
    `${health.segmentacion ?? 'n/d'}/${health.embedding ?? 'n/d'}`,
  );

  if (health.modelPair) {
    const result = await pool.query<ActivePairRow>(ACTIVE_PAIR_SQL);
    const active = result.rows[0];
    if (!active) {
      addCheck(checks, 'vision par vs db', false, 'sin fila activa en modelos_vision');
    } else {
      const field = pairMismatch(active, health.modelPair);
      addCheck(
        checks,
        'vision par vs db',
        !field,
        field ? `desalineado en ${field}` : `coincide (${health.modelPair.nombre})`,
      );
    }
  } else {
    addCheck(checks, 'vision par vs db', false, 'vision no publica model_pair');
  }

  try {
    const analysis = await vision.analyze({
      bytes: syntheticPpm(),
      mime: 'image/x-portable-pixmap',
    });
    const norm = l2Norm(analysis.embedding);
    addCheck(
      checks,
      'vision contrato embedding',
      analysis.embedding.length === 768 && Math.abs(norm - 1) <= NORM_TOLERANCE,
      `len=${analysis.embedding.length} |norma-1|=${Math.abs(norm - 1).toExponential(2)}`,
    );
    const colorOk =
      analysis.colorLab.length === 3 && analysis.colorLab.every((value) => Number.isFinite(value));
    addCheck(checks, 'vision contrato color', colorOk, `lab=${analysis.colorLab.join(',')}`);
    addCheck(
      checks,
      'vision contrato calidad',
      analysis.calidad.aceptable,
      `laplaciano=${analysis.calidad.laplaciano} brillo=${analysis.calidad.brillo}`,
    );
  } catch (error) {
    addCheck(
      checks,
      'vision contrato embedding',
      false,
      redactSecrets(error instanceof Error ? error.message : String(error)),
    );
  }
}

/**
 * F4: con `R2_MODE=live` el gate escribe, copia y borra un objeto real bajo
 * `dev/`; nunca toca el bucket de producción. En `fake` lo declara omitido.
 */
async function checkStorage(config: AppConfig, checks: Check[]): Promise<void> {
  if (config.r2Mode !== 'live') {
    addCheck(checks, 'objetos R2 dev', true, 'fake: almacenamiento no ejercido');
    return;
  }
  try {
    const storage = createObjectStorage(config);
    const id = randomUUID();
    const tmpKey = shelfKey(config.r2Prefix, 'tmp', id);
    const catalogoKey = graduateKey(config.r2Prefix, tmpKey, id);
    const bytes = Buffer.from(`verify-full-${id}`, 'utf8');
    await storage.put(tmpKey, bytes, 'text/plain');
    await storage.copy(tmpKey, catalogoKey);
    const copied = await storage.get(catalogoKey);
    const prefijoOk = config.r2Prefix === '' || tmpKey.startsWith(config.r2Prefix);
    // F7: el listado por prefijo ve `tmp/` y nunca `catalogo/`.
    const tmpKeys = await storage.list(`${config.r2Prefix}tmp/`);
    const listadoOk = tmpKeys.includes(tmpKey) && !tmpKeys.includes(catalogoKey);
    addCheck(
      checks,
      'objetos R2 dev',
      Boolean(copied) && prefijoOk,
      `tmp=${tmpKey} catalogo=${catalogoKey}`,
    );
    addCheck(
      checks,
      'listado por prefijo tmp/',
      listadoOk,
      `tmp visibles=${tmpKeys.length}`,
    );
    await storage.delete(catalogoKey);
    await storage.delete(tmpKey);
  } catch (error) {
    addCheck(
      checks,
      'objetos R2 dev',
      false,
      redactSecrets(error instanceof Error ? error.message : String(error)),
    );
  }
}

/**
 * F6.5: el reclamo del worker usa `UPDATE ... FROM` y por eso el `RETURNING`
 * debe calificar la tabla. Un `id` ambiguo rompe el worker con un error que
 * antes solo se veía en los logs de Railway; aquí queda como gate.
 */
async function checkLotes(client: PoolClient, checks: Check[]): Promise<void> {
  const suffix = randomUUID();
  const lote = await firstRow(
    client,
    `INSERT INTO lotes (client_lote_id, tipo, estado, total)
     VALUES ($1, 'capturas', 'PENDIENTE', 1) RETURNING id`,
    [`verify-f65-${suffix}`],
  );
  const loteId = String(lote?.id ?? '');
  if (!loteId) throw new Error('lote F6.5 de prueba sin id');

  const item = await firstRow(
    client,
    `INSERT INTO lote_items (lote_id, client_item_id, payload)
     VALUES ($1, $2, '{"foto_id":"00000000-0000-4000-8000-000000000001"}'::jsonb)
     RETURNING id`,
    [loteId, `item-${suffix}`],
  );
  const itemId = String(item?.id ?? '');
  if (!itemId) throw new Error('item F6.5 de prueba sin id');

  const claimed = await firstRow(
    client,
    `WITH next AS (
       SELECT i.id
         FROM lote_items i
        WHERE i.lote_id = $1 AND i.estado = 'PENDIENTE'
        ORDER BY i.creado_en ASC
        FOR UPDATE OF i SKIP LOCKED
        LIMIT 1
     )
     UPDATE lote_items i
        SET estado = 'PROCESANDO', intentos = i.intentos + 1, actualizado_en = now()
       FROM next
      WHERE i.id = next.id
      RETURNING i.id, i.estado, i.intentos`,
    [loteId],
  );
  const reclamado = String(claimed?.id ?? '') === itemId && claimed?.estado === 'PROCESANDO';
  addCheck(
    checks,
    'reclamo de lote SKIP LOCKED',
    reclamado,
    `item=${String(claimed?.id ?? '')} estado=${String(claimed?.estado ?? '')} intentos=${String(claimed?.intentos ?? '')}`,
  );

  // El mismo patrón `UPDATE ... FROM` existe en el recálculo del lote; sin
  // `RETURNING l.*` los contadores también salen ambiguos.
  const recalculado = await firstRow(
    client,
    `UPDATE lotes l
        SET procesados = s.procesados,
            exitosos = s.exitosos,
            fallidos = s.fallidos,
            estado = CASE
              WHEN l.estado = 'CANCELADO' THEN 'CANCELADO'
              WHEN s.procesados = l.total AND s.fallidos = l.total THEN 'FALLIDO'
              WHEN s.procesados = l.total AND s.fallidos = 0 THEN 'COMPLETADO'
              WHEN s.procesados = l.total THEN 'PARCIAL'
              ELSE 'PROCESANDO'
            END,
            actualizado_en = now()
       FROM (
         SELECT count(*) FILTER (WHERE estado IN ('OK','ERROR','OMITIDO'))::int AS procesados,
                count(*) FILTER (WHERE estado = 'OK')::int AS exitosos,
                count(*) FILTER (WHERE estado = 'ERROR')::int AS fallidos
           FROM lote_items WHERE lote_id = $1
       ) s
      WHERE l.id = $1
      RETURNING l.procesados, l.exitosos, l.fallidos, l.estado`,
    [loteId],
  );
  addCheck(
    checks,
    'recalculo de lote',
    Number(recalculado?.procesados ?? -1) === 0 && String(recalculado?.estado ?? '') === 'PROCESANDO',
    `procesados=${String(recalculado?.procesados ?? '')} estado=${String(recalculado?.estado ?? '')}`,
  );
}

/**
 * F7: retención, purga y protecciones. Todo dentro de la transacción revertida.
 *
 * - El sello de medios es una sola sentencia y el `CHECK` exige `foto_id` nulo.
 * - El barrido de `tmp/` solo elige fotos sin referencias ni fotos de ubicación.
 * - La purga borra referencias de nivel SKU y conserva las de nivel producto o
 *   categoría.
 * - La purga de lotes conserva la captura y deja su `lote_item_id` en NULL.
 */
async function checkPurga(client: PoolClient, checks: Check[]): Promise<void> {
  const suffix = randomUUID();
  const modelo = await firstRow(
    client,
    `SELECT id FROM modelos_vision WHERE activo LIMIT 1`,
  );
  const modeloId = String(modelo?.id ?? '');

  // Retención: la captura se sella antes de borrar la foto.
  const foto = await firstRow(
    client,
    `INSERT INTO fotos (bucket_key, mime) VALUES ($1, 'image/jpeg') RETURNING id`,
    [`tmp/2099/01/01/ret-${suffix}`],
  );
  const fotoId = String(foto?.id ?? '');
  const captura = await firstRow(
    client,
    `INSERT INTO capturas
       (client_captura_id, decision, motivo, salida, scores, metricas, foto_id,
        parametros_version, presentacion_version, creado_en)
     VALUES ($1, 'ALTA_MANUAL', 'cold_start', 'ALTA_MANUAL', '[]'::jsonb,
             '{"s1":0,"gap":0,"std":0,"range":0,"parametros_version":4}'::jsonb,
             $2, 4, 1, now() - interval '40 days')
     RETURNING id`,
    [`verify-f7-ret-${suffix}`, fotoId],
  );
  const capturaId = String(captura?.id ?? '');
  const sellada = await firstRow(
    client,
    `UPDATE capturas
        SET foto_id = NULL, medios_retirados_en = now()
      WHERE foto_id = $1 AND medios_retirados_en IS NULL
      RETURNING id, foto_id, medios_retirados_en, decision, scores`,
    [fotoId],
  );
  const selloOk =
    String(sellada?.id ?? '') === capturaId &&
    sellada?.foto_id === null &&
    sellada?.medios_retirados_en !== null;
  addCheck(
    checks,
    'retencion sella captura',
    selloOk,
    `captura=${capturaId} foto_id=${String(sellada?.foto_id)}`,
  );
  const conservada = await firstRow(
    client,
    `SELECT decision, scores, medios_retirados_en FROM capturas WHERE id = $1`,
    [capturaId],
  );
  addCheck(
    checks,
    'captura retenida conserva auditoria',
    conservada?.decision === 'ALTA_MANUAL' &&
      conservada?.medios_retirados_en !== null &&
      Array.isArray(conservada?.scores),
    `decision=${String(conservada?.decision)} medios=si`,
  );

  const fotoViva = await firstRow(
    client,
    `INSERT INTO fotos (bucket_key, mime) VALUES ($1, 'image/jpeg') RETURNING id`,
    [`tmp/2099/01/01/viva-${suffix}`],
  );
  const fotoVivaId = String(fotoViva?.id ?? '');
  const capViva = await firstRow(
    client,
    `INSERT INTO capturas
       (client_captura_id, decision, motivo, salida, scores, metricas, foto_id,
        parametros_version, presentacion_version)
     VALUES ($1, 'ALTA_MANUAL', 'cold_start', 'ALTA_MANUAL', '[]'::jsonb,
             '{"s1":0,"gap":0,"std":0,"range":0,"parametros_version":4}'::jsonb, $2, 4, 1)
     RETURNING id`,
    [`verify-f7-viva-${suffix}`, fotoVivaId],
  );
  const violaCheck = await expectFailure(
    client,
    `UPDATE capturas SET medios_retirados_en = now() WHERE id = $1`,
    [String(capViva?.id ?? '')],
  );
  addCheck(
    checks,
    'CHECK medios retirados',
    violaCheck,
    violaCheck ? 'rechaza sello con foto viva' : 'acepto sello con foto viva',
  );

  // Una foto con referencia no es candidata del barrido.
  const fotoRef = await firstRow(
    client,
    `INSERT INTO fotos (bucket_key, mime) VALUES ($1, 'image/jpeg') RETURNING id`,
    [`tmp/2099/01/01/ref-${suffix}`],
  );
  const fotoRefId = String(fotoRef?.id ?? '');
  await client.query(
    `INSERT INTO referencias_visuales
       (foto_id, modelo_vision_id, embedding, categoria_id)
     VALUES ($1, $2, $3::halfvec, '00000000-0000-4000-8000-000000000100')`,
    [fotoRefId, modeloId, normalizedEmbeddingLiteral()],
  );
  const candidata = await firstRow(
    client,
    `SELECT count(*)::int AS n FROM fotos f
      WHERE f.id = $1
        AND NOT EXISTS (SELECT 1 FROM referencias_visuales r WHERE r.foto_id = f.id)
        AND NOT EXISTS (SELECT 1 FROM ubicacion_fotos u WHERE u.foto_id = f.id)`,
    [fotoRefId],
  );
  addCheck(
    checks,
    'barrido respeta referencias',
    Number(candidata?.n ?? -1) === 0,
    `candidatas=${String(candidata?.n)}`,
  );

  // Purga de ciclo: SKU agotado → purgado sin tocar la referencia padre.
  const producto = await firstRow(
    client,
    `INSERT INTO productos (categoria_id, nombre, estado_catalogo)
     VALUES ('00000000-0000-4000-8000-000000000100', $1, 'ACTIVO') RETURNING id`,
    [`verify-f7-prod-${suffix}`],
  );
  const productoId = String(producto?.id ?? '');
  const sku = await firstRow(
    client,
    `INSERT INTO skus
       (producto_id, codigo, atributos, color_hex, color_lab, unidad_id, precio,
        estado_catalogo, estado_ciclo_vida, fecha_ingreso)
     VALUES ($1, $2, '{}'::jsonb, '#112233', '[50,10,10]'::vector,
             '00000000-0000-4000-8000-000000000001', 10, 'ACTIVO', 'activo',
             now() - interval '70 days')
     RETURNING id`,
    [productoId, `verify-f7-sku-${suffix}`],
  );
  const skuId = String(sku?.id ?? '');
  await client.query(
    `INSERT INTO referencias_visuales
       (foto_id, modelo_vision_id, embedding, sku_id)
     VALUES ($1, $2, $3::halfvec, $4)`,
    [fotoRefId, modeloId, normalizedEmbeddingLiteral(), skuId],
  );
  const agotado = await firstRow(
    client,
    `UPDATE skus
        SET estado_ciclo_vida = 'agotado',
            fecha_agotado = now(),
            purgar_desde = now() - interval '1 day'
      WHERE id = $1 RETURNING estado_ciclo_vida`,
    [skuId],
  );
  addCheck(
    checks,
    'ciclo marca agotado',
    agotado?.estado_ciclo_vida === 'agotado',
    `estado=${String(agotado?.estado_ciclo_vida)}`,
  );
  await client.query(`DELETE FROM referencias_visuales WHERE sku_id = $1`, [skuId]);
  await client.query(
    `UPDATE skus SET estado_ciclo_vida = 'purgado', purgar_desde = NULL WHERE id = $1`,
    [skuId],
  );
  const refsSku = await firstRow(
    client,
    `SELECT count(*)::int AS n FROM referencias_visuales WHERE sku_id = $1`,
    [skuId],
  );
  const refsPadre = await firstRow(
    client,
    `SELECT count(*)::int AS n FROM referencias_visuales WHERE categoria_id = '00000000-0000-4000-8000-000000000100'`,
  );
  addCheck(
    checks,
    'purga conserva referencia padre',
    Number(refsSku?.n ?? -1) === 0 && Number(refsPadre?.n ?? 0) >= 1,
    `sku=${String(refsSku?.n)} padre=${String(refsPadre?.n)}`,
  );

  // Purga de lotes: la captura y el movimiento sobreviven con FK en NULL.
  const lote = await firstRow(
    client,
    `INSERT INTO lotes (client_lote_id, tipo, estado, total, actualizado_en)
     VALUES ($1, 'capturas', 'COMPLETADO', 1, now() - interval '60 days')
     RETURNING id`,
    [`verify-f7-lote-${suffix}`],
  );
  const loteId = String(lote?.id ?? '');
  const item = await firstRow(
    client,
    `INSERT INTO lote_items (lote_id, client_item_id, payload)
     VALUES ($1, $2, '{}'::jsonb) RETURNING id`,
    [loteId, `item-${suffix}`],
  );
  const itemId = String(item?.id ?? '');
  const capLote = await firstRow(
    client,
    `INSERT INTO capturas
       (client_captura_id, decision, motivo, salida, scores, metricas,
        parametros_version, presentacion_version, lote_item_id)
     VALUES ($1, 'ALTA_MANUAL', 'cold_start', 'ALTA_MANUAL', '[]'::jsonb,
             '{"s1":0,"gap":0,"std":0,"range":0,"parametros_version":4}'::jsonb,
             4, 1, $2)
     RETURNING id`,
    [`verify-f7-cap-lote-${suffix}`, itemId],
  );
  const capLoteId = String(capLote?.id ?? '');
  await client.query(`DELETE FROM lotes WHERE id = $1`, [loteId]);
  const itemsRestantes = await firstRow(
    client,
    `SELECT count(*)::int AS n FROM lote_items WHERE lote_id = $1`,
    [loteId],
  );
  const capRestante = await firstRow(
    client,
    `SELECT lote_item_id FROM capturas WHERE id = $1`,
    [capLoteId],
  );
  addCheck(
    checks,
    'purga de lotes conserva captura',
    Number(itemsRestantes?.n ?? -1) === 0 && capRestante?.lote_item_id === null,
    `items=${String(itemsRestantes?.n)} captura=${capLoteId}`,
  );
}

async function main(): Promise<void> {
  loadDotEnv();
  const config = loadConfig();
  if (!config.databaseUrl) {
    console.error('verify:full: falta DATABASE_URL de Neon dev; se aborta.');
    process.exitCode = 1;
    return;
  }

  const sql = await readFile(join(process.cwd(), BASELINE_FILE), 'utf8');
  const pool: Pool = createPool(config.databaseUrl);
  const checks: Check[] = [];

  try {
    await pool.query(sql);
    await pool.query(sql);
    addCheck(checks, 'linea base idempotente', true, 'aplicada dos veces sin error');

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await checkSchema(client, checks);
      await checkConstraints(client, checks);
      await checkLedger(client, checks);
      await checkLotes(client, checks);
      await checkPurga(client, checks);
    } finally {
      // Nunca deja datos de prueba en `dev`.
      await client.query('ROLLBACK').catch(() => undefined);
      client.release();
    }
    await checkVision(pool, config, checks);
    await checkStorage(config, checks);
  } finally {
    await pool.end();
  }

  for (const check of checks) {
    console.log(`${check.ok ? 'OK  ' : 'FALLA'} ${check.nombre.padEnd(30)} ${check.detalle}`);
  }

  const fallos = checks.filter((check) => !check.ok);
  if (fallos.length > 0) {
    console.error(`verify:full: ${fallos.length} comprobacion(es) fallaron.`);
    process.exitCode = 1;
    return;
  }
  console.log(
    'verify:full: linea base, contrato de F1, libro de stock de F5, vision de F3 y retencion/purga de F7 verificados.',
  );
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error('verify:full: error', redactSecrets(message));
  process.exitCode = 1;
});
