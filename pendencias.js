// functions/api/pendencias.js
// Cloudflare Pages Function: lê a planilha do Google Sheets, aplica as regras
// de tratamento e devolve SÓ as pendências, no formato que o front já espera.
//
// Variáveis necessárias (Cloudflare → Settings → Variables and Secrets):
//   GOOGLE_SERVICE_ACCOUNT_JSON  (Secret)  JSON completo da service account
//   SHEET_ID                     (Text)    ID da planilha (trecho entre /d/ e /edit na URL)
//   ACCESS_TEAM_DOMAIN           (Text)    ex.: suaempresa.cloudflareaccess.com
//   ACCESS_AUD                   (Text)    "Application Audience (AUD) Tag" do app no Access

const MESES = ["JAN", "FEV", "MAR", "ABR", "MAI", "JUN", "JUL", "AGO", "SET", "OUT", "NOV", "DEZ"];
const MESES_NOME = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];

// A CONFIRMAR: como o cartão entra em BANCO e DEPARTAMENTO no dashboard.
// (A planilha de cartão não tem coluna BANCO.)
const TIPOS = [
  { origem: "CAP", regex: /^BANCO_([A-Z]{3})_CAP\s*(\d{2})$/, departamento: "Contas a Pagar", banco: null },
  { origem: "CRE", regex: /^BANCO_([A-Z]{3})_CRE\s*(\d{2})$/, departamento: "Contas a Receber", banco: null },
  { origem: "CARTAO", regex: /^CARTAO_([A-Z]{3})\s*(\d{2})$/, departamento: "Cartão", banco: "CARTÃO" },
];

const SHEETS = "https://sheets.googleapis.com/v4/spreadsheets";

// ---------- utilidades ----------
const norm = v => String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toUpperCase();
const txt = v => String(v ?? "").trim();

const b64urlToBytes = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
const b64urlToText = s => new TextDecoder().decode(b64urlToBytes(s));
const bytesToB64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const textToB64url = t => bytesToB64url(new TextEncoder().encode(t));

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "private, no-store" },
  });

// ---------- 1) Valida o login do Cloudflare Access ----------
async function verifyAccess(request, env) {
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) return false;
  const [h, p, s] = token.split(".");
  if (!h || !p || !s) return false;

  const header = JSON.parse(b64urlToText(h));
  const payload = JSON.parse(b64urlToText(p));

  if (![].concat(payload.aud || []).includes(env.ACCESS_AUD)) return false;
  if (payload.iss !== `https://${env.ACCESS_TEAM_DOMAIN}`) return false;
  if (!payload.exp || payload.exp * 1000 < Date.now()) return false;

  const certs = await (
    await fetch(`https://${env.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`, { cf: { cacheTtl: 3600 } })
  ).json();
  const jwk = certs.keys.find(k => k.kid === header.kid);
  if (!jwk) return false;

  const key = await crypto.subtle.importKey(
    "jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]
  );
  return crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5", key, b64urlToBytes(s), new TextEncoder().encode(`${h}.${p}`)
  );
}

