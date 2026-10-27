"use strict";

// Feriados usados no cálculo de dias úteis do fechamento.
// 2026: lista original. 2027: adicionada (conferir feriados locais antes de virar o ano).
const HOLIDAYS = new Set([
"2026-01-01","2026-01-26","2026-04-03","2026-04-21","2026-05-01","2026-06-04",
"2026-07-09","2026-09-07","2026-09-08","2026-10-12","2026-11-02","2026-11-15",
"2026-11-20","2026-12-25",
"2027-01-01","2027-01-26","2027-03-26","2027-04-21","2027-05-01","2027-05-27",
"2027-07-09","2027-09-07","2027-09-08","2027-10-12","2027-11-02","2027-11-15",
"2027-11-20","2027-12-25"
]);
function iso(d){return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`}
function business(d){return d.getDay()!==0&&d.getDay()!==6&&!HOLIDAYS.has(iso(d))}
function secondBusinessDayNextMonth(ref){const d=new Date(ref.getFullYear(),ref.getMonth()+1,1);let n=0;while(n<2){if(business(d))n++;if(n<2)d.setDate(d.getDate()+1)}return d}
function businessDaysBetween(a,b){const d=new Date(a.getFullYear(),a.getMonth(),a.getDate());let n=0;while(d<b){d.setDate(d.getDate()+1);if(d<=b&&business(d))n++}return n}
function renderClosingCard(){
 // Hoje é a data de referência; o mês analisado vem da competência devolvida pela API.
 const today=new Date(); today.setHours(0,0,0,0);
 const m=state.metadata||{};
 const monthRef=(m.ano&&m.mes)?new Date(m.ano,m.mes-1,1):new Date(today.getFullYear(),today.getMonth(),1);
 const deadline=secondBusinessDayNextMonth(monthRef);
 const remaining=businessDaysBetween(today,deadline);
 const start=new Date(monthRef.getFullYear(),monthRef.getMonth(),1);
 const total=Math.max(1,businessDaysBetween(start,deadline));
 const progress=Math.min(100,Math.max(0,((total-remaining)/total)*100));
 elements.closingCard.classList.remove("is-danger","is-warning");
 elements.closingDays.textContent=remaining>1?`${remaining} dias úteis`:remaining===1?"1 dia útil":"Prazo encerrado";
 elements.closingDate.textContent=`Encerramento: ${deadline.toLocaleDateString("pt-BR")}`;
 elements.closingProgress.style.width=`${progress}%`;
 if(remaining<=2)elements.closingCard.classList.add("is-danger");
 else if(remaining<=5)elements.closingCard.classList.add("is-warning");
}


const state = {
  allRows: [],
  pendingRows: [],
  metadata: {}
};

const elements = {
  banco: document.getElementById("fBanco"),
  departamento: document.getElementById("fDept"),
  coligada: document.getElementById("fCol"),
  limpar: document.getElementById("btnLimpar"),
  status: document.getElementById("statusMessage"),
  competencia: document.getElementById("competencia"),
  lastUpdate: document.getElementById("lastUpdate"),
  total: document.getElementById("kTotal"),
  valor: document.getElementById("kValor"),
  cre: document.getElementById("kCre"),
  cap: document.getElementById("kCap"),
  cartao: document.getElementById("kCartao"),
  chartBanco: document.getElementById("chartBanco"),
  chartCol: document.getElementById("chartCol"),
  listDept: document.getElementById("listDept"),
  tableWrap: document.getElementById("tableWrap"),
  tableCount: document.getElementById("tableCount"),
  closingCard: document.getElementById("closingCard"),
  closingDays: document.getElementById("closingDays"),
  closingDate: document.getElementById("closingDate"),
  closingProgress: document.getElementById("closingProgress")
};

const formatBRL = value =>
  new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL"
  }).format(Number(value || 0));

const escapeHtml = value =>
  String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");

function formatDate(value) {
  if (!value) return "";
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? escapeHtml(value) : date.toLocaleDateString("pt-BR");
}

function showError(message) {
  elements.status.hidden = false;
  elements.status.textContent = message;
}

function uniqueValues(key) {
  return [...new Set(state.pendingRows.map(row => row[key]).filter(Boolean))]
    .sort((a, b) => String(a).localeCompare(String(b), "pt-BR"));
}

function populateSelect(select, key) {
  uniqueValues(key).forEach(value => {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = value;
    select.appendChild(option);
  });
}

function getFilteredRows() {
  const bank = elements.banco.value;
  const department = elements.departamento.value;
  const company = elements.coligada.value;

  return state.pendingRows.filter(row =>
    (!bank || row.BANCO === bank) &&
    (!department || row.DEPARTAMENTO === department) &&
    (!company || row.COLIGADA === company)
  );
}

function countBy(rows, key) {
  return rows.reduce((acc, row) => {
    const value = row[key] || "NÃO INFORMADO";
    acc[value] = (acc[value] || 0) + 1;
    return acc;
  }, {});
}

function renderBarChart(element, values, maximumItems = 20) {
  const entries = Object.entries(values)
    .sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]), "pt-BR"))
    .slice(0, maximumItems);

  if (!entries.length) {
    element.innerHTML = '<div class="empty">Nenhuma pendência para os filtros selecionados.</div>';
    return;
  }

  const maximum = Math.max(...entries.map(([, value]) => value));

  element.innerHTML = entries.map(([label, value]) => `
    <div class="bar-wrap">
      <div class="bar" style="height:${Math.max(4, (value / maximum) * 100)}%">
        <span>${value}</span>
      </div>
      <div class="bar-label" title="${escapeHtml(label)}">${escapeHtml(label)}</div>
    </div>
  `).join("");
}

function renderDepartmentList(rows) {
  const entries = Object.entries(countBy(rows, "DEPARTAMENTO"))
    .sort((a, b) => b[1] - a[1]);

  elements.listDept.innerHTML = entries.length
    ? entries.map(([label, value]) => `
        <div class="legend-row">
          <span><i class="dot"></i>${escapeHtml(label)}</span>
          <strong>${value}</strong>
        </div>
      `).join("")
    : '<div class="empty">Nenhuma pendência encontrada.</div>';
}

function renderTable(rows) {
  elements.tableCount.textContent = `${rows.length} ${rows.length === 1 ? "registro" : "registros"}`;

  if (!rows.length) {
    elements.tableWrap.innerHTML = '<div class="empty">Nenhuma pendência encontrada.</div>';
    return;
  }

  elements.tableWrap.innerHTML = `
    <table>
      <thead>
        <tr>
          <th>Data</th>
          <th>Histórico</th>
          <th>Valor absoluto</th>
          <th>Coligada</th>
          <th>Banco</th>
          <th>Responsável</th>
          <th>Departamento</th>
          <th>Status</th>
        </tr>
      </thead>
      <tbody>
        ${rows.map(row => `
          <tr>
            <td>${formatDate(row.DATA)}</td>
            <td>${escapeHtml(row.HISTORICO)}</td>
            <td>${formatBRL(row["VALOR ABSOLUTO"])}</td>
            <td>${escapeHtml(row.COLIGADA)}</td>
            <td>${escapeHtml(row.BANCO)}</td>
            <td>${escapeHtml(row.RESPONSAVEL)}</td>
            <td>${escapeHtml(row.DEPARTAMENTO)}</td>
            <td><span class="badge">${escapeHtml(row.STATUS)}</span></td>
          </tr>
        `).join("")}
      </tbody>
    </table>
  `;
}

function render() {
  const rows = getFilteredRows();

  elements.total.textContent = rows.length;
  elements.valor.textContent = formatBRL(
    rows.reduce((sum, row) => sum + Number(row["VALOR ABSOLUTO"] || 0), 0)
  );
  elements.cre.textContent = rows.filter(row => row.DEPARTAMENTO === "Contas a Receber").length;
  elements.cap.textContent = rows.filter(row => row.DEPARTAMENTO === "Contas a Pagar").length;
  elements.cartao.textContent = rows.filter(row => row.DEPARTAMENTO === "Cartão").length;

  renderBarChart(elements.chartBanco, countBy(rows, "BANCO"));
  renderBarChart(elements.chartCol, countBy(rows, "COLIGADA"), 18);
  renderDepartmentList(rows);
  renderTable(rows);
}

function clearFilters() {
  elements.banco.value = "";
  elements.departamento.value = "";
  elements.coligada.value = "";
  render();
}

async function loadDashboard() {
  try {
    // Os dados agora vêm da API protegida (login obrigatório), não de um arquivo público.
    const response = await fetch("/api/pendencias", { cache: "no-store", credentials: "same-origin" });

    if (response.status === 401 || response.status === 403) {
      throw new Error("Acesso não autorizado ou sessão expirada.");
    }
    if (!response.ok) {
      throw new Error(`Falha ao carregar a base: HTTP ${response.status}`);
    }

    const payload = await response.json();
    state.metadata = payload.metadata || {};
    state.allRows = Array.isArray(payload.registros) ? payload.registros : [];
    state.pendingRows = state.allRows.filter(
      row => String(row.STATUS || "").trim().toLowerCase() === "pendente"
    );

    elements.competencia.innerHTML =
      `<strong>Competência analisada</strong><br>${escapeHtml(state.metadata.competencia || "Competência não informada")}`;

    elements.lastUpdate.textContent =
      state.metadata.gerado_em ? `Dados gerados em ${state.metadata.gerado_em}` : "";

    populateSelect(elements.banco, "BANCO");
    populateSelect(elements.departamento, "DEPARTAMENTO");
    populateSelect(elements.coligada, "COLIGADA");

    [elements.banco, elements.departamento, elements.coligada]
      .forEach(select => select.addEventListener("change", render));

    elements.limpar.addEventListener("click", clearFilters);

    renderClosingCard();
    render();
  } catch (error) {
    console.error(error);
    showError(
      "Não foi possível carregar os dados do dashboard. Atualize a página para entrar novamente (a sessão pode ter expirado). Se o problema continuar, avise o responsável pelo projeto."
    );
  }
}

document.addEventListener("DOMContentLoaded", loadDashboard);
