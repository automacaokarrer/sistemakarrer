/** Contestação inteira escrita pelo Claude (usada no servidor e na tela). */
export interface PieceSection { titulo: string; texto: string }
export interface Piece { sections: PieceSection[]; points: string[]; model: string | null; approvedBy?: string | null; approvedAt?: string | null }