// ---------- 2) Token do Google via service account ----------
async function googleToken(env) {
  const sa = JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_JSON);
  const now = Math.floor(Date.now() / 1000);
  const head = textToB64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = textToB64url(JSON.stringify({
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/spreadsheets.readonly",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  }));

  const pem = sa.private_key.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const key = await crypto.subtle.importKey(
    "pkcs8", Uint8Array.from(atob(pem), c => c.charCodeAt(0)),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]
  );
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(`${head}.${claim}`));

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${head}.${claim}.${bytesToB64url(sig)}`,
    }),
  });
  if (!res.ok) throw new Error(`google_token_${res.status}`);
  return (await res.json()).access_token;
}

async function sheetsGet(url, token) {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`sheets_${res.status}`);
  return res.json();
}

// ---------- 3) Regras de tratamento ----------
function valorAbsoluto(v) {
  if (typeof v === "number") return Math.abs(v);
  const n = parseFloat(String(v ?? "").replace(/[^\d,.-]/g, "").replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) ? Math.abs(n) : 0;
}

function dataISO(v, ano) {
  if (typeof v === "number") {
    // data serial do Sheets (dias desde 30/12/1899)
    return new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000).toISOString().slice(0, 10);
  }
  const m = String(v ?? "").trim().match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/);
  if (!m) return "";
  let a = m[3] ? Number(m[3]) : ano;
  if (a < 100) a += 2000;
  return `${a}-${String(m[2]).padStart(2, "0")}-${String(m[1]).padStart(2, "0")}`;
}

function tratarAba(linhas, aba) {
  // O cabeçalho muda de linha entre abas (CAP/CRE = linha 4, CARTÃO = linha 2):
  // procuramos a linha que contém HISTORICO e VALOR.
  const idxCab = linhas.slice(0, 15).findIndex(l => {
    const n = l.map(norm);
    return n.includes("HISTORICO") && n.includes("VALOR");
  });
  if (idxCab < 0) throw new Error(`cabecalho_nao_encontrado:${aba.titulo}`);

  // As colunas são localizadas pelo NOME, não pela posição (a ordem varia entre abas).
  const cab = linhas[idxCab].map(norm);
  const col = (...nomes) => cab.findIndex(c => nomes.includes(c));
  const c = {
    data: col("DIA", "DATA"),
    historico: col("HISTORICO"),
    valor: col("VALOR"),
    coligada: col("COLIGADA"),
    responsavel: col("RESPONSAVEL"),
    banco: col("BANCO"),
    status: col("STATUS"),
  };
  if (c.status < 0 || c.valor < 0) throw new Error(`colunas_obrigatorias_ausentes:${aba.titulo}`);

  const out = [];
  for (const l of linhas.slice(idxCab + 1)) {
    if (norm(l[c.status]) !== "PENDENTE") continue; // só Pendente (ignora Ajustado, vazios etc.)
    out.push({
      DATA: dataISO(l[c.data], aba.ano),
      HISTORICO: txt(l[c.historico]),
      "VALOR ABSOLUTO": Math.round(valorAbsoluto(l[c.valor]) * 100) / 100,
      COLIGADA: txt(l[c.coligada]),
      BANCO: aba.tipo.banco ?? txt(l[c.banco]),
      RESPONSAVEL: txt(l[c.responsavel]),
      DEPARTAMENTO: aba.tipo.departamento,
      STATUS: "Pendente",
    });
  }
  return out;
}

// ---------- 4) Handler ----------
export async function onRequestGet({ request, env }) {
  try {
    if (!(await verifyAccess(request, env).catch(() => false))) {
      return json({ erro: "Não autorizado." }, 401);
    }

    const pedido = (new URL(request.url).searchParams.get("competencia") || "").toUpperCase(); // ex.: OUT26

    // Cache curto (5 min) para não estourar a cota da API do Google.
    // Observação: em *.pages.dev o Cache API pode não funcionar; não afeta a lógica.
    const cache = caches.default;
    const cacheKey = new Request(`https://cache.interno/pendencias?c=${pedido || "auto"}`);
    const hit = await cache.match(cacheKey);
    if (hit) {
      const r = new Response(hit.body, hit);
      r.headers.set("Cache-Control", "private, no-store");
      return r;
    }

    const token = await googleToken(env);
    const meta = await sheetsGet(`${SHEETS}/${env.SHEET_ID}?fields=sheets.properties.title`, token);

    // Descobre as abas de conciliação pelo padrão do nome (ignora CAPA etc.)
    const achadas = [];
    for (const s of meta.sheets) {
      const titulo = s.properties.title;
      const t = norm(titulo);
      for (const tipo of TIPOS) {
        const m = t.match(tipo.regex);
        const mes = m ? MESES.indexOf(m[1]) : -1;
        if (m && mes >= 0) achadas.push({ titulo, tipo, mes, ano: 2000 + Number(m[2]) });
      }
    }
    if (!achadas.length) return json({ erro: "Nenhuma aba de conciliação encontrada." }, 404);

    // Competência: a pedida (?competencia=OUT26) ou a mais recente que existir.
    const alvo = /^[A-Z]{3}\d{2}$/.test(pedido)
      ? { mes: MESES.indexOf(pedido.slice(0, 3)), ano: 2000 + Number(pedido.slice(3)) }
      : achadas.reduce((a, b) => (b.ano * 12 + b.mes > a.ano * 12 + a.mes ? b : a));
    const abas = achadas.filter(a => a.mes === alvo.mes && a.ano === alvo.ano);
    if (!abas.length) return json({ erro: "Competência não encontrada." }, 404);

    const qs = new URLSearchParams();
    abas.forEach(a => qs.append("ranges", `'${a.titulo.replace(/'/g, "''")}'!A1:Z3000`));
    qs.set("valueRenderOption", "UNFORMATTED_VALUE");
    qs.set("dateTimeRenderOption", "SERIAL_NUMBER");
    const dados = await sheetsGet(`${SHEETS}/${env.SHEET_ID}/values:batchGet?${qs}`, token);

    const registros = dados.valueRanges
      .flatMap((vr, i) => tratarAba(vr.values || [], abas[i]))
      .sort((a, b) => a.DATA.localeCompare(b.DATA));

    const body = JSON.stringify({
      metadata: {
        competencia: `${MESES_NOME[alvo.mes]}/${alvo.ano}`,
        mes: alvo.mes + 1,
        ano: alvo.ano,
        gerado_em: new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }),
        abas: abas.map(a => a.titulo),
      },
      registros,
    });

    await cache.put(
      cacheKey,
      new Response(body, { headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "max-age=300" } })
    );
    return new Response(body, {
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "private, no-store" },
    });
  } catch (err) {
    console.error(err); // detalhes só no log do Cloudflare, nunca para o navegador
    return json({ erro: "Não foi possível carregar os dados." }, 500);
  }
}
