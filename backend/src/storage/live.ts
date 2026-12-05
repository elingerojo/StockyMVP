import { createHash, createHmac } from 'node:crypto';
import type { ObjectStorage, StoredObject } from './types';

export interface R2Options {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** Región de R2: `auto`. */
  region?: string;
  publicBaseUrl?: string | null;
}

function sha256Hex(input: string | Buffer): string {
  return createHash('sha256').update(input).digest('hex');
}

function hmac(key: Buffer | string, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf8').digest();
}

/** RFC 3986 estricto para claves y segmentos de ruta de S3. */
function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (c) =>
    `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function encodeKeyPath(key: string): string {
  return key.split('/').map(encodeRfc3986).join('/');
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/</g, '<')
    .replace(/>/g, '>')
    .replace(/"/g, '"')
    .replace(/'/g, "'")
    .replace(/&/g, '&');
}

function amzDate(now = new Date()): { amz: string; stamp: string } {
  const amz = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return { amz, stamp: amz.slice(0, 8) };
}

/**
 * R2 compatible S3 con firma SigV4. No hay SDK: el plan prohíbe dependencias de
 * alto nivel y solo se necesitan PUT, GET, COPY y DELETE. Las claves siguen
 * `(dev/)?tmp|_catalogo/...`; el bucket y el endpoint vienen del ambiente.
 */
export class R2ObjectStorage implements ObjectStorage {
  readonly mode = 'live' as const;
  private readonly endpoint: string;
  private readonly bucket: string;
  private readonly accessKeyId: string;
  private readonly secretAccessKey: string;
  private readonly region: string;
  private readonly publicBaseUrl: string | null;

  constructor(options: R2Options) {
    this.endpoint = options.endpoint.replace(/\/+$/, '');
    this.bucket = options.bucket;
    this.accessKeyId = options.accessKeyId;
    this.secretAccessKey = options.secretAccessKey;
    this.region = options.region ?? 'auto';
    this.publicBaseUrl = options.publicBaseUrl ?? null;
  }

  private objectUrl(key: string): string {
    return `${this.endpoint}/${this.bucket}/${encodeKeyPath(key)}`;
  }

  private signingKey(stamp: string): Buffer {
    const kDate = hmac(`AWS4${this.secretAccessKey}`, stamp);
    const kRegion = hmac(kDate, this.region);
    const kService = hmac(kRegion, 's3');
    return hmac(kService, 'aws4_request');
  }

  private async send(
    method: string,
    key: string | null,
    options: {
      body?: Buffer;
      contentType?: string;
      extraHeaders?: Record<string, string>;
      query?: Record<string, string>;
    } = {},
  ): Promise<Response> {
    // `key === null` apunta al bucket: lo usa ListObjectsV2 (F7).
    const url = new URL(key === null ? `${this.endpoint}/${this.bucket}` : this.objectUrl(key));
    const query = options.query ?? {};
    const canonicalQuery = Object.keys(query)
      .sort()
      .map((name) => `${encodeRfc3986(name)}=${encodeRfc3986(query[name] ?? '')}`)
      .join('&');
    if (canonicalQuery) url.search = canonicalQuery;

    const { amz, stamp } = amzDate();
    // D2: `BodyInit` exige un buffer no compartido y `Buffer` es
    // `Uint8Array<ArrayBufferLike>`. La copia deja el tipo correcto para `fetch`;
    // el hash se calcula sobre los mismos bytes, así que la firma no cambia.
    const body = options.body ? new Uint8Array(options.body) : undefined;
    const payloadHash = sha256Hex(options.body ?? Buffer.alloc(0));

    const headers: Record<string, string> = {
      host: url.host,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amz,
      ...(options.contentType ? { 'content-type': options.contentType } : {}),
      ...(options.extraHeaders ?? {}),
    };

    const sortedKeys = Object.keys(headers)
      .map((name) => name.toLowerCase())
      .sort();
    const signedHeaders = sortedKeys.join(';');
    const canonicalHeaders = sortedKeys
      .map((name) => `${name}:${(headers[name] ?? '').trim()}\n`)
      .join('');
    const canonicalRequest = [
      method,
      url.pathname,
      canonicalQuery,
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join('\n');
    const scope = `${stamp}/${this.region}/s3/aws4_request`;
    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amz,
      scope,
      sha256Hex(canonicalRequest),
    ].join('\n');
    const signature = hmac(this.signingKey(stamp), stringToSign).toString('hex');

    headers.authorization =
      `AWS4-HMAC-SHA256 Credential=${this.accessKeyId}/${scope}, ` +
      `SignedHeaders=${signedHeaders}, Signature=${signature}`;

    return fetch(url.toString(), {
      method,
      headers,
      ...(body ? { body } : {}),
    });
  }

  private assertOk(response: Response, action: string): void {
    if (!response.ok) {
      throw new Error(`r2: ${action} respondio ${response.status}`);
    }
  }

  async put(key: string, bytes: Buffer, mime: string): Promise<void> {
    const response = await this.send('PUT', key, {
      body: bytes,
      contentType: mime,
    });
    this.assertOk(response, 'put');
  }

  async get(key: string): Promise<StoredObject | null> {
    const response = await this.send('GET', key);
    if (response.status === 404) return null;
    this.assertOk(response, 'get');
    const bytes = Buffer.from(await response.arrayBuffer());
    return { bytes, mime: response.headers.get('content-type') ?? 'application/octet-stream' };
  }

  async copy(fromKey: string, toKey: string): Promise<void> {
    const response = await this.send('PUT', toKey, {
      extraHeaders: {
        'x-amz-copy-source': `/${this.bucket}/${encodeKeyPath(fromKey)}`,
      },
    });
    this.assertOk(response, 'copy');
  }

  async delete(key: string): Promise<void> {
    const response = await this.send('DELETE', key);
    if (response.status === 404) return;
    this.assertOk(response, 'delete');
  }

  async url(key: string): Promise<string | null> {
    if (this.publicBaseUrl) {
      return `${this.publicBaseUrl.replace(/\/+$/, '')}/${encodeKeyPath(key)}`;
    }
    const url = new URL(this.objectUrl(key));
    const { amz, stamp } = amzDate();
    const scope = `${stamp}/${this.region}/s3/aws4_request`;
    const expires = 3600;
    const query: Record<string, string> = {
      'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
      'X-Amz-Credential': `${this.accessKeyId}/${scope}`,
      'X-Amz-Date': amz,
      'X-Amz-Expires': String(expires),
      'X-Amz-SignedHeaders': 'host',
    };
    const canonicalQuery = Object.keys(query)
      .sort()
      .map((name) => `${encodeRfc3986(name)}=${encodeRfc3986(query[name] ?? '')}`)
      .join('&');
    const canonicalRequest = [
      'GET',
      url.pathname,
      canonicalQuery,
      `host:${url.host}\n`,
      'host',
      'UNSIGNED-PAYLOAD',
    ].join('\n');
    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amz,
      scope,
      sha256Hex(canonicalRequest),
    ].join('\n');
    const signature = hmac(this.signingKey(stamp), stringToSign).toString('hex');
    return `${url.origin}${url.pathname}?${canonicalQuery}&X-Amz-Signature=${signature}`;
  }

  /**
   * ListObjectsV2 paginado. Solo se usa para revisar huérfanos bajo `tmp/`; el
   * llamador nunca pasa un prefijo de `catalogo/` (D33).
   */
  async list(prefix: string): Promise<string[]> {
    const keys: string[] = [];
    let token: string | null = null;
    for (let page = 0; page < 100; page += 1) {
      const query: Record<string, string> = { 'list-type': '2', prefix };
      if (token) query['continuation-token'] = token;
      const response = await this.send('GET', null, { query });
      this.assertOk(response, 'list');
      const xml = await response.text();
      for (const match of xml.matchAll(/<Key>([\s\S]*?)<\/Key>/g)) {
        if (match[1] !== undefined) keys.push(decodeXmlEntities(match[1]));
      }
      const truncated = /<IsTruncated>true<\/IsTruncated>/.test(xml);
      const next = /<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(xml);
      if (!truncated || !next?.[1]) break;
      token = decodeXmlEntities(next[1]);
    }
    return keys;
  }
}
