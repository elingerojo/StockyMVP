export interface VisionAnalysis {
  embedding: number[];
  colorLab: [number, number, number];
  calidad: {
    laplaciano: number;
    brillo: number;
    aceptable: boolean;
  };
  recorteKey?: string | null;
}

/**
 * Par de modelos que `vision` declara producir en `/ready`. Tiene la forma de
 * una fila de `modelos_vision`; `api` lo compara con la fila activa en
 * `GET /health/model-pair` (F3).
 */
export interface ModelPair {
  nombre: string;
  seg_model_id: string;
  seg_input_size: number;
  seg_quant: string;
  embed_model_id: string;
  embed_dim: number;
  embed_pooling: string;
}

export interface VisionHealth {
  ok: boolean;
  ready: boolean;
  /**
   * La red privada respondio, aunque sea con 503. Es la pregunta de
   * conectividad (F0) y es distinta de `ready`: sin pesos cargados el
   * servicio contesta 503 y sigue siendo alcanzable hasta F3.
   */
  reachable: boolean;
  backend?: string;
  /** Backend de segmentacion que reporta `/ready` (`heuristic` | `dev` | `onnx`). */
  segmentacion?: string;
  /** Backend de embedding que reporta `/ready` (`heuristic` | `dev` | `onnx`). */
  embedding?: string;
  /** Par declarado por `vision`; `null` si el servicio no lo publica. */
  modelPair?: ModelPair | null;
}

export interface VisionClient {
  analyze(input: { bytes: Buffer; mime: string }): Promise<VisionAnalysis>;
  health(): Promise<VisionHealth>;
}
