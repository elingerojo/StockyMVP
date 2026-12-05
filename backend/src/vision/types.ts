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
  backend?: string;
}

export interface VisionClient {
  analyze(input: { bytes: Buffer; mime: string }): Promise<VisionAnalysis>;
  health(): Promise<VisionHealth>;
}
