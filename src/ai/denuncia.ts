import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Auditoria } from '../seguranca/auditoria.js';

/**
 * "Denunciar resposta da IA" (exigência da Play Store para app com IA: denunciar sem sair do app).
 * Fica no registro de ações da empresa, com quem denunciou, o motivo e o trecho, para a administração ver.
 */
export const MOTIVOS_DENUNCIA = ['ofensiva', 'errada', 'perigosa', 'outro'] as const;
const Denuncia = z.object({
  motivo: z.enum(MOTIVOS_DENUNCIA),
  texto: z.string().trim().min(1).max(4000),
  comentario: z.string().trim().max(500).default(''),
});

export function registrarDenunciaIa(app: FastifyInstance, o: { empresaId: string; auditoria: Auditoria }): void {
  app.post('/api/ia/denuncia', async (req, reply) => {
    const u = req.usuario;
    if (!u) return reply.code(401).send({ erro: 'Faça login para continuar.' });
    const b = Denuncia.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ erro: 'Escolha o motivo da denúncia.' });
    await o.auditoria.registrar({
      empresaId: o.empresaId, acao: 'denunciou uma resposta da IA', autorId: u.id, autorNome: u.nome, papel: u.papel,
      detalhe: { motivo: b.data.motivo, trecho: b.data.texto.slice(0, 1000), ...(b.data.comentario ? { comentario: b.data.comentario } : {}) }, ip: req.ip,
    });
    return { ok: true };
  });
}
