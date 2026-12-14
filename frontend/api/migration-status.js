// Estado real del candidato: el backend todavía no está integrado.
// No simula catálogo, identidad ni disponibilidad de la máquina.
module.exports = function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return res.status(405).end();
  }
  res.status(503);
  if (req.method === 'HEAD') return res.end();
  return res.json({
    api: 'no disponible',
    rds: 'no verificado',
    control_habilitado: false,
    detail: 'Backend pendiente de migrar a Vercel'
  });
};
