export interface Sesion {
  id: string;
  token_hash: string;
  etiqueta: string;
  elevada_hasta: Date | null;
  expira_en: Date;
  ultimo_uso_en: Date | null;
  revocada_en: Date | null;
  creada_en: Date;
}

export interface InvitacionCreada {
  id: string;
  token: string;
  etiqueta: string;
  expira_en: Date;
}

export interface InvitacionConsumida {
  id: string;
  etiqueta: string;
}

export interface SessionStore {
  /** Emite un token en claro una sola vez; guarda solo su hash. */
  createInvitacion(etiqueta: string, ttlHoras: number): Promise<InvitacionCreada>;
  /** Consumo atomico: sin fila devuelta, la invitacion no existe. */
  consumirInvitacion(token: string): Promise<InvitacionConsumida | null>;
  createSesion(etiqueta: string, ttlDias: number): Promise<{ id: string; token: string; expira_en: Date }>;
  findSesionByToken(token: string): Promise<Sesion | null>;
  touchSesion(id: string): Promise<void>;
  elevar(id: string, minutos: number): Promise<Date | null>;
  revocar(id: string): Promise<void>;
  listDispositivos(): Promise<Sesion[]>;
  getSesion(id: string): Promise<Sesion | null>;
}

export function sesionVigente(sesion: Sesion, now = new Date()): boolean {
  return !sesion.revocada_en && sesion.expira_en.getTime() > now.getTime();
}

export function sesionElevada(sesion: Sesion | undefined, now = new Date()): boolean {
  if (!sesion || !sesion.elevada_hasta) return false;
  return sesion.elevada_hasta.getTime() > now.getTime();
}
