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
}

export interface VisionClient {
  analyze(input: { bytes: Buffer; mime: string }): Promise<VisionAnalysis>;
  health(): Promise<VisionHealth>;
}
