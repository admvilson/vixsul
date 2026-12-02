/* LOCALIZAÇÃO DOS APARELHOS DA EMPRESA — só dos usuários que o Administrador escolhe, e só depois que a própria pessoa
   confirma no sistema que está ciente (a data fica guardada). Nada é escondido: quem é acompanhado vê o aviso e o ícone.
   - O sistema aberto manda o ponto (ao abrir e a cada 30 minutos). Com o sistema FECHADO nenhum site consegue ler a
     localização: quem manda é o aplicativo gratuito Traccar Client, instalado no celular da empresa, com o código da pessoa.
   - Guardado na tabela "arquivos" (tipo 'rastro_dia', uma linha por pessoa e dia), CIFRADO com uma chave que só o servidor
     tem (sai do SUPABASE_JWT_SECRET): quem lê o banco não vê o caminho de ninguém. Só o Administrador consulta, por aqui.
     Sai sozinho depois de DIAS dias.
   POST com o passe { acao }: meu · ciente · ponto · painel (adm) · salvar (adm) · ver (adm)
   GET/POST sem o passe, com id=<código>: o que o Traccar Client manda. */
const crypto = require('crypto');
const { ORIGENS, cors, exigirLogin } = require('./_auth');
const PU = require('./_push');
const URL_SB = process.env.SUPABASE_URL || 'https://sfnldcqwpwokqfjikxeu.supabase.co';
const CHAVE = process.env.SUPABASE_SERVICE_KEY || '', SEGREDO = process.env.SUPABASE_JWT_SECRET || '';
const OBRA = PU.OBRA, DIAS = 60, MAX = 1500;
const cab = () => { const h = { apikey: CHAVE, 'Content-Type': 'application/json' }; if (!/^sb_/.test(CHAVE)) h.Authorization = 'Bearer ' + CHAVE; return h; };
const mac = s => crypto.createHmac('sha256', SEGREDO).update('vixsul-rastro|' + s).digest('hex');
const K = () => crypto.createHmac('sha256', SEGREDO).update('vixsul-rastro-cifra-v1').digest();
function cifrar(obj, aad) { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', K(), iv); c.setAAD(Buffer.from(aad)); const d = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), d]).toString('base64'); }
function decifrar(s, aad) { try { const b = Buffer.from(String(s || ''), 'base64'), d = crypto.createDecipheriv('aes-256-gcm', K(), b.subarray(0, 12)); d.setAAD(Buffer.from(aad)); d.setAuthTag(b.subarray(12, 28)); return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8')); } catch (e) { return null; } }
async function sb(q, op) { const r = await fetch(`${URL_SB}/rest/v1/${q}`, { ...(op || {}), headers: { ...cab(), ...((op || {}).headers || {}) } }); if (!r.ok) throw new Error('banco: erro ' + r.status); const t = await r.text(); return t ? JSON.parse(t) : null; }
async function ler(tipo, chave) { const L = await sb(`arquivos?select=id,row_data&row_data->>tipo=eq.${tipo}&row_data->>chave=eq.${chave}&order=id.asc&limit=5`); for (const x of L || []) { const v = decifrar(x.row_data.dados, tipo + '|' + chave); if (v) return { id: x.id, v }; } return { id: null, v: null }; }
async function gravar(tipo, chave, v, id, dia) {
  // criado_por_id fixo: nenhum usuário do sistema é o "dono" da linha (o banco não deixa excluir)
  const corpo = JSON.stringify({ row_data: { tipo, chave, titulo_obra: OBRA, dia: dia || '', criado_por_id: '(servidor)', dados: cifrar(v, tipo + '|' + chave) } });
  return id ? sb('arquivos?id=eq.' + id, { method: 'PATCH', body: corpo }) : sb('arquivos', { method: 'POST', body: corpo });
}
const local = t => new Date(t - 3 * 3600e3);   // Bahia (UTC-3)
const diaDe = t => local(t).toISOString().slice(0, 10), horaDe = t => local(t).toISOString().slice(11, 16);
const PADRAO = { ids: [], ini: '00:00', fim: '23:59', dias: [0, 1, 2, 3, 4, 5, 6], cientes: {} };
async function cfg() { const x = await ler('rastro_cfg', 'cfg'); return { id: x.id, v: { ...PADRAO, ...(x.v || {}) } }; }
const codigo = uidn => `${uidn}-${mac('cod|' + uidn).slice(0, 12)}`;
function deCodigo(c) { const m = String(c || '').trim().toLowerCase().match(/^(\d{1,9})-([0-9a-f]{12})$/); if (!m) return ''; const a = Buffer.from(m[2]), b = Buffer.from(mac('cod|' + m[1]).slice(0, 12)); return crypto.timingSafeEqual(a, b) ? m[1] : ''; }
const num = v => { const n = parseFloat(v); return isFinite(n) ? n : null; };
async function ponto(c, uidn, p) {
  if (!c.ids.includes(uidn) || !c.cientes[uidn]) return 'fora';
  const lat = num(p.lat), lng = num(p.lng), t = p.t || Date.now(), ag = Date.now();
  if (lat == null || lng == null || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (!lat && !lng)) return 'invalido';
  if (!(t > ag - 7 * 864e5 && t < ag + 6e5)) return 'invalido';
  const h = horaDe(t); if (h < c.ini || h > c.fim || !c.dias.includes(local(t).getUTCDay())) return 'horario';
  const dia = diaDe(t), ch = mac(uidn + '|' + dia).slice(0, 32), x = await ler('rastro_dia', ch), L = (x.v && x.v.p) || [];
  if (L.length >= MAX || L.some(q => Math.abs(q[0] - t) < 20000)) return 'ok';
  L.push([t, +lat.toFixed(6), +lng.toFixed(6), p.prec == null ? null : Math.round(p.prec), p.o]); L.sort((a, b) => a[0] - b[0]);
  await gravar('rastro_dia', ch, { p: L }, x.id, dia);
  if (!x.id) await sb(`arquivos?row_data->>tipo=eq.rastro_dia&row_data->>dia=lt.${diaDe(ag - DIAS * 864e5)}`, { method: 'DELETE' }).catch(() => {});
  return 'ok';
}
module.exports = async (req, res) => {
  cors(req, res);
  const responder = (st, o) => { res.statusCode = st; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(o)); };
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  try {
    if (!CHAVE || !SEGREDO) return responder(200, { ok: false, msg: 'O servidor ainda não está pronto para a localização.' });
    const q = req.query || {}, b = (typeof req.body === 'string' ? (() => { try { return JSON.parse(req.body); } catch (e) { return Object.fromEntries(new URLSearchParams(req.body)); } })() : req.body) || {};
    const id = q.id || q.deviceid || b.device_id || b.id;
    if (id && !b.acao) {   // Traccar Client
      const uidn = deCodigo(id); if (!uidn) return responder(403, { ok: false });
      const l = Array.isArray(b.location) ? b.location[b.location.length - 1] : b.location, k = (l && l.coords) || {};
      const bruto = q.timestamp || b.timestamp || (l && l.timestamp), n = /^\d+(\.\d+)?$/.test(String(bruto || '')) ? +bruto : NaN;
      const t = isNaN(n) ? Date.parse(bruto || '') : n < 1e12 ? n * 1000 : n;
      await ponto((await cfg()).v, uidn, { lat: q.lat || b.lat || k.latitude, lng: q.lon || q.lng || b.lon || k.longitude, prec: num(q.accuracy || b.accuracy || k.accuracy), t: isNaN(t) ? Date.now() : t, o: 'a' });
      return responder(200, { ok: true });
    }
    if (req.method !== 'POST') return responder(405, { ok: false });
    const lg = exigirLogin(req);
    if (!lg.ok || !lg.p) return responder(401, { ok: false, sair: true, msg: 'A sessão terminou. Entre no sistema de novo.' });
    if (!ORIGENS.some(r => r.test(req.headers.origin || ''))) return responder(403, { ok: false, msg: 'Origem não permitida.' });
    const p = lg.p, eu = String(p.uidn), C = await cfg(), c = C.v;
    if (b.acao === 'meu') return responder(200, { ok: true, acompanha: c.ids.includes(eu), ciente: c.cientes[eu] || '', ini: c.ini, fim: c.fim });
    if (b.acao === 'ciente') { if (c.ids.includes(eu)) { c.cientes[eu] = new Date().toISOString(); await gravar('rastro_cfg', 'cfg', c, C.id); } return responder(200, { ok: true }); }
    if (b.acao === 'ponto') return responder(200, { ok: true, r: await ponto(c, eu, { lat: b.lat, lng: b.lng, prec: num(b.prec), o: 's' }) });
    if (!p.adm) return responder(403, { ok: false, msg: 'Só o Administrador vê a localização.' });
    const pessoas = (await PU.pessoas()).pessoas;
    if (b.acao === 'painel') {
      const out = [];
      for (const u of pessoas) { const on = c.ids.includes(u.id); let ult = null;
        if (on) for (const d of [0, 1]) { const x = await ler('rastro_dia', mac(u.id + '|' + diaDe(Date.now() - d * 864e5)).slice(0, 32)); if (x.v && x.v.p.length) { ult = x.v.p[x.v.p.length - 1]; break; } }
        out.push({ id: u.id, nome: u.nome, externo: u.externo, on, ciente: c.cientes[u.id] || '', codigo: on ? codigo(u.id) : '', ult }); }
      return responder(200, { ok: true, pessoas: out, ini: c.ini, fim: c.fim, dias: c.dias, guarda: DIAS });
    }
    if (b.acao === 'salvar') {
      const val = new Set(pessoas.map(u => u.id)), H = /^([01]\d|2[0-3]):[0-5]\d$/;
      c.ids = [...new Set((b.ids || []).map(String))].filter(x => val.has(x));
      if (H.test(b.ini) && H.test(b.fim) && b.ini < b.fim) { c.ini = b.ini; c.fim = b.fim; } else return responder(200, { ok: false, msg: 'O horário de início precisa ser antes do fim.' });
      c.dias = [0, 1, 2, 3, 4, 5, 6].filter(d => (b.dias || []).includes(d)); if (!c.dias.length) return responder(200, { ok: false, msg: 'Marque pelo menos um dia da semana.' });
      // quem saiu da lista precisa confirmar de novo se voltar
      for (const k of Object.keys(c.cientes)) if (!c.ids.includes(k)) delete c.cientes[k];
      await gravar('rastro_cfg', 'cfg', c, C.id); return responder(200, { ok: true });
    }
    if (b.acao === 'ver') { if (!/^\d{4}-\d{2}-\d{2}$/.test(b.dia || '')) return responder(400, { ok: false }); const x = await ler('rastro_dia', mac(String(b.uidn) + '|' + b.dia).slice(0, 32)); return responder(200, { ok: true, p: (x.v && x.v.p) || [] }); }
    return responder(400, { ok: false, msg: 'Ação desconhecida.' });
  } catch (e) { return responder(500, { ok: false, msg: 'Não consegui agora. Tente de novo.' }); }
};
