/* Motor do Simulador Tanque Biofloco (água + camarão). Puro JS, sem DOM.
   Unidades: concentrações em mg/L, tempo em minutos (passo interno 10 min), volume em L.
   O que vem de estudo está marcado [E]; o que vem do caderno Só Bioflocos [C]; modelo do jogo [M]. */
(function (root) {
  "use strict";

  /* ---------- utilidades ---------- */
  function rng(st) { // mulberry32, estado guardado em st.seed
    st.seed = (st.seed + 0x6D2B79F5) | 0; let t = st.seed;
    t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const lerp = (a, b, t) => a + (b - a) * t;
  function interp(tab, x) { // tab = [[x,y],...] crescente
    if (x <= tab[0][0]) return tab[0][1];
    for (let i = 1; i < tab.length; i++) if (x <= tab[i][0]) { const [x0, y0] = tab[i - 1], [x1, y1] = tab[i]; return y0 + (y1 - y0) * (x - x0) / (x1 - x0); }
    return tab[tab.length - 1][1];
  }
  function gauss(st) { let u = 0, v = 0; while (u === 0) u = rng(st); while (v === 0) v = rng(st); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }

  /* ---------- constantes ---------- */
  const TANK = { diam: 5.4, depth: 0.87 };
  TANK.area = Math.PI * (TANK.diam / 2) ** 2; // ~22,9 m²
  TANK.vol = TANK.area * TANK.depth * 1000;   // ~19.900 L

  // Salvador-Ondina, normais aproximadas (INMET 1991–2020, a conferir) [E aprox.]
  const CLIMA = {
    tmed: [27.0, 27.3, 27.4, 26.8, 25.9, 25.0, 24.4, 24.4, 25.1, 25.9, 26.4, 26.8],
    chuva: [105, 120, 155, 310, 330, 250, 190, 125, 100, 105, 110, 85]
  };
  // tabela de ração do app (peso g, % biomassa/dia, tratos) [manual do Wagner]
  const TABELA = [[0, 15, 6], [0.2, 12, 5], [0.5, 10, 5], [1, 6, 5], [3, 5, 4], [5, 4, 4], [10, 3.5, 3], [15, 3, 3]];
  const CURVA = [0.02, 0.05, 0.15, 0.4, 0.8, 1.5, 3, 4.5, 6, 7.5, 9, 10.5, 12, 13.5, 15, 16.5, 18]; // peso por semana a ~29 °C
  const APT = [[18, 0.2], [20, 0.5], [24, 0.75], [28, 1], [31, 1], [33, 0.8], [35, 0.5]]; // apetite por temperatura, Zhang 2025 [E]
  const GTEMP = [[16, 0.0], [20, 0.22], [23, 0.56], [26, 0.68], [29, 1.0], [32, 0.91], [35, 0.6], [38, 0.2]]; // Fóes (FURG) [E]
  // CL50 96 h por salinidade [E]: nitrito Lin & Chen 2003, Gross 2004; NH3 Lin & Chen 2001 (15 e 35 ppt aproximados)
  const LC_NO2 = [[2, 8.4], [15, 76.5], [25, 178.3], [35, 321.7]];
  const LC_NH3 = [[5, 0.9], [15, 1.2], [25, 1.57], [35, 1.60]];
  const odPct = v => Math.round(v / 6.9 * 100) + "% (" + (+v).toFixed(1) + " mg/L)"; // 100% ≈ 6,9 mg/L a 28 °C e 22 ppt (limiares §30)
  const KIT = { tan: 2.2, no2: 0.3, alk: 1.66, ph: 0.29 }; // R$ por teste: amônia 109,99/50 (Petz), nitrito 59,90/200, KH 49,90/30, pH 34,90/120 (Cobasi), conferidos 26/11/2026
  const ENERGIA = { kw: 0.184, tarifa: 0.755 }; // Wagner 27/11: 1 soprador de 1 cv (0,735 kW) para 4 tanques e conta de luz de R$ 400 por mês = R$ 100 por tanque (0,184 kW × 24 h × 30 d × R$ 0,755)
  const SAFE = { nh3: 0.16, no2_25: 15.2, no3: 177, co2: 5.9 };

  const PRECOS = { // R$ por kg, L ou unidade (editável). Conferidos em 26/11/2026 (hospital, pesquisa-precos.md): ração 40% PB US$ 1,20/kg e PL US$ 2,04 o milheiro (Mendes Filho et al. 2026, Paraíba, ago/2024, câmbio 5,6145); farelo R$ 1,40 (MF Rural); cal hidratada R$ 1,20 (Telhanorte); HTH R$ 118 (Magalu); bicarbonato R$ 5,50 (sacos de 25 kg, JRG e AB Araújo); açúcar R$ 3,36 (SEI-BA, Salvador set/2026); NH4Cl P.A. R$ 42 (Loja do Laboratório; produto controlado pela PF); nitrificante R$ 425/kg, 1 g/m³ (Nutribacter, MyFishWorld); sonda de OD R$ 1.234 (Magalu); ácido fosfórico 85% R$ 70,90/L (Casa dos Químicos); Azomite R$ 30,40, KCl R$ 6,40, MgSO4 R$ 1,68, gesso R$ 1,00, cal virgem R$ 1,15 (MF Rural); tiossulfato R$ 31,87 (Didática SP); vitamina C R$ 50,78 (Brewhouse). Preço do Wagner (27/11): Bactrat P, Nutrat e Oxitrat, R$ 300 cada. Água: Embasa, R$ 13,94/m³. SEM FONTE (estimativa): catalisador, cloreto de cálcio, mantas, TCBS, PCR.
    hth: 118, tiossulfato: 31.87, bicarbonato: 5.5, cal_hidratada: 1.2, cal_virgem: 1.15, gesso: 1.0, acido_fosforico: 70.9, vitamina_c: 50.78,
    acucar: 3.36, farelo: 1.4, bactrat: 300, nutrat: 300, catalisador: 500, cacl2: 15, azomite: 30.4, oxitrat: 300, kcl: 6.4, mgso4: 1.68, nh4cl: 42,
    racao: 6.74, sal: 1.2 /* sal marinho R$/kg: estimativa sem fonte, mesma do app */, pl: 0.0115, nitrificante: 8.5, floco_vizinho: 0, mantas: 350, agua_doce: 0.014, kit: 0, pcr: 250, tcbs: 30, sonda_od: 1234, decantador: 600
  };
  // unidade de cada item: g, mL, L, un
  const ITENS = {
    hth: { n: "Cloro HTH 65%", u: "g", pack: 1000 }, tiossulfato: { n: "Tiossulfato de sódio", u: "g", pack: 1000 },
    bicarbonato: { n: "Bicarbonato de sódio", u: "g", pack: 25000 }, cal_hidratada: { n: "Cal hidratada", u: "g", pack: 20000 },
    cal_virgem: { n: "Cal virgem", u: "g", pack: 20000 }, gesso: { n: "Gesso agrícola", u: "g", pack: 40000 },
    acido_fosforico: { n: "Ácido fosfórico 85%", u: "mL", pack: 1000 }, vitamina_c: { n: "Vitamina C (ácido ascórbico)", u: "g", pack: 1000 },
    acucar: { n: "Açúcar", u: "g", pack: 5000 }, farelo: { n: "Farelo de arroz (puim)", u: "g", pack: 30000 },
    bactrat: { n: "Bactrat P (probiótico)", u: "g", pack: 1000 }, nutrat: { n: "Nutrat", u: "mL", pack: 1000 },
    catalisador: { n: "Catalisador de flocos", u: "mL", pack: 1000 }, azomite: { n: "Azomite", u: "g", pack: 20000 },
    oxitrat: { n: "Oxitrat (oxigênio em pó)", u: "g", pack: 1000 }, kcl: { n: "Cloreto de potássio (KCl)", u: "g", pack: 5000 }, cacl2: { n: "Cloreto de cálcio di-hidratado (27% Ca)", u: "g", pack: 25000 },
    mgso4: { n: "Sulfato de magnésio", u: "g", pack: 5000 }, nh4cl: { n: "Cloreto de amônio (NH4Cl)", u: "g", pack: 1000 }, racao: { n: "Ração 40% PB", u: "g", pack: 25000 },
    nitrificante: { n: "Nitrificante comercial", u: "un", pack: 1 }, mantas: { n: "Telas verticais de poliéster (substrato)", u: "un", pack: 1 },
    sonda_od: { n: "Sonda de OD com alarme", u: "un", pack: 1 }, decantador: { n: "Decantador cônico", u: "un", pack: 1 }
  };

  /* ---------- lua ---------- */
  const SINODICO = 29.530588853, LUA_REF = Date.UTC(2000, 0, 6, 18, 14);
  function idadeLua(ms) { let a = ((ms - LUA_REF) / 864e5) % SINODICO; if (a < 0) a += SINODICO; return a; }
  function janelaMuda(ms) { const a = idadeLua(ms); const dN = Math.min(a, SINODICO - a), dC = Math.abs(a - 14.765); return dN <= 2 ? "lua nova" : dC <= 2 ? "lua cheia" : null; }

  /* ---------- química ---------- */
  let EFIC = 0.8; // conversão alimentar na faixa dos estudos (Wagner 22/11): 500/m² dá FCA ~1,35 (Samocha 2012: 1,21–1,40; Krummenauer 2011: 1,29; Silveira 2020: 1,82). Fora do cenário Xu, que tem calibração própria
  function doSat(T, S) { // mg/L, saturação com ar pela equação de Weiss 1970 (mesma da tabela Benson e Krause). Sem bônus de coluna (Wagner, 22/11: "Tirar")
    const K = (T + 273.15) / 100;
    const lnC = -173.4292 + 249.6339 / K + 143.3483 * Math.log(K) - 21.8492 * K + S * (-0.033096 + 0.014259 * K - 0.0017 * K * K);
    return Math.exp(lnC) * 1.429; // mL/L → mg/L
  }
  function pHcalc(alk, co2) { const pK1 = 5.95; const r = (Math.max(alk, 1) / 50) / (Math.max(co2, 0.05) / 44); return clamp(pK1 + Math.log10(r), 5.0, 9.9); }
  function nh3Frac(T, S, pH) { // Emerson + força iônica [E: EPA 1989]
    const TK = T + 273.15, I = 19.9273 * S / (1000 - 1.005109 * S);
    const pKa = 0.09018 + 2729.92 / TK + (0.1552 - 0.000314 * TK) * I; return 1 / (1 + Math.pow(10, pKa - pH));
  }

  /* ---------- estado inicial ---------- */
  function novoEstado(opts) {
    opts = opts || {};
    const start = opts.inicio || Date.UTC(2026, 10, 21, 9, 0); // 21/11/2026 06:00 em Salvador (UTC-3)
    const st = {
      v: 1, seed: (opts.seed || 12345) | 0, modo: opts.modo || "real", inicio: start, t: 0,
      cfg: {
        densidade: opts.densidade || 350 /* revisão científica 29/11 (sim do Wagner): 1º ciclo a 350/m² ≈ 400/m³, perto da maior sobrevivência (Xu 2025: 93,5% a 400/m³) */, nutratForca: opts.nutratForca != null ? opts.nutratForca : 0.2, lua: 1,
        precos: Object.assign({}, PRECOS), imprevistos: {}, salLab: 28, fartura: opts.fartura !== false,
        partida: Object.assign({ nh4cl: true, nitrif: true, catalisador: false, decantador: true }, opts.partida || {}, opts.solidos === "troca" ? { decantador: false } : {}) /* 29/11 (Wagner: "ter as 2 opções"): decantador false = criação sem decantador, com troca diária pequena de água (Xu 2025) */ /* escolha do Wagner 27/11: partida com ou sem cloreto de amônio e com ou sem nitrificante comercial; 28/11: com ou sem catalisador de flocos */
      },
      dinheiro: 6000, gasto: 0,
      clima: { tipo: "sol", nuvem: 0.2, chuva: false, tAr: 26, tEst: 27, rad: 0, dia: -1, chuvaForte: false },
      estufa: { sombrite: false, aeracao: "normal", decantador: false, temDecantador: true, skimmer: false, mantas: false, sondaOD: false },
      agua: {
        cheio: false, V: 0, T: 27, S: 0, alk: 0, Ca: 0, Mg: 0, K: 0, P: 0.02, DO: 0, CO2: 0.8, TAN: 0, NO2: 0, NO3: 0, Cl: 0, ClMax: 0, ClHoras: 0,
        C: 0, OMc: 0, H: 0, Bac: 0, AOB: 0, NOB: 0, alg: 0, ciano: 0, zoo: 0, lodo: 0, diasSemRodo: 0, nutrat: 0, cat: 0, colapso: 0,
        vib: 3, sulf: 0, azoAgua: 0, patog: { wssv: false, imnv: false, nhp: false, ehp: false }, hist24: [], SHist: []
      },
      camarao: {
        n0: 0, n: 0, W: 0, povoado: null, despescado: false, TaclHist: [], pm: 0, casca: 0.8, estresse: 0, branquia: 0,
        fome: 0, comido: 0, dadoHoje: 0, comidoHoje: 0, demandaHoje: 0, racaoTotal: 0, ganhoKg: 0, biomIni: 0, sobraHoje: 0,
        cargas: { nh3: 0, no2: 0, co2: 0, sulf: 0 }, fk: { nh3: 0, no2: 0, co2: 0, sulf: 0, sal: 0 },
        mortes: {}, doencas: { ahpnd: 0, wssv: 0, imnv: 0, nhp: 0, fezes: 0 }, despescas: [], aclimatado: null, colhidoKg: 0, receita: 0
      },
      bombona: { fase: "vazia", t0: 0, pH: 7, bicarb: false, cat: false, qual: 0, litros: 0 }, balde: { on: false, t0: 0 },
      estoque: { hth: 1000, tiossulfato: 0, bicarbonato: 25000, cal_hidratada: 20000, cal_virgem: 0, gesso: 40000, acido_fosforico: 1000, vitamina_c: 0,
        acucar: 5000, farelo: 30000, bactrat: 1000, nutrat: 1000, catalisador: (opts.partida && opts.partida.catalisador) ? 1000 : 0, azomite: 5000, oxitrat: 1000, kcl: 0, cacl2: 0, mgso4: 0, nh4cl: 1000, racao: 25000,
        nitrificante: 0, mantas: 0, sonda_od: 0, decantador: 0 },
      usado: {}, entregas: [], log: [], leituras: [], hist: [], eventos: [], vistos: {}, azoPorKg: 3, fim: null,
      obs: { mortosVistos: 0 }
    };
    return st;
  }

  /* ---------- tempo e clima ---------- */
  function agoraMs(st) { return st.inicio + st.t * 60000; }
  function horaLocal(st) { const d = new Date(agoraMs(st) - 3 * 3600e3); return d.getUTCHours() + d.getUTCMinutes() / 60; }
  function diaIdx(st) { return Math.floor((st.t + 6 * 60) / 1440); } // dia do jogo (vira à meia-noite local)
  function mesLocal(st) { return new Date(agoraMs(st) - 3 * 3600e3).getUTCMonth(); }

  function sorteiaDia(st) {
    const m = mesLocal(st), c = st.clima;
    const pChuva = clamp(CLIMA.chuva[m] / 400 + 0.1, 0.12, 0.75);
    let tipo;
    if (c.dia >= 0 && rng(st) < 0.45) tipo = c.tipo; // persistência
    else { const r = rng(st); tipo = r < pChuva ? (rng(st) < 0.3 ? "chuva forte" : "chuva") : (r < pChuva + (1 - pChuva) * 0.38 ? "nublado" : "sol"); }
    if (c.solForcado > 0) { c.solForcado--; tipo = "sol"; } // desafio da onda de calor: "três dias de sol forte"
    c.tipo = tipo; c.chuva = tipo.startsWith("chuva"); c.chuvaForte = tipo === "chuva forte";
    c.nuvem = { sol: 0.15, nublado: 0.7, chuva: 0.85, "chuva forte": 0.95 }[tipo] + (rng(st) - 0.5) * 0.1;
    c.tMedDia = CLIMA.tmed[m] + { sol: 0.6, nublado: -0.5, chuva: -1.2, "chuva forte": -1.8 }[tipo] + gauss(st) * 0.6;
    // frente fria rara (mais comum mai–ago) [M]
    if (imp(st, "frente_fria") && rng(st) < ([4, 5, 6, 7].includes(m) ? 0.04 : 0.008)) { c.tMedDia -= 3.5; c.frente = 3; ev(st, "aviso", "Frente fria chegando: o ar vai esfriar por uns 3 dias.", "frente_fria"); }
    if (c.frente > 0) { c.frente--; c.tMedDia -= 3; }
    // onda de calor [M]
    if (imp(st, "calor") && rng(st) < ([0, 1, 2, 10, 11].includes(m) ? 0.03 : 0.005)) { c.calor = 3; ev(st, "aviso", "Onda de calor: dias mais quentes vêm aí.", "calor"); }
    if (c.calor > 0) { c.calor--; c.tMedDia += 2.2; }
    // água doce entrando pela chuva forte [M]
    if (c.chuvaForte && st.agua.cheio && imp(st, "agua_doce") && rng(st) < 0.15) { adicionaAgua(st, 300, 0); ev(st, "aviso", "Entrou água da chuva no tanque (cerca de 300 L).", "agua_doce"); }
    c.dia = diaIdx(st);
  }
  function imp(st, k) { const v = st.cfg.imprevistos[k]; return v !== false; }

  function atualizaClima(st, dtH) {
    const c = st.clima; if (c.dia !== diaIdx(st)) sorteiaDia(st);
    const h = horaLocal(st), nascer = 5.2, por = 17.7;
    const elev = h > nascer && h < por ? Math.sin(Math.PI * (h - nascer) / (por - nascer)) : 0;
    c.elev = elev;
    c.rad = elev * (1 - 0.72 * c.nuvem); // 0–1 fora da estufa
    const amp = { sol: 3.8, nublado: 2.2, chuva: 1.6, "chuva forte": 1.2 }[c.tipo];
    c.tAr = c.tMedDia + amp * Math.sin(2 * Math.PI * (h - 9) / 24);
    const passa = 0.85 * (st.estufa.sombrite ? 0.5 : 1); // plástico e sombrite
    c.luzAgua = c.rad * passa;
    c.tEst = c.tAr + 3 * c.rad * (st.estufa.sombrite ? 0.55 : 1); // estufa esquenta com sol [M]
  }

  /* ---------- eventos e log ---------- */
  function ev(st, tipo, txt, chave) { st.eventos.push({ t: st.t, tipo, txt, chave: chave || null }); if (st.eventos.length > 400) st.eventos.shift(); }
  function logA(st, txt) { st.log.push({ t: st.t, txt }); if (st.log.length > 3000) st.log.shift(); }
  function primeira(st, chave, tipo, txt) { if (st.vistos[chave]) return; st.vistos[chave] = st.t; ev(st, tipo || "licao", txt, chave); }

  /* ---------- água: helpers ---------- */
  function Vm3(st) { return st.agua.V / 1000; }
  function adicionaAgua(st, L, Sin, extra) { // dilui
    const a = st.agua; if (!a.cheio && a.V === 0) return;
    const V0 = a.V, V1 = V0 + L, f = V0 / V1;
    ["alk", "Ca", "Mg", "K", "P", "TAN", "NO2", "NO3", "Cl", "C", "OMc", "H", "Bac", "AOB", "NOB", "alg", "ciano", "zoo", "sulf", "azoAgua"].forEach(k => a[k] *= f);
    a.S = (a.S * V0 + Sin * L) / V1;
    if (Sin > 0) { const g = Sin / 35; a.Ca += 412 * g * (1 - f); a.Mg += 1290 * g * (1 - f); a.K += 399 * g * (1 - f); a.alk += 116 * g * (1 - f); }
    else a.alk += 20 * (1 - f);
    a.V = Math.min(V1, TANK.vol * 1.02); // acima da borda, transborda
    if (extra && extra.Cl) a.Cl += extra.Cl * (1 - f);
  }

  /* ---------- passo de 10 min ---------- */
  function passo(st) {
    const dt = 10, dtH = dt / 60;
    const prevDia = diaIdx(st);
    st.t += dt;
    atualizaClima(st, dtH);
    const a = st.agua, cm = st.camarao, c = st.clima;
    if (diaIdx(st) !== prevDia) viraDia(st);
    entregas(st); bombonaPasso(st);
    if (!a.cheio) { amostraHist(st); return; }
    const V = Vm3(st);
    const vivos = cm.n > 0 && !cm.despescado;
    const biomKg = vivos ? cm.n * cm.W / 1000 : 0;
    const T = a.T;
    const thetaB = Math.pow(1.07, T - 28);

    /* temperatura da água: troca com o ar da estufa + sol direto [M] */
    a.T += (0.6 * c.luzAgua - 0.035 * (a.T - (c.tEst - 1.5))) * dtH; // 0,87 m de água: esquenta e esfria devagar

    /* evaporação: sobe a salinidade [M] */
    const evapL = TANK.area * (0.06 + 0.28 * c.rad * (st.estufa.sombrite ? 0.6 : 1)) * dtH; // mm/h × m² = L
    if (evapL > 0 && a.V > 1000) { const f = a.V / (a.V - evapL); ["S", "alk", "Ca", "Mg", "K", "P", "TAN", "NO2", "NO3", "Cl", "C", "OMc", "H", "Bac", "AOB", "NOB", "alg", "ciano", "zoo"].forEach(k => a[k] *= f); a.V -= evapL; }

    /* cloro: some com ar e sol [M]; mata bactérias e algas */
    if (a.Cl > 0.001) {
      const k = 0.008 + 0.02 * (st.estufa.aeracao === "max" ? 1.4 : 1) + 0.035 * c.luzAgua;
      a.Cl *= Math.exp(-k * dtH); if (a.Cl >= 5) a.ClHoras += dtH;
      const kill = Math.exp(-Math.min(a.Cl, 30) * 0.15 * dtH);
      a.H *= kill; a.Bac *= kill; a.AOB *= kill; a.NOB *= kill; a.alg *= kill; a.zoo *= kill; a.ciano *= kill;
      if (a.Cl < 1 && a.ClMax > 1 && !a.clResolvido) { // cloro forte por tempo suficiente mata o que veio na água crua [E: manual 10–20 ppm; Rekha et al., IJVASR 49(4): 10 ppm de cloro ativo zerou a carga bacteriana]
        a.clResolvido = true; const pk = Math.min(0.97, clamp(a.ClHoras / 6, 0, 1) * 0.97 + (a.ClHoras < 6 && a.ClMax >= 5 ? 0.2 : 0));
        for (const k in a.patog) if (a.patog[k] && rng(st) < pk) a.patog[k] = false; a.vib = Math.min(a.vib, 3.2 - 1.2 * clamp(a.ClHoras / 6, 0, 1)); }
      if (a.Cl < 0.05 && !st.vistos.cloro_zero && a.ClMax > 1) primeira(st, "cloro_zero", "licao", "O cloro chegou perto de zero. Confirme com o teste antes de inocular ou povoar.");
    }

    /* oxigênio */
    const sat = doSat(a.T, a.S);
    // difusores do tanque (pedido do Wagner, 22/11): disco de membrana de 260 mm, bolha fina de 1 a 3 mm, soltos no fundo, 1 por m² (23 no tanque: 22,9 m² de fundo; regra do caderno Só Bioflocos).
    // Duas funções: oxigenar e manter os sólidos em suspensão. Vazão do modelo não confirmada: o kLa segue a calibração de 1 difusor/m² [M].
    // O Nutrat NÃO mexe no kLa: surfactante na bolha baixa a troca de oxigênio (Rosso 2006) e, a 1 mL/m³, o efeito deve ser pequeno (pesquisa-oxigenio §B).
    let kla = st.estufa.aeracao === "max" ? 6.6 : 4.2; // /h [M calibrado: 1 difusor/m²]. ×1,5 em 22/11 quando a saturação passou para a tabela (sem os 8%): mantém a mesma entrada de oxigênio com OD 5 mg/L e baixa só o teto
    if (a.diasSemRodo > 10) kla *= 0.93;
    const TSS = tss(a);
    // respirações (mg O2/L/h)
    const rShrimp = vivos ? biomKg * 1000 * 0.40 * Math.pow(2, (T - 28) / 10) * (1 + 0.3 * cm.estresse) / (a.V) : 0; // 0,4 mg/g/h [M, não conferido]
    const rAgua = (0.25 + 0.0042 * TSS) * thetaB; // SRAC 4503: 2–6 mg/L/h em sistemas carregados [E]
    const fot = a.alg * 0.13 * c.luzAgua * Math.exp(-TSS / 600) * (a.T > 34 ? 0.6 : 1) + a.ciano * 0.1 * c.luzAgua;
    const rAlg = (a.alg + a.ciano) * 0.012 * thetaB;
    /* nitrogênio e carbono */
    const doF = a.DO / (1.2 + a.DO);
    const nitA = 0.5 * a.AOB * a.TAN / (0.5 + a.TAN) * doF * thetaB * phF(st) * (st.estufa.mantas ? 1 : 1) /* telas: ganho de nitrificação sem fonte (era 1,4), desligado 22/11 até ter estudo */;
    const nitN = 0.6 * a.NOB * a.NO2 / (0.6 + a.NO2) * doF * thetaB * phF(st) * (st.estufa.mantas ? 1 : 1) /* telas: ganho de nitrificação sem fonte (era 1,4), desligado 22/11 até ter estudo */;
    const hetCap = 0.012 * (a.H + 6 * a.Bac) * thetaB; /* o catalisador não mexe nas bactérias: age só no floco (Wagner 28/11) */
    const imob = Math.min(hetCap * a.TAN / (1.5 + a.TAN) /* meia-saturação das heterotróficas pela amônia: era 0,3 (nitrificante nunca pegava amônia sem inóculo). 1,5 calibrado 27/11 pela tese do Pimentel (FURG 2025, lida na íntegra, Cap. III–IV, sem maturação, sem cloreto de amônio e sem inóculo: nitrito máximo de 37 a 52 mg/L e 67 a 89% de sobrevivência, com trocas de 30% da água) */ * a.C / (4 + a.C) * doF, a.TAN / dtH * 0.9, a.C / 8 / dtH);
    const minOM = 0.02 * a.OMc * thetaB * (0.3 + doF); // mineralização (mg C/L/h)
    const algUp = Math.min(fot * 0.012, a.TAN / dtH * 0.5);
    // oxigênio consumido por bactérias
    const rBact = nitA * 3.43 + nitN * 1.14 + imob * 8 * 0.6 + minOM * 1.0;
    const prodO2 = fot, consO2 = rShrimp + rAgua + rAlg + rBact;
    { const eq = sat + (prodO2 - consO2) / kla; a.DO = eq + (a.DO - eq) * Math.exp(-kla * dtH); } // conta exata do passo (sabatina 22/11: o passo de 10 min com ar no máximo passava do equilíbrio)
    if (a.DO < 0.05) a.DO = 0.05;
    a._resp = { rShrimp, rAgua, rBact, fot, sat, kla };

    /* CO2 */
    a.CO2 += (consO2 * 1.1 * 0.85 - prodO2 * 1.2 - kla * 0.9 * (a.CO2 - 0.7)) * dtH;
    a.CO2 = clamp(a.CO2, 0.1, 80);

    /* fluxos de N (mg N/L) */
    const excr = vivos ? cm._excrH || 0 : 0; // calculado na alimentação
    a.TAN += (excr + minOM / 14 - nitA - imob - algUp * 0.8) * dtH; /* alga tira 80% da TAN e 20% do nitrato: soma 1× o que absorve */
    a.NO2 += (nitA - nitN) * dtH;
    a.NO3 += (nitN - algUp * 0.2) * dtH;
    a.TAN = Math.max(0, a.TAN); a.NO2 = Math.max(0, a.NO2); a.NO3 = Math.max(0, a.NO3);
    a.C = Math.max(0, a.C - imob * 8 * dtH - 0.004 * a.C * dtH);
    a.OMc = Math.max(0, a.OMc - minOM * dtH);
    // alcalinidade [E: 7,14 por N nitrificado; 3,57 por N imobilizado]
    a.alk = Math.max(2, a.alk - (nitA * 7.14 + imob * 3.57) * dtH);
    // crescimento de bactérias
    const yA = 0.054, yN = 0.0192;
    a.AOB += (yA * nitA - 0.002 * a.AOB) * dtH; a.NOB += (yN * nitN - 0.0015 * a.NOB) * dtH;
    a.AOB = Math.max(a.AOB, 2e-5); a.NOB = Math.max(a.NOB, 2e-5);
    let decH = 0.003 /* calibrado 22/11 pelo Nunes & Castro (sem remoção de sólidos: 79,4%, SST até 783) */ + (a.DO < 1 ? 0.03 : 0) + 0.002 * st.cfg.nutratForca * 5 * clamp(a.nutrat, 0, 1.5); // Nutrat = biossurfactante emulsificante: solta gordura e matéria orgânica e acelera a oxidação/renovação do floco (Nadella 2020: emulsificante; caderno: sólidos caem em 12–36 h). Tamanho SEM FONTE (aposta do Wagner), força em cfg.nutratForca
    a.H += (imob * 8 * 0.7 - decH * a.H) * dtH; a.H = Math.max(a.H, 0.05);
    a.OMc += decH * a.H * 0.25 * dtH;
    a.Bac = Math.max(0, a.Bac - 0.025 * a.Bac * dtH);
    // floco morre quando falta oxigênio [C: 15 min sem ar mata metade]
    if (a.DO < 0.8 && a.H > 20) { const morto = a.H * 0.4 * dtH; a.H -= morto; a.OMc += morto * 0.5; a.TAN += morto * 0.06; a.colapso = 1; }
    if (a.colapso > 0) a.colapso = Math.max(0, a.colapso - dtH / 72);
    // algas e cianobactéria [M]
    const N = a.TAN + a.NO3 * 0.3;
    const muAlg = 0.2 * c.luzAgua * N / (0.1 + N) * Math.pow(1.05, T - 28) * Math.exp(-Math.max(0, TSS - 1.3 * a.alg) / 130) * (a.Cl > 0.1 ? 0 : 1);
    a.alg += (muAlg * a.alg - 0.008 * a.alg - 0.002 * a.zoo * a.alg / (5 + a.alg)) * dtH + (a.Cl > 0.1 ? 0 : 0.004 * dtH);
    const muCi = 0.03 * c.luzAgua * a.P / (0.8 + a.P) * (a.T > 29 ? 1.4 : 0.6) * (N < 1 ? 1.3 : 1);
    a.ciano += (muCi * a.ciano - 0.008 * a.ciano) * dtH + (a.P > 1 ? 0.0003 * dtH : 0);
    a.alg = clamp(a.alg, 0, 120); a.ciano = clamp(a.ciano, 0, 80);
    // zooplâncton come floco e alga [C]
    const food = a.H + a.alg;
    a.zoo += (0.012 * a.zoo * food / (60 + food) * thetaB - 0.003 * a.zoo) * dtH + (a.H > 10 ? 0.0006 * dtH : 0);
    a.zoo = clamp(a.zoo, 0, 60);
    // sólidos: decantador, skimmer, lodo
    if (st.estufa.decantador) { a.H *= Math.exp(-0.12 / 24 * dtH); a.OMc *= Math.exp(-0.2 / 24 * dtH); }
    if (st.estufa.skimmer) { a.OMc *= Math.exp(-0.06 / 24 * dtH); }
    const sedim = 0.0006 * TSS * /* os difusores de disco mantêm o floco suspenso; sem rodo ficam pontos mortos e o lodo acumula */ (a.cat > 0.2 ? 0.5 : 1) * (1 + a.diasSemRodo / 10) * dtH; // g/m³ para o fundo
    a.lodo += sedim; a.H -= sedim * 0.5; a.OMc -= sedim * 0.25; a.H = Math.max(a.H, 0.05); a.OMc = Math.max(a.OMc, 0);
    // sulfeto: lodo + pouco oxigênio no fundo [M]
    const doFundo = a.DO - 0.6 - Math.min(a.diasSemRodo, 40) * 0.1;
    a.sulf += (a.lodo * 0.00011 * (doFundo < 3 ? (3 - doFundo) : 0.1) - a.sulf * 0.25 * (a.DO / 6)) * dtH;
    a.sulf = Math.max(0, a.sulf);
    a.nutrat = Math.max(0, a.nutrat - dtH / 24); a.cat = Math.max(0, a.cat - dtH / 48);
    // Vibrio (log UFC/mL) [M; Samocha: 4–28 mil normal]. Calibrado em 22/11 (pedido do Wagner) para o cenário Xu 2025 a 800/m³ dar ~80% (estudo 79,8%) com troca e sólidos controlados
    const omF = (a.OMc + a.C * 0.5) / 30;
    // Recalibrado em 22/11 (Wagner: "Recalibrar pelo Xu sem simbiótico"): volta para 3,5 log (meia-vida ~3,5 dias; modelo, para o Vibrio alto não sumir sozinho) para não travar no teto nem no piso.
    // 0,47 = Xu 2025 sem simbiótico e sem AHPND (800/m³ 79,8% no jogo, estudo 79,8%; 200/m³ 97%, estudo 94,6%). 0,8 = simbiótico/probiótico no bioflocos corta ~65% da mortalidade (Aguilera-Rivera 2014: 77% → 92%, p<0,05)
    const dv = 0.4 * (0.47 * clamp(omF, 0, 3) + 0.05 * (a.T - 28) - 0.8 * clamp(a.Bac, 0, 1) - 0.25 * clamp(a.H / 150, 0, 1) + 0.04 - 0.5 * (a.vib - 3.5)) / 24;
    a.vib = clamp(a.vib + dv * dtH, 2, 7.2);

    /* camarão */
    if (vivos) camaraoPasso(st, dtH, biomKg);
    amostraHist(st);
  }

  function phF(st) { const p = pHcalc(st.agua.alk, st.agua.CO2); return clamp(1 - Math.abs(p - 7.9) * 0.5, 0.15, 1) * (p < 7.0 ? 0.5 : 1) * clamp((st.agua.alk - 12) / 40, 0, 1); }
  function semDec(st) { return !!(st.cfg && st.cfg.partida && st.cfg.partida.decantador === false); }
/* alvo de sólidos sem decantador: Xu et al. 2025 (Fishes 10:326, texto completo) segurou 200, 300, 400 e 500 mg/L a 200, 400, 600 e 800/m³; reta entre os pontos (regra do app); cone = sólidos/25 (conversão do simulador) */
function alvoSolidos(st) { const d3 = (st.cfg.densidade || 350) / TANK.depth, sst = Math.min(500, Math.max(200, 100 + 0.5 * d3)); return { d3, sst, cone: sst / 25 }; }
function tss(a) { return a.H + 1.8 * a.OMc + 1.3 * a.alg + a.zoo * 1.2 + a.ciano * 1.3 + a.azoAgua + 3; }

  /* ---------- camarão ---------- */
  function cargaToxica(st, k, C, lc50, b, dtH, sens) {
    const cm = st.camarao; const n = 1 / b, L50 = 12 / Math.LN2 * (1 - Math.pow(2, -96 / 12));
    cm.cargas[k] = cm.cargas[k] * Math.exp(-Math.LN2 / 12 * dtH) + Math.pow(C * sens / lc50, n) * dtH;
    const L = cm.cargas[k]; if (L <= 0) return 0;
    const F = 1 / (1 + Math.pow(L50 / L, 4 * b)); // [E] limiares B.3: com meia-vida de 12 h a carga em equilíbrio na CL50 é 12/ln2 × (1 − 2^(−96/12)) ≈ 17,2; assim 96 h na CL50 matam 50%
    let h = 0;
    if (F > cm.fk[k]) { h = (F - cm.fk[k]) / (1 - cm.fk[k]); cm.fk[k] = F; } else cm.fk[k] = Math.max(F, cm.fk[k] * Math.exp(-dtH / 48));
    return h; // fração morta neste passo
  }

  function manejoNaMuda(st, oque) { // regra: evitar biometria na janela (muda-modelo.md); só estresse, sem perda inventada [M]
    const cm = st.camarao; if (!(cm.n > 0) || !janelaMuda(agoraMs(st))) return "";
    cm.estresse = clamp(cm.estresse + 0.15, 0, 1); return ` Janela de muda: ${oque} com casca mole estressou o lote (o manual manda evitar).`;
  }
  function camaraoPasso(st, dtH, biomKg) {
    const a = st.agua, cm = st.camarao, c = st.clima;
    const pH = pHcalc(a.alk, a.CO2);
    const nh3 = a.TAN * nh3Frac(a.T, a.S, pH);
    const sens = (1 + 1.5 * cm.pm) * (cm.W < 1 ? 1.6 : 1) * (1 + 0.5 * cm.branquia);
    const fr = {}; // fração morta neste passo por causa
    fr.amonia = cargaToxica(st, "nh3", nh3, interp(LC_NH3, a.S), 0.45, dtH, sens);
    fr.nitrito = cargaToxica(st, "no2", a.NO2, interp(LC_NO2, a.S), 0.31, dtH, sens / (1 + 1.5 * cm.pm)); // [E] Gross 2004: camarão em muda não é mais sensível ao nitrito
    fr.co2 = cargaToxica(st, "co2", a.CO2, 59, 0.57, dtH, sens);
    fr.sulfeto = cargaToxica(st, "sulf", a.sulf, 4.26, 0.4, dtH, sens);
    const hz = {}; // taxa por hora
    hz.oxigenio = 0.6 / (1 + Math.exp((a.DO - 1.0 - 0.4 * cm.pm) / 0.15));
    const tAcl = cm.TaclHist.length ? cm.TaclHist.reduce((s, x) => s + x, 0) / cm.TaclHist.length : a.T;
    const ctMax = 30.1 + 0.41 * tAcl, ctMin = 3.8 + 0.24 * tAcl;
    hz.calor = (a.T > ctMax - 3 ? 0.02 * Math.exp(a.T - (ctMax - 3)) : 0) + (a.T > 32.5 ? 0.0004 * Math.pow(a.T - 32.5, 2) : 0); // calor crônico [M]
    hz.frio = a.T < ctMin + 3 ? 0.02 * Math.exp((ctMin + 3) - a.T) : 0;
    hz.pH = pH < 6.5 ? 0.0015 * Math.pow((6.5 - pH) / 0.5, 2) : pH > 9.3 ? 0.002 * Math.pow((pH - 9.3) / 0.5, 2) : 0; // faixa letal não achada em estudo [M]
    hz.nitrato = a.NO3 > 177 ? Math.exp(interp([[177, -12], [435, -7.7], [910, -6.27]], a.NO3)) : 0;
    hz.cloro = a.Cl > 0.05 ? 0.3 * a.Cl / (0.1 + a.Cl) : 0;
    const satR = a.DO / doSat(a.T, a.S);
    hz.bolha = satR > 1.5 ? 0.004 * (satR - 1.5) / 0.1 : 0;
    hz.natural = 0.000012;
    hz.sulfeto = a.sulf > 0.1 ? 0.00025 * Math.pow(a.sulf / 0.85, 1.5) : 0; // crônico [E: Li 2017, 0,85 mg/L por 21 d reduz a sobrevivência; M: tamanho]
    // fome e canibalismo [M]
    hz.fome = cm.fome > 0.6 ? 0.0006 * (cm.fome - 0.6) / 0.4 : 0;
    hz.canibalismo = 0.0006 * cm.pm * (1 - cm.casca) * (0.5 + cm.fome) * (st.cfg.densidade / 500) * (st.estufa.mantas ? 0.37 : 1); // telas verticais: mortalidade 36,5% → 13,5% a 500/m² (Zhang 2010)
    hz.espaco = cm.W >= 6 ? interp([[0, 0], [1111, 0], [1388, 0.0097], [1667, 0.0135], [2500, 0.025]], st.cfg.densidade / TANK.depth) / 24 * (st.estufa.mantas ? 0.37 : 1) : 0; // [E] Fróes et al. 2013 (Pesq Agropec Bras 48:878), 6–12 g em 40 dias: até 1.111/m³ 91–95%, 1.388/m³ 63%, 1.667/m³ 54%; autores: espaço e canibalismo
    // doenças
    const d = cm.doencas, diasCult = (st.t - cm.povoado) / 1440;
    hz.vibriose = a.vib > 4.6 ? 0.00025 * (a.vib - 4.6) * (0.5 + cm.estresse) : 0;
    hz.ahpnd = d.ahpnd > 0 ? 0.03 * d.ahpnd : 0;
    hz.mancha_branca = d.wssv > 0 ? 0.045 * d.wssv * (a.T > 32 ? 0.3 : 1) : 0;
    hz.mionecrose = d.imnv > 0 ? 0.0004 * d.imnv : 0; // crônica [M]
    hz.nhp = d.nhp > 0 ? 0.0015 * d.nhp : 0;
    hz.caibra = (a.K < 0.2 * 399 * a.S / 35 || a.Mg < 0.12 * 1290 * a.S / 35) ? 0.0004 : 0; // [E: Roy 2007, Aquaculture 262:461: a 4 ppt, Mg 10 mg/L (~7% da água do mar) deu 60% de sobrevivência e 20 mg/L (~14%) 90–97%; K 5 mg/L (~11%) 21% em PL]
    // salinidade: choque (24 h) [E: 35→0 por 30 min, 99% em intermuda, 54% em pré-muda]
    a.SHist.push(a.S); if (a.SHist.length > 144) a.SHist.shift();
    const dS = Math.abs(a.S - a.SHist[0]);
    const Fsal = dS > 0.5 ? 1 / (1 + Math.pow(15 / dS, 3)) * (1 + cm.pm) : 0;
    if (Fsal > cm.fk.sal) { fr.salinidade = (Fsal - cm.fk.sal) / (1 - cm.fk.sal); cm.fk.sal = Fsal; } else { cm.fk.sal = Math.max(Fsal, cm.fk.sal * 0.99); }
    if (st.modo === "treino") { hz.ahpnd *= 0.5; hz.mancha_branca *= 0.5; hz.mionecrose *= 0.5; hz.nhp *= 0.5; }
    // aplica mortes
    let sobrevive = 1; const partes = {};
    for (const k in fr) { if (fr[k] > 0) { partes[k] = fr[k]; sobrevive *= 1 - fr[k]; } }
    for (const k in hz) { if (hz[k] > 0) { const f = 1 - Math.exp(-hz[k] * dtH); partes[k] = (partes[k] || 0) + f; sobrevive *= 1 - f; } }
    const mortos = cm.n * (1 - sobrevive);
    if (mortos > 0) {
      const tot = Object.values(partes).reduce((s, x) => s + x, 0);
      for (const k in partes) cm.mortes[k] = (cm.mortes[k] || 0) + mortos * partes[k] / tot;
      cm.n -= mortos; cm.mortosDia = (cm.mortosDia || 0) + mortos;
      const kgM = mortos * cm.W / 1000; a.OMc += kgM * 1000 * 0.12 / Vm3(st); a.TAN += kgM * 1000 * 0.012 / Vm3(st) * 0.3;
      if (mortos / Math.max(cm.n, 1) > 0.005) ev(st, "alarme", "Mortalidade alta nesta hora. Confira oxigênio, amônia, nitrito e temperatura.", "mort_alta");
    }
    // estresse [M]
    let s = 0;
    if (a.DO < 4) s += (4 - a.DO) * 0.15; if (nh3 > SAFE.nh3) s += 0.2; if (a.NO2 > interp(LC_NO2, a.S) * 0.1) s += 0.2;
    if (a.T < 25 || a.T > 32) s += 0.15; if (pH < 7.2 || pH > 8.6) s += 0.15; if (tss(a) > 700) s += 0.15; if (dS > 3) s += 0.2;
    if (a.sulf > 0.1) s += 0.2; if (cm.fome > 0.5) s += 0.1;
    cm.estresse = clamp(cm.estresse + (s * 0.08 - 0.02 * cm.estresse) * dtH, 0, 1);
    // brânquia preta [M]
    const gAlvo = clamp((tss(a) - 800) / 600 + a.sulf * 2 + (nh3 > 0.3 ? 0.3 : 0), 0, 1);
    cm.branquia = clamp(cm.branquia + (gAlvo - cm.branquia) * 0.01 * dtH, 0, 1);
    // muda [M; janela lunar do app]
    const intervalo = (cm.W < 1 ? 3 : cm.W < 5 ? 5 : cm.W < 12 ? 8.5 : 13) * (a.T < 24 ? 1.4 : a.T > 29 ? 0.9 : 1);
    const jan = janelaMuda(agoraMs(st)) ? 1 + 0.9 * st.cfg.lua : 1 - 0.3 * st.cfg.lua;
    const h = horaLocal(st), noite = h < 5 || h > 20 ? 2.2 : 0.4;
    const fMuda = jan * noite / intervalo / 24 * dtH;
    cm.pm = clamp(cm.pm * Math.exp(-dtH / (Math.min(36, 8 + 2.5 * cm.W) * (1 + (1 - cm.casca)))) + fMuda, 0, 1);
    cm.mudaHoje = (cm.mudaHoje || 0) + fMuda;
    a.alk = Math.max(2, a.alk - fMuda * biomKg * 0.2 / Vm3(st) * 20); // muda puxa carbonato [M]
    a.Ca = Math.max(0, a.Ca - fMuda * biomKg * 0.13 / Vm3(st) * 20); a.K = Math.max(0, a.K - fMuda * biomKg * 0.04 / Vm3(st) * 20); a.Mg = Math.max(0, a.Mg - fMuda * biomKg * 0.05 / Vm3(st) * 20); // [M] caem devagar (muda-modelo.md); velocidade sem estudo
    // força da casca
    const mgca = a.Mg / Math.max(a.Ca, 1), mgk = a.Mg / Math.max(a.K, 1);
    const ratioOk = (mgca > 2.3 && mgca < 4.2 ? 1 : 0.8) * (mgk > 2.3 && mgk < 4.2 ? 1 : 0.85);
    const azo = 0.9 + 0.1 * clamp(st.azoPorKg, 0, 4) / 3;
    const pHst = Math.abs(pH - (a._pHontem || pH)) < 0.4 ? 1 : 0.85;
    const cAlvo = clamp((a.alk - 70) / 90, 0.2, 1) * ratioOk * azo * pHst * (1 - 0.3 * cm.estresse);
    cm.casca = clamp(cm.casca + (cAlvo - cm.casca) * 0.02 * dtH, 0, 1);
    // aclimatação da temperatura
    if (!cm._tah || st.t - cm._tah >= 360) { cm.TaclHist.push(a.T); if (cm.TaclHist.length > 28) cm.TaclHist.shift(); cm._tah = st.t; }
    // excreção a partir do que foi comido (distribui ao longo de ~6 h)
    cm._excrBuf = (cm._excrBuf || 0); const sai = cm._excrBuf * (1 - Math.exp(-dtH / 4));
    cm._excrBuf -= sai; cm._excrH = sai / dtH;
    // fome
    cm.fome = clamp(cm.fome + 0.012 * dtH, 0, 1);
    cm.biomKg = biomKg;
  }

  /* ---------- virada do dia ---------- */
  function viraDia(st) {
    const a = st.agua, cm = st.camarao;
    if (a.cheio) {
      a.diasSemRodo += 1; a._pHontem = pHcalc(a.alk, a.CO2);
      a.hist24.push({ T: a.T, S: a.S }); if (a.hist24.length > 3) a.hist24.shift();
    }
    if (cm.n > 0 && !cm.despescado) {
      // crescimento diário
      // a curva de Fóes já traz o apetite menor da água fria: a fome é medida contra o que ele consegue comer nessa temperatura (senão a temperatura pesaria duas vezes)
      const eat = cm.demandaHoje > 0 ? clamp(cm.comidoHoje / (cm.demandaHoje * 0.97 * interp(APT, mediaT(cm))), 0, 1.1) : 0.3;
      const age = idadePorPeso(cm.W);
      const pot = (curvaPeso(age + (st.cfg.xu ? st.cfg.xu.k : 1) / 7) - curvaPeso(age)) * interp(GTEMP, mediaT(cm)) / interp(GTEMP, 28); // curva do manual (tabela 8.3) vale a 28 °C; a temperatura mexe pela curva de Fóes [E]
      const odF = clamp((minDOdia(st) - 1.5) / 2.5, 0, 1);
      const pH = pHcalc(a.alk, a.CO2), nh3 = a.TAN * nh3Frac(a.T, a.S, pH);
      const toxF = (nh3 > SAFE.nh3 ? 0.8 : 1) * (a.NO2 > interp(LC_NO2, a.S) * 0.085 ? 0.8 : 1) * (a.NO3 > 300 ? 0.85 : 1) * (a.CO2 > 15 ? 0.85 : 1);
      const ts = tss(a), solF = ts > 750 ? 0.75 : ts > 500 ? 0.9 : 1;
      const zooBonus = 1 + 0.08 * clamp(a.zoo / 20, 0, 1);
      const W0 = cm.W;
      cm.W += Math.max(0, pot * (st.cfg.xu ? 1 : EFIC) * Math.pow(eat, 0.8) * odF * toxF * solF * zooBonus * (1 - 0.3 * cm.estresse));
      cm.ganhoKg += cm.n * (cm.W - W0) / 1000;
      cm.ultimoDia = { comido: cm.comidoHoje, dado: cm.dadoHoje, demanda: cm.demandaHoje, mortos: cm.mortosDia || 0, muda: cm.mudaHoje || 0, sobra: cm.sobraHoje };
      cm.bandejaOntem = cm.bandejaCod == null ? null : cm.bandejaCod; cm.bandejaCod = null; cm.travaOntem = cm.travaHoje || 1; cm.travaHoje = 1;
      cm.dadoHoje = 0; cm.comidoHoje = 0; cm.sobraHoje = 0; cm.mortosDia = 0; cm.mudaHoje = 0;
      cm.demandaHoje = cm.n * cm.W / 1000 * 1000 * pctTabela(cm.W) / 100; // g/dia
      // doenças: gatilhos diários
      doencasDia(st);
      // camarões mortos visíveis de manhã [M]
      st.obs.mortosVistos = Math.round((cm.ultimoDia.mortos || 0) * 0.3);
    }
    // eventos bioquímicos com explicação (lições na primeira vez)
    bioEventos(st);
    st._minDO = 99;
  }
  function mediaT(cm) { return cm.TaclHist.length ? cm.TaclHist.slice(-4).reduce((s, x) => s + x, 0) / Math.min(4, cm.TaclHist.length) : 28; }
  function minDOdia(st) { return st._minDO == null || st._minDO > 50 ? st.agua.DO : st._minDO; }
  function curvaPeso(sem) { const c = CURVA, i = Math.floor(sem); if (sem <= 0) return c[0]; if (i >= c.length - 1) return c[c.length - 1] + (sem - (c.length - 1)) * 1.5; return c[i] + (c[i + 1] - c[i]) * (sem - i); }
  function idadePorPeso(W) { // em semanas (inversa da curva)
    const c = CURVA; if (W <= c[0]) return 0;
    for (let i = 1; i < c.length; i++) if (W <= c[i]) return (i - 1) + (W - c[i - 1]) / (c[i] - c[i - 1]);
    return (c.length - 1) + (W - c[c.length - 1]) / 1.5;
  }
  function pctTabela(W) { let r = TABELA[0]; for (const x of TABELA) if (W >= x[0]) r = x; return r[1]; }
  function tratosTabela(W) { let r = TABELA[0]; for (const x of TABELA) if (W >= x[0]) r = x; return r[2]; }
  const HORAS_TRATO = { 6: [6, 9, 12, 15, 18, 21], 5: [7, 10, 13, 16, 19], 4: [7, 11, 15, 19], 3: [7, 13, 19] }; // nº de tratos da tabela do app
  function horasTrato(W) { return HORAS_TRATO[tratosTabela(W || 0)] || HORAS_TRATO[4]; }

  function doencasDia(st) {
    const a = st.agua, cm = st.camarao, d = cm.doencas, p = a.patog;
    const diasCult = (st.t - cm.povoado) / 1440;
    const h = a.hist24; const dT = h.length >= 2 ? Math.abs(h[h.length - 1].T - h[h.length - 2].T) : 0;
    const dS = h.length >= 2 ? h[h.length - 2].S - h[h.length - 1].S : 0;
    // AHPND: Vibrio alto nos primeiros 35 dias [E: WOAH 30–35 dias]
    if (imp(st, "ahpnd") && d.ahpnd === 0 && diasCult < 35 && a.vib > 4.8 && cm.estresse > 0.35 && rng(st) < 0.12) { d.ahpnd = 0.2; ev(st, "alarme", "Camarões letárgicos no fundo e hepatopâncreas pálido. Pode ser AHPND (Vibrio).", "ahpnd"); }
    if (d.ahpnd > 0) d.ahpnd = a.vib < 4.2 ? Math.max(0, d.ahpnd - 0.15) : Math.min(1, d.ahpnd + 0.2);
    // Mancha branca [E: Millard 2020]
    if (imp(st, "wssv") && p.wssv && d.wssv === 0 && (a.T < 27 || dT > 3.5 || (dS > 3 && a.S < 15)) && rng(st) < 0.25) { d.wssv = 0.1; ev(st, "alarme", "Camarões com manchas brancas na casca e parando de comer.", "wssv"); }
    if (d.wssv > 0) d.wssv = a.T > 32 ? Math.max(0.05, d.wssv * 0.8) : Math.min(1, d.wssv + 0.25);
    // IMNV: estresse alto [M]
    if (imp(st, "imnv") && p.imnv && d.imnv === 0 && cm.estresse > 0.55 && rng(st) < 0.2) { d.imnv = 0.3; ev(st, "alarme", "Alguns camarões com a cauda branca e opaca.", "imnv"); }
    if (d.imnv > 0) d.imnv = cm.estresse < 0.25 ? Math.max(0, d.imnv - 0.05) : Math.min(1, d.imnv + 0.1);
    // NHP: calor + salinidade > 20 [M]
    cm._nhpDias = (a.T > 30 && a.S > 20) ? (cm._nhpDias || 0) + 1 : 0;
    if (imp(st, "nhp") && p.nhp && d.nhp === 0 && cm._nhpDias >= 3 && rng(st) < 0.2) { d.nhp = 0.3; ev(st, "alarme", "Crescimento lento e casca mole em parte do lote.", "nhp"); }
    if (d.nhp > 0) d.nhp = cm._nhpDias === 0 ? Math.max(0, d.nhp - 0.03) : Math.min(1, d.nhp + 0.05);
    // fezes brancas: Vibrio alto + sobra de ração
    const sobra = cm.ultimoDia && cm.ultimoDia.dado > 0 ? cm.ultimoDia.sobra / cm.ultimoDia.dado : 0;
    if (imp(st, "fezes") && a.vib > 5 && sobra > 0.2 && rng(st) < 0.3) { d.fezes = 1; ev(st, "aviso", "Fios brancos boiando na água: fezes brancas.", "fezes"); } else if (d.fezes > 0 && a.vib < 4.5) d.fezes = 0;
  }

  function bioEventos(st) {
    const a = st.agua, cm = st.camarao; if (!a.cheio) return;
    const pH = pHcalc(a.alk, a.CO2);
    if (a.NO2 > 2) primeira(st, "pico_nitrito", "quiz", "Primeiro pico de nitrito: as bactérias que comem amônia já trabalham, as que comem nitrito ainda estão crescendo.");
    if (a.TAN > 1) primeira(st, "pico_amonia", "quiz", "Amônia acima de 1 mg/L.");
    if (a.alk < 120) primeira(st, "alc_baixa", "quiz", "A alcalinidade está caindo: a nitrificação gasta 7 g de alcalinidade para cada 1 g de amônia.");
    if (tss(a) / 25 > 30) primeira(st, "cone_alto", "quiz", "Muito sólido na água (cone acima de 30).");
    if (cm.n > 0 && janelaMuda(agoraMs(st))) primeira(st, "janela_muda", "quiz", "Começou a janela de muda da lua.");
    if (a.colapso > 0.5) primeira(st, "floco_morreu", "quiz", "O floco morreu por falta de oxigênio: a água fica acinzentada e a amônia dispara.");
    if (a.vib > 4.8) primeira(st, "vibrio_alto", "quiz", "O Vibrio está subindo: muita matéria orgânica e calor.");
    if (a.ciano > 8) primeira(st, "ciano", "licao", "Apareceu cianobactéria: água verde-azulada, nata na superfície. Fósforo e calor ajudam ela.");
    if (a.T > 32) primeira(st, "calor_agua", "quiz", "A água passou de 32 °C.");
    if (a.sulf > 0.05) primeira(st, "h2s", "licao", "Cheiro de ovo podre no fundo: o lodo parado está soltando sulfeto.");
  }

  /* ---------- histórico ---------- */
  function amostraHist(st) {
    const a = st.agua; if (a.cheio) st._minDO = Math.min(st._minDO == null ? 99 : st._minDO, a.DO);
    if (st.t % 60 !== 0) return;
    const cm = st.camarao;
    st.hist.push({ t: st.t, T: +a.T.toFixed(2), DO: +a.DO.toFixed(2), pH: a.cheio ? +pHcalc(a.alk, a.CO2).toFixed(2) : null, TAN: +a.TAN.toFixed(3), NO2: +a.NO2.toFixed(3),
      NO3: +a.NO3.toFixed(1), alk: +a.alk.toFixed(0), S: +a.S.toFixed(1), cone: +(tss(a) / 25).toFixed(1), n: Math.round(cm.n), W: +cm.W.toFixed(3), vib: +a.vib.toFixed(2), Cl: +a.Cl.toFixed(2) });
    if (st.hist.length > 6000) st.hist.shift();
  }

  /* ---------- entregas e bombona ---------- */
  function entregas(st) {
    const ok = st.entregas.filter(e => e.t <= st.t);
    if (!ok.length) return;
    ok.forEach(e => { st.estoque[e.item] = (st.estoque[e.item] || 0) + e.qtd; ev(st, "info", `Chegou: ${ITENS[e.item].n}.`, null); });
    st.entregas = st.entregas.filter(e => e.t > st.t);
  }
  function bombonaPasso(st) {
    const bd = st.balde; if (bd.on && (st.t - bd.t0) >= 24 * 60 && !bd.avisou) { bd.avisou = true; ev(st, "info", "O prebiótico fermentou (24 h). Passe para a bombona com 30 g de Bactrat P por balde.", "prebio_pronto"); }
    const b = st.bombona; if (b.fase === "vazia") return;
    const h = (st.t - b.t0) / 60;
    if (b.fase === "simbio") {
      // bacilos acidificam; sem bicarbonato o pH cai abaixo de 5 em ~20 h [C]
      b.pH = clamp(b.pH - (b.morta ? 0 : h < 30 ? 0.11 : 0.03) / 6, 3.8, 7.5);
      if (b.pH < 5) b.morta = true;
      if (b.morta) b.qual = Math.min(b.qual, 0.05);
      else if (h <= 30) b.qual = clamp(h / 24, 0, 1); /* caderno: 24 h de ar forte na bombona */
      else b.qual = Math.max(0.3, 1 - (Math.max(0, (st.t - (b.tf || b.t0)) / 60 - 30)) / 96); // balde novo renova o simbiótico
    }
    if (b.fase === "simbio" && h >= 24 && !b.avisou2) { b.avisou2 = true; ev(st, "info", b.pH < 5 ? "Simbiótico pronto, mas o pH caiu abaixo de 5: bactérias mortas." : "Simbiótico pronto (24 h de ar): tire os 20 L do dia.", "simbio_pronto"); }
  }

  /* ---------- ações ---------- */
  const TEMPO = { od: 5, temp: 2, ph: 5, sal: 5, alk: 15, tan: 15, no2: 15, no3: 15, cl: 10, cone: 30, ca: 15, mg: 15, k: 15, aplicar: 10, trato: 10, biometria: 40, olhar: 3, rodo: 25, tcbs: 10, micro: 20, pcr: 15, encher: 240, aclimatar: 90, despesca: 180, bombona: 15, troca: 60 };

  function gasta(st, item, qtd) { // estoque em segundo plano: nunca falta, o custo entra no relatório
    if (st.cfg.fartura) { const it = ITENS[item], pago = Math.min(qtd, (st.comprado && st.comprado[item]) || 0), resto = qtd - pago; /* o que foi comprado já foi pago: não cobra de novo (hospital 26/11) */
      if (pago > 0) st.comprado[item] -= pago; const v = (st.cfg.precos[item] || 0) * (it && it.u === "un" ? resto : resto / 1000); st.gasto += v; st.dinheiro -= v; st.gastoItem = st.gastoItem || {}; st.gastoItem[item] = (st.gastoItem[item] || 0) + v; st.usado[item] = (st.usado[item] || 0) + qtd; return true; }
    const tem = st.estoque[item] || 0; if (tem < qtd) return false; st.estoque[item] = tem - qtd; return true; }
  function cobra(st, valor, cat) { st.dinheiro -= valor; st.gasto += valor; if (cat) { st.gastoCat = st.gastoCat || {}; st.gastoCat[cat] = (st.gastoCat[cat] || 0) + valor; } }

  const cBalde = acu => 600 * 0.3767 + acu * 0.4211, ACU_MAT = 60 /* açúcar por balde na maturação: proporção da tese do Pimentel (açúcar = 10% do farelo); carbono alto na partida atrasa o nitrito (Xu 2022; revisão científica 29/11, sim do Wagner) */, CBALDE = cBalde(250), NBALDE = 600 * 0.02172; // g de C e de N por balde de 20 L (puim Leite 2020; sacarose 42,11% C)
  let GANCHO = null; // modo automático do jogo: avisa cada ação e medida para a narração (nos testes fica desligado)
  function acao(st, tipo, p) {
    p = p || {}; const a = st.agua, cm = st.camarao; let msg = "", min = 0, ok = true;
    const V = Math.max(Vm3(st), 0.001), dentro = a.cheio;
    const precisaAgua = () => { if (!dentro) { ok = false; msg = "O tanque está vazio."; } return dentro; };
    switch (tipo) {
      case "encher": {
        if (a.cheio) { ok = false; msg = "O tanque já está cheio."; break; }
        const S = clamp(p.sal || 25, 5, 40), g = S / 35; st.cfg.salLab = S; /* Wagner 29/11: as PL são pedidas ao laboratório na salinidade do tanque (manual cap. 7: até 2 ppt de diferença) */
        Object.assign(a, { cheio: true, V: TANK.vol, S, T: st.clima.tAr, alk: 116 * g + 20 * (1 - g), Ca: 412 * g + 10, Mg: 1290 * g + 4, K: 399 * g + 2, P: 0.03,
          DO: doSat(st.clima.tAr, S) * 0.9, CO2: 1.2, TAN: 0.05, NO2: 0.01, NO3: 0.5, Cl: 0, C: 1, OMc: 2, H: 2, Bac: 0, AOB: 2e-4, NOB: 1.5e-4, alg: 0.8, zoo: 0.3, vib: 3.2 });
        a.patog = { wssv: rng(st) < 0.15, imnv: rng(st) < 0.08, nhp: rng(st) < 0.1, ehp: rng(st) < 0.05 };
        cobra(st, TANK.vol * 0.002, "Água");
        msg = `Tanque cheio: ${Math.round(TANK.vol / 1000)} m³ a ${S} ppt (mistura de mar e água doce).`; min = TEMPO.encher; logA(st, msg); break;
      }
      case "cloro": { // g de HTH
        if (!precisaAgua()) break; const g = p.g || 0; if (!gasta(st, "hth", g)) { ok = false; msg = "Falta HTH na prateleira."; break; }
        const mg = g * 0.65 / V; a.Cl += mg; a.ClMax = Math.max(a.ClMax, a.Cl); a.clResolvido = false;
        msg = `${g} g de HTH: cloro ativo +${mg.toFixed(1)} mg/L.`; min = TEMPO.aplicar; logA(st, msg); break;
      }
      case "tiossulfato": { if (!precisaAgua()) break; const g = p.g || 0; if (!gasta(st, "tiossulfato", g)) { ok = false; msg = "Falta tiossulfato."; break; }
        a.Cl = Math.max(0, a.Cl - g / V / 7); msg = `${g} g de tiossulfato: tira até ${(g / V / 7).toFixed(1)} mg/L de cloro.`; min = TEMPO.aplicar; logA(st, msg); break; }
      case "bicarbonato": { if (!precisaAgua()) break; const g = p.g || 0; if (!gasta(st, "bicarbonato", g)) { ok = false; msg = "Falta bicarbonato."; break; }
        a.alk += 0.595 * g / V; msg = `${g} g de bicarbonato: alcalinidade +${(0.595 * g / V).toFixed(0)} mg/L.`; min = TEMPO.aplicar; logA(st, msg); break; }
      case "cal_hidratada": { if (!precisaAgua()) break; const g = p.g || 0; if (!gasta(st, "cal_hidratada", g)) { ok = false; msg = "Falta cal hidratada."; break; }
        const gm = g / V; a.alk += 1.35 * gm; a.CO2 = Math.max(0.1, a.CO2 - 1.19 * gm); a.Ca += 0.54 * gm;
        msg = `${g} g de cal hidratada (${gm.toFixed(0)} g/m³): alcalinidade +${(1.35 * gm).toFixed(0)} e o pH sobe na hora.`; min = TEMPO.aplicar; logA(st, msg);
        if (g > 200) ev(st, "aviso", "Dose grande de cal: o pH pode disparar e deixar a amônia mais tóxica. O manual pede até 100–200 g por vez neste tanque.", "cal_muita"); break; }
      case "cal_virgem": { if (!precisaAgua()) break; const g = p.g || 0; if (!gasta(st, "cal_virgem", g)) { ok = false; msg = "Falta cal virgem."; break; }
        const gm = g / V; a.alk += 1.78 * gm; a.CO2 = Math.max(0.05, a.CO2 - 1.57 * gm); a.Ca += 0.71 * gm; cm.estresse = clamp(cm.estresse + 0.2, 0, 1);
        msg = `${g} g de cal virgem: reação forte, pH dispara.`; min = TEMPO.aplicar; logA(st, msg); primeira(st, "cal_virgem", "licao", "Cal virgem esquenta e dispara o pH. O canal e o manual proíbem."); break; }
      case "gesso": { if (!precisaAgua()) break; const g = p.g || 600; if (!gasta(st, "gesso", g)) { ok = false; msg = "Falta gesso."; break; }
        const dissolvido = Math.min(g, 40); a.Ca += 0.233 * dissolvido / V; a.azoAgua += (g - dissolvido) * 0.1 / V;
        msg = `Balde de gesso decantado (${g} g): só o líquido leitoso. Ganho real: cálcio +${(0.233 * dissolvido / V).toFixed(1)} mg/L; gesso não traz alcalinidade.`; min = TEMPO.aplicar + 10; logA(st, msg);
        primeira(st, "gesso", "licao", "O gesso agrícola é sulfato de cálcio: traz cálcio, mas não alcalinidade. O 'efeito tampão' que o canal cita não aparece na química da água salgada."); break; }
      case "acido_fosforico": { if (!precisaAgua()) break; const mL = p.mL || 0; if (!gasta(st, "acido_fosforico", mL)) { ok = false; msg = "Falta ácido fosfórico."; break; }
        const gm = mL * 1.44 / V; a.alk = Math.max(2, a.alk - 0.816 * gm); a.CO2 += 0.718 * gm; a.P += 0.316 * gm;
        msg = `${mL} mL de ácido fosfórico: alcalinidade −${(0.816 * gm).toFixed(0)}, pH cai, fósforo +${(0.316 * gm).toFixed(2)} mg/L.`; min = TEMPO.aplicar; logA(st, msg);
        if (janelaMuda(agoraMs(st)) && cm.n > 0) { cm.estresse = clamp(cm.estresse + 0.15, 0, 1); ev(st, "aviso", "Mexer no pH na janela da muda estressa o camarão.", null); } break; }
      case "vitamina_c": { if (!precisaAgua()) break; const g = p.g || 0; if (!gasta(st, "vitamina_c", g)) { ok = false; msg = "Falta vitamina C."; break; }
        const gm = g / V; a.alk = Math.max(2, a.alk - 0.284 * gm); a.CO2 += 0.25 * gm; cm.estresse = clamp(cm.estresse - 0.03, 0, 1);
        msg = `${g} g de vitamina C: pH cai um pouco (gasta alcalinidade).`; min = TEMPO.aplicar; logA(st, msg); break; }
      case "acucar": { if (!precisaAgua()) break; const g = p.g || 0; if (!gasta(st, "acucar", g)) { ok = false; msg = "Falta açúcar."; break; }
        a.C += 0.42 * g / V; msg = `${g} g de açúcar dissolvido: carbono rápido para as bactérias.`; min = TEMPO.aplicar; logA(st, msg); break; }
      case "farelo": { if (!precisaAgua()) break; const g = p.g || 0; if (!gasta(st, "farelo", g)) { ok = false; msg = "Falta farelo."; break; }
        a.C += 0.3767 * g * 0.6 / V; a.OMc += 0.3767 * g * 0.25 / V; a.H += 0.25 * g / V; a.TAN += (0.02172 - 0.3767 * 0.25 / 14) * g / V; /* hospital 28/11: o N que vai junto com o carbono para a matéria orgânica sai depois na mineralização (C:N 14); aqui entra só o resto, para o N do puim contar uma vez */ /* puim matéria natural: 37,67% C e 2,17% N (Leite et al. 2020) */
        msg = `${g} g de farelo de arroz (puim) espalhado.`; min = TEMPO.aplicar; logA(st, msg); break; }
      case "simbiotico": { if (!precisaAgua()) break; const b = st.bombona; if (b.fase !== "simbio") { ok = false; msg = "Não há simbiótico na bombona."; break; }
        const L = Math.min(p.L || 20, b.litros); const q = b.morta ? 0.05 : b.qual; const f = L / V, fr = L / Math.max(b.litros, 1);
        const cOut = (b.Cg || 0) * fr, nOut = (b.Ng || 0) * fr; b.Cg = (b.Cg || 0) - cOut; b.Ng = (b.Ng || 0) - nOut; // carbono e N que estão de fato na bombona (1 balde: 600 g puim × 37,67% + 250 g açúcar × 42,11% = 331,3 g C; 600 × 2,17% = 13,03 g N)
        a.Bac += 0.5 * f * q; a.H += 0.8 * f * q; a.C += cOut * 0.6 / V; a.OMc += cOut * 0.25 / V; a.TAN += Math.max(0, nOut - cOut * 0.25 / 14) / V; /* idem: N contado uma vez */ /* 60% solúvel, 25% matéria orgânica, como o puim (regra do app) */
        const flocado = b.cat; if (b.cat) { a.cat = 1; b.cat = false; } /* cada dose de 20 L leva o seu catalisador (regra do app) */
        b.litros -= L; b.ultimo = st.t; if (b.litros <= 5) { b.fase = "vazia"; b.cat = false; b.bicarb = false; b.litros = 0; }
        msg = `${Math.round(L)} L de simbiótico no tanque${q < 0.3 ? " (fraco: bactérias mortas ou imaturo)" : ""}${flocado ? ", flocado pelo catalisador" : ""}.`; min = TEMPO.aplicar; logA(st, msg); break; }
      case "nh4cl": { if (!precisaAgua()) break; const g = p.g || Math.round(V); if (!gasta(st, "nh4cl", g)) { ok = false; msg = "Falta cloreto de amônio."; break; }
        a.TAN += 0.2619 * g / V; msg = `${g} g de cloreto de amônio: amônia +${(0.2619 * g / V).toFixed(2).replace(".", ",")} mg/L para a nitrificante 1 (Nitrosomonas) e a nitrificante 2 (Nitrobacter e Nitrospira) (Pimentel 2025: 1 mg/L do sal por dia na maturação).`; min = TEMPO.aplicar; logA(st, msg); break; }
      case "prebiotico": { const b = st.balde; /* rotina do Wagner (decisão de 26/11, volta ao protocolo antigo): balde de 20 L vedado, 24 h no sol (caderno Só Bioflocos); 4 baldes na partida da bombona, depois 1 por dia (2 na emergência do Vibrio) */
        if (b.on) { ok = false; msg = "O balde já está com prebiótico fermentando."; break; }
        if (a.Cl > 0.05) { ok = false; msg = "O cloro do tanque ainda não zerou: a água mataria os bacilos."; break; }
        const vaz = st.bombona.fase === "vazia", nb = vaz ? 4 : (p.x === 2 ? 2 : 1), acu = cm.n > 0 ? 250 : ACU_MAT;
        if (!gasta(st, "farelo", 600 * nb) || !gasta(st, "acucar", acu * nb) || !gasta(st, "bicarbonato", 100 * nb)) { ok = false; msg = "Falta farelo, açúcar ou bicarbonato."; break; }
        Object.assign(b, { on: true, t0: st.t, avisou: false, n: nb, acu });
        msg = `${nb > 1 ? nb + " baldes" : "1 balde"} de prebiótico de 20 L vedado${nb > 1 ? "s" : ""}, no sol: cada um com 600 g de puim + ${acu} g de açúcar${acu < 250 ? " (maturação: proporção da tese)" : ""} + 100 g de bicarbonato + água do tanque sem cloro${vaz ? " (partida da bombona de 80 L)" : ""}. Fica 24 h sem ar (fase anaeróbica).`; min = TEMPO.bombona; logA(st, msg); break; }
      case "simbio_iniciar": { const b = st.bombona, bd = st.balde; if (!bd.on || (st.t - bd.t0) < 24 * 60) { ok = false; msg = !bd.on ? "Faça o prebiótico no balde primeiro." : "O prebiótico ainda não fermentou (24 h)."; break; }
        const nb = bd.n || 1; if (!gasta(st, "bactrat", 30 * nb)) { ok = false; msg = "Falta Bactrat P (30 g a cada balde, rotina do Wagner)."; break; }
        if (b.fase === "simbio" && !b.morta) { const cab = Math.min(80, b.litros + 20 * nb) - b.litros, fr = cab / (20 * nb); b.litros += cab; b.Cg = (b.Cg || 0) + cBalde(bd.acu ?? 250) * nb * fr; b.Ng = (b.Ng || 0) + NBALDE * nb * fr; /* só entra o carbono do que coube */ b.tf = st.t; bd.on = false;
          msg = `${nb} balde${nb > 1 ? "s" : ""} de prebiótico + ${30 * nb} g de Bactrat P na bombona (${Math.round(b.litros)} L). Depois de 24 h de ar, tire os 20 L do dia.`; min = TEMPO.bombona; logA(st, msg); break; }
        if (b.fase !== "vazia") { st.estoque.bactrat += 30 * nb; ok = false; msg = "A bombona ainda tem simbiótico azedado. Descarte antes."; break; }
        Object.assign(b, { fase: "simbio", t0: st.t, tf: st.t, pH: 7.2, litros: Math.min(80, 20 * nb), lit0: 80, x: 1, Cg: cBalde(bd.acu ?? 250) * nb, Ng: NBALDE * nb, qual: 0, bicarb: false, cat: false, avisou2: false, morta: false, ultimo: null }); bd.on = false;
        msg = `Bombona de ${Math.min(80, 20 * nb)} L com ${nb} balde${nb > 1 ? "s" : ""} de prebiótico + ${30 * nb} g de Bactrat P, ar forte por 24 h.`; min = TEMPO.bombona; logA(st, msg); break; }
      case "bombona_bicarb": { const b = st.bombona; if (b.fase !== "simbio") { ok = false; msg = "Sem simbiótico na bombona."; break; } if (!gasta(st, "bicarbonato", 80)) { ok = false; msg = "Falta bicarbonato."; break; } /* 80 g: regra do app (o caderno só dá a faixa 7,0–7,5) */
        b.bicarb = true; b.pH = Math.min(7.5, b.pH + 1.2); msg = b.morta ? "80 g de bicarbonato na bombona, mas as bactérias já morreram (pH passou abaixo de 5)." : "80 g de bicarbonato na bombona: o pH sobe de novo."; min = 5; logA(st, msg); break; }
      case "bombona_cat": { const b = st.bombona; if (b.fase !== "simbio") { ok = false; msg = "Sem simbiótico na bombona."; break; } const mL = p.mL || CAT_ML; if (!gasta(st, "catalisador", mL)) { ok = false; msg = "Falta catalisador."; break; }
        if (b.pH < 6.8) { ok = false; msg = "Suba o pH da bombona para 7 com bicarbonato antes do catalisador."; st.estoque.catalisador += mL; break; }
        b.cat = true; b.pH = Math.max(6, b.pH - 0.4); msg = `${mL} mL de catalisador no simbiótico com pH 7: o líquido engrossa e flocula na hora (canal Só Bioflocos, vídeo O Novo Simbiótico). Age só no floco, não na nitrificante 1 (Nitrosomonas) nem na nitrificante 2 (Nitrobacter e Nitrospira). Dose do Wagner, sem estudo (regra do app).`; min = 5; logA(st, msg); break; }
      case "bombona_descartar": { st.bombona.fase = "vazia"; msg = "Bombona esvaziada e lavada."; min = 10; break; }
      case "bombona_ph": { const b = st.bombona; const v = +(b.pH + gauss(st) * 0.1).toFixed(1); msg = b.fase === "simbio" ? `pH da bombona: ${String(v).replace(".", ",")}` : "Bombona vazia."; if (b.fase === "simbio") st.leituras.push({ t: st.t, k: "phBomb", v }); min = 3; break; }
      case "probiotico": { if (!precisaAgua()) break; const g = p.g || 30; if (!gasta(st, "bactrat", g)) { ok = false; msg = "Falta Bactrat P."; break; }
        a.Bac += 0.15 * g / 30 / V * 20; msg = `${g} g de Bactrat P direto na água.`; min = TEMPO.aplicar; logA(st, msg); break; }
      case "nutrat": { if (!precisaAgua()) break; const mL = p.mL || 20; if (!gasta(st, "nutrat", mL)) { ok = false; msg = "Falta Nutrat."; break; }
        a.nutrat = Math.min(1.5, a.nutrat + mL / V); msg = `${mL} mL de Nutrat em 2 L de água sobre os difusores.`; min = TEMPO.aplicar; logA(st, msg); break; }
      case "catalisador": { if (!precisaAgua()) break; const mL = p.mL || 50; if (!gasta(st, "catalisador", mL)) { ok = false; msg = "Falta catalisador."; break; }
        a.cat = 1; a.alk = Math.max(2, a.alk - 0.05 * mL / V); msg = `${mL} mL de catalisador direto no tanque (o certo é na bombona com pH corrigido).`; min = TEMPO.aplicar; logA(st, msg); break; }
      case "azomite_agua": { if (!precisaAgua()) break; const g = p.g || 1000; if (!gasta(st, "azomite", g)) { ok = false; msg = "Falta Azomite."; break; }
        a.azoAgua += g * 0.95 / V; a.Ca += g * 0.005 / V; a.Mg += g * 0.003 / V;
        msg = `${g} g de Azomite na água: quase não dissolve, vira sólido no cone.`; min = TEMPO.aplicar; logA(st, msg); break; }
      case "azomite_racao": { st.azoPorKg = clamp(p.gkg != null ? p.gkg : 3, 0, 12); msg = `Azomite na ração: ${st.azoPorKg} g por kg.`; min = 2; logA(st, msg); break; }
      case "oxitrat": { if (!precisaAgua()) break; const g = p.g || 200; if (!gasta(st, "oxitrat", g)) { ok = false; msg = "Falta Oxitrat."; break; }
        a.DO += g * 0.14 / V; a.alk += g * 0.68 / V * 0.47; msg = `${g} g de Oxitrat: efervesce, OD +${Math.round(g * 0.14 / V / 6.9 * 100)}% (${(g * 0.14 / V).toFixed(1)} mg/L) na hora.`; min = 5; logA(st, msg); break; }
      case "kcl": { if (!precisaAgua()) break; const g = p.g || 0; if (!gasta(st, "kcl", g)) { ok = false; msg = "Falta KCl."; break; } a.K += 0.524 * g / V; msg = `${g} g de cloreto de potássio: K +${(0.524 * g / V).toFixed(0)} mg/L.`; min = TEMPO.aplicar; logA(st, msg); break; }
      case "cacl2": { if (!precisaAgua()) break; const g = p.g || 0; if (!gasta(st, "cacl2", g)) { ok = false; msg = "Falta cloreto de cálcio."; break; } a.Ca += 0.27 * g / V; msg = `${g} g de cloreto de cálcio di-hidratado, dissolvido antes: Ca +${(0.27 * g / V).toFixed(0)} mg/L; não mexe no pH (manual 3.3).`; min = TEMPO.aplicar; logA(st, msg); break; }
      case "mgso4": { if (!precisaAgua()) break; const g = p.g || 0; if (!gasta(st, "mgso4", g)) { ok = false; msg = "Falta sulfato de magnésio."; break; } a.Mg += 0.0986 * g / V; msg = `${g} g de sulfato de magnésio: Mg +${(0.0986 * g / V).toFixed(0)} mg/L.`; min = TEMPO.aplicar; logA(st, msg); break; }
      case "agua_doce": { if (!precisaAgua()) break; const L = p.L || 200; adicionaAgua(st, L, 0, { Cl: p.comCloro ? 1.5 : 0 }); cobra(st, L * st.cfg.precos.agua_doce, "Água");
        msg = `${L} L de água doce${p.comCloro ? " da torneira (com cloro!)" : " sem cloro"}.`; min = 20; logA(st, msg); break; }
      case "troca": { if (!precisaAgua()) break; const L = p.L || 2000; const Vt = a.V; a.V -= L; adicionaAgua(st, L, p.sal || a.S, {});
        msg = `Troca de ${L} L com água preparada (${p.sal || a.S.toFixed(0)} ppt). Dilui tudo, inclusive as bactérias boas.`; min = TEMPO.troca; logA(st, msg); cobra(st, L * st.cfg.precos.agua_doce, "Água"); cobra(st, L * (p.sal || a.S) / 1000 * (st.cfg.precos.sal || 1.2), "Sal"); /* 29/11: a troca gasta água e sal (antes R$ 0,002/L sem o sal) */ break; }
      case "inocular_vizinho": { if (!precisaAgua()) break; a.AOB += 0.01; a.NOB += 0.008; a.H += 4; a.zoo += 0.6; a.Bac += 0.05;
        if (rng(st) < 0.2) { const k = ["wssv", "imnv", "nhp", "ehp"][Math.floor(rng(st) * 4)]; a.patog[k] = true; } if (rng(st) < 0.3) a.vib += 0.6;
        msg = "200 L de floco maduro do vizinho no tanque. Rápido, mas pode trazer doença."; min = 60; logA(st, msg); break; }
      case "inocular_nitrificante": { if (!precisaAgua()) break; if (!gasta(st, "nitrificante", 1)) { ok = false; msg = "Compre o nitrificante comercial (entrega em 3 dias)."; break; }
        a.AOB += 0.04; a.NOB += 0.03; msg = "Nitrificante comercial no tanque."; min = TEMPO.aplicar; logA(st, msg); break; }
      case "mantas": { if (!precisaAgua()) break; if (st.estufa.mantas) { ok = false; msg = "As telas já estão no tanque."; break; } if (!gasta(st, "mantas", 1)) { ok = false; msg = "Compre as telas primeiro."; break; }
        st.estufa.mantas = true; msg = "Telas verticais de poliéster instaladas: superfície para a nitrificante 1 (Nitrosomonas) e a nitrificante 2 (Nitrobacter e Nitrospira) grudarem (manual 5.2; Serra 2021) e abrigo para o camarão na muda (Zhang 2010; Schveitzer 2013). Tela mosquiteira não serve (Legarda 2018)."; min = 40; logA(st, msg); break; }
      case "decantador": { if (!st.estufa.temDecantador) { if (!gasta(st, "decantador", 1)) { ok = false; msg = "Compre o decantador primeiro."; break; } st.estufa.temDecantador = true; }
        st.estufa.decantador = !st.estufa.decantador; msg = `Decantador ${st.estufa.decantador ? "ligado" : "desligado"}.`; min = 3; logA(st, msg); break; }
      case "skimmer": { st.estufa.skimmer = !st.estufa.skimmer; msg = `Skimmer ${st.estufa.skimmer ? "ligado" : "desligado"}.`; min = 3; logA(st, msg); break; }
      case "sombrite": { st.estufa.sombrite = p.fechar != null ? !!p.fechar : !st.estufa.sombrite; msg = `Sombrite ${st.estufa.sombrite ? "fechado" : "aberto"}.`; min = 5; logA(st, msg); break; }
      case "aeracao": { st.estufa.aeracao = p.nivel || (st.estufa.aeracao === "max" ? "normal" : "max"); msg = st.estufa.aeracao === "max" ? "Registros de ar no máximo." : "Ar no normal."; min = 2; logA(st, msg); break; }
      case "rodo": { if (!precisaAgua()) break; const solta = a.lodo * 0.4; a.lodo -= solta; a.OMc += solta * 0.5; a.H += solta * 0.3; a.diasSemRodo = 0; a.sulf *= 0.5;
        msg = "Fundo varrido com o rodo e difusores mexidos: sem zona morta."; min = TEMPO.rodo; logA(st, msg); break; }
      case "povoar": {
        if (!precisaAgua()) break; if (cm.n > 0) { ok = false; msg = "O tanque já está povoado."; break; }
        const dens = clamp(p.densidade || st.cfg.densidade, 50, 1500); st.cfg.densidade = dens;
        const n = Math.round(dens * TANK.area); cobra(st, n * st.cfg.precos.pl, "Pós-larvas");
        let perda = 0;
        const dT = Math.abs(a.T - 26), dS = Math.abs(a.S - st.cfg.salLab);
        if (!p.aclimatar) perda = clamp(0.05 /* a mesma perda de chegada */ + 1 / (1 + Math.pow(4 / Math.max(dT, 0.01), 3)) /* [M] temperatura sem estudo */ + 2.5 / (1 + Math.pow(15 / Math.max(dS, 0.01), 3)) /* limiares §15G: F = 1/(1+(15/ΔS)³), PL ×2–3 */, 0, 0.9);
        else perda = 0.05; // perda de chegada com aclimatação certa: ~4% (Jayasankar 2009) a 11% em 24 h (Magalhães 2025)
        const clMort = a.Cl > 0.05 ? clamp(a.Cl * 2, 0, 1) : 0;
        perda = clamp(perda + clMort, 0, 1);
        Object.assign(cm, { n0: n, n: n * (1 - perda), W: 0.02, povoado: st.t, despescado: false, mortes: { aclimatacao: n * perda * (clMort > 0 ? 0.3 : 1), cloro: n * perda * (clMort > 0 ? 0.7 : 0) }, TaclHist: [a.T], aclimatado: !!p.aclimatar,
          demandaHoje: n * 0.02 / 1000 * 1000 * pctTabela(0.02) / 100, fome: 0.2, estresse: 0.15, pm: 0, casca: 0.8, biomIni: n * 0.02 / 1000 });
        msg = `Povoado: ${n.toLocaleString("pt-BR")} PL (${dens}/m²)${p.aclimatar ? ", aclimatadas" : ", sem aclimatar"}. Perda na soltura: ${(perda * 100).toFixed(0)}%.`;
        min = p.aclimatar ? Math.max(TEMPO.aclimatar, Math.round(dS / 2 * 60)) : 15; // manual cap. 7: até 2 ppt por hora
        logA(st, msg); primeira(st, "povoou", "quiz", "Você povoou o tanque.");
        if (a.Cl > 0.05) ev(st, "alarme", "Ainda tinha cloro na água: parte das PL morreu na hora.", null);
        break;
      }
      case "trato": { // g de ração
        if (!precisaAgua()) break;
        if (!(cm.n > 0) && !cm.despescado && cm.povoado == null) { /* maturação sem camarão: a ração vira amônia para as nitrificantes (manual 5.2: 50 a 100 g por dia, estimativa) */ const g = Math.round(p.g || 0); if (!gasta(st, "racao", g)) { ok = false; msg = "Falta ração."; break; }
          a.OMc += g * 0.45 * 0.8 / V; a.C += g * 0.45 * 0.2 / V; a.H += g * 0.4 / V; a.lodo += g * 0.3 / V; a.TAN += g * 0.064 * 0.15 / V;
          msg = `${g} g de ração na água sem camarão: vira amônia aos poucos, comida da nitrificante 1 (Nitrosomonas) e, pelo nitrito, da nitrificante 2 (Nitrobacter e Nitrospira) (manual 5.2).`; min = TEMPO.trato; logA(st, msg); break; }
        if (!(cm.n > 0)) { ok = false; msg = "Não há camarão no tanque."; break; }
        const g = Math.round(p.g || 0); if (!gasta(st, "racao", g)) { ok = false; msg = "Falta ração."; break; }
        const pH = pHcalc(a.alk, a.CO2), nh3 = a.TAN * nh3Frac(a.T, a.S, pH);
        const apT = interp(APT, a.T); // Zhang 2025 [E]
        const apOD = a.DO < 3 ? 0.2 : a.DO < 4 ? 0.6 : 1;
        const ap = apT * apOD * (janelaMuda(agoraMs(st)) && !(st.cfg.xu) ? 0.6 : 1) /* Molina 2000: consumo cai 35–50% na muda */ * (nh3 > 0.3 ? 0.7 : 1) * (1 - 0.4 * cm.estresse) * (cm.doencas.wssv > 0.3 ? 0.3 : 1) * (cm.doencas.fezes ? 0.8 : 1);
        const porTrato = cm.demandaHoje / horasTrato(cm.W).length * 1.25; // tratos da tabela do app
        const capac = porTrato * ap * (0.95 + cm.fome); // [M] apetite calibrado para a conversão cair em 1,25–2 (limiares-e-fontes.md §15: FAO 583, Fóes)
        const comido = Math.min(g, capac); const sobra = g - comido;
        cm.comidoHoje += comido; cm.dadoHoje += g; cm.sobraHoje += sobra; cm.racaoTotal += g;
        cm.fome = clamp(cm.fome - comido / Math.max(porTrato, 1) * 0.6, 0, 1);
        const N = g * 0.064; // 40% PB
        cm._excrBuf = (cm._excrBuf || 0) + comido * 0.064 * 0.5 / V; // TAN
        a.OMc += (comido * 0.45 * 0.10 + sobra * 0.45 * 0.8) / V; a.C += (comido * 0.45 * 0.08 + sobra * 0.45 * 0.2) / V; a.H += (comido * 0.18 + sobra * 0.4) / V; a.lodo += sobra * 0.3 / V;
        a.TAN += sobra * 0.064 * 0.15 / V;
        // minerais da ração com Azomite
        const kg = g / 1000; if (st.azoPorKg) gasta(st, "azomite", kg * st.azoPorKg); a.Ca += kg * st.azoPorKg * 0.03 / V;
        msg = `Trato de ${g} g.`; min = TEMPO.trato; logA(st, msg); break;
      }
      case "bandeja": { if (!(cm.n > 0)) { ok = false; msg = "Sem camarão."; break; }
        const s = cm.dadoHoje > 0 ? cm.sobraHoje / cm.dadoHoje : 0;
        msg = cm.dadoHoje === 0 ? "Bandeja vazia: ainda não houve trato hoje." : s < 0.05 ? "Bandeja limpa: comeram tudo (pode subir um pouco)." : s < 0.2 ? "Sobrou um pouco na bandeja." : "Sobrou muita ração na bandeja: baixe o próximo trato.";
        cm.bandejaCod = cm.dadoHoje === 0 ? null : s < 0.05 ? 0 : s < 0.2 ? 1 : 2; st.leituras.push({ t: st.t, k: "bandeja", v: cm.bandejaCod }); min = 5; break; }
      case "biometria": {
        if (!(cm.n > 0)) { ok = false; msg = "Sem camarão."; break; }
        const W = cm.W * (1 + gauss(st) * 0.06); cm.estresse = clamp(cm.estresse + 0.04, 0, 1);
        const casca = cm.pm > 0.3 && rng(st) < 0.6 ? "mole" : cm.casca < 0.55 ? "papel" : "dura";
        const sinais = [];
        if (cm.branquia > 0.35) sinais.push("brânquias escuras"); if (cm.doencas.wssv > 0) sinais.push("manchas brancas na casca");
        if (cm.doencas.imnv > 0) sinais.push("cauda branca e opaca em alguns"); if (cm.doencas.ahpnd > 0) sinais.push("hepatopâncreas pálido");
        if (cm.doencas.nhp > 0) sinais.push("casca mole e crescimento desigual"); if (a.K < 0.2 * 399 * a.S / 35 || a.Mg < 0.12 * 1290 * a.S / 35) sinais.push("alguns com o corpo dobrado (câimbra)");
        if (cm.doencas.fezes) sinais.push("intestino esbranquiçado");
        msg = `Biometria (30 camarões): peso médio ${W.toFixed(W < 1 ? 3 : 2)} g. Casca ${casca}.${sinais.length ? " Sinais: " + sinais.join(", ") + "." : ""}`; msg += manejoNaMuda(st, "biometria");
        st.leituras.push({ t: st.t, k: "peso", v: +W.toFixed(3) }); min = TEMPO.biometria; logA(st, msg); break;
      }
      case "medir": { const r = medir(st, p.k); msg = r.msg; min = TEMPO[p.k] || 10; ok = r.ok; break; }
      case "olhar": { msg = olhar(st); min = TEMPO.olhar; break; }
      case "tcbs": { if (!precisaAgua()) break; cobra(st, st.cfg.precos.tcbs, "Exames (TCBS e PCR)"); st.pendentes = st.pendentes || []; st.pendentes.push({ t: st.t + 24 * 60, k: "tcbs", v: a.vib + gauss(st) * 0.25 });
        msg = "Placa de TCBS semeada. Resultado amanhã."; min = TEMPO.tcbs; logA(st, msg); break; }
      case "pcr": { if (!(cm.n > 0)) { ok = false; msg = "Sem camarão para a amostra."; break; } cobra(st, st.cfg.precos.pcr, "Exames (TCBS e PCR)"); st.pendentes = st.pendentes || [];
        st.pendentes.push({ t: st.t + 4 * 1440, k: "pcr", v: Object.assign({}, a.patog, { ahpnd: cm.doencas.ahpnd > 0 }) }); msg = "Amostra enviada para PCR. Resultado em 4 dias."; min = TEMPO.pcr; logA(st, msg); break; }
      case "microscopio": { if (!(cm.n > 0)) { ok = false; msg = "Sem camarão."; break; } const d = cm.doencas, s = [];
        if (d.ahpnd > 0) s.push("hepatopâncreas atrofiado, túbulos descamando (sugere AHPND)"); if (d.nhp > 0) s.push("túbulos do hepatopâncreas deformados (sugere NHP)");
        if (d.fezes || a.vib > 5) s.push("muitas bactérias no intestino"); if (cm.branquia > 0.35) s.push("brânquias com sujeira e manchas escuras");
        msg = "Microscópio: " + (s.length ? s.join("; ") + "." : "hepatopâncreas e intestino com aspecto normal."); min = TEMPO.micro; logA(st, msg); break; }
      case "comprar": { const it = p.item, q = p.qtd || 1; if (!ITENS[it]) { ok = false; msg = "Item desconhecido."; break; }
        const pack = ITENS[it].pack, preco = st.cfg.precos[it] * (ITENS[it].u === "un" ? 1 : pack); cobra(st, preco * q, "Compras para o estoque");
        const prazo = it === "nitrificante" ? 3 : it === "sonda_od" ? 2 : 1;
        if (it === "sonda_od") { st.entregas.push({ t: st.t + prazo * 1440, item: it, qtd: q }); st.estufa._sondaChegando = true; }
        else st.entregas.push({ t: st.t + prazo * 1440, item: it, qtd: pack * q });
        if (st.cfg.fartura) { st.comprado = st.comprado || {}; st.comprado[it] = (st.comprado[it] || 0) + (it === "sonda_od" ? q : pack * q); }
        msg = `Pedido: ${q}× ${ITENS[it].n} (R$ ${(preco * q).toFixed(0)}). Chega em ${prazo} dia(s).`; min = 5; logA(st, msg); break; }
      case "instalar_sonda": { if (!gasta(st, "sonda_od", 1)) { ok = false; msg = "A sonda ainda não chegou."; break; } st.estufa.sondaOD = true; msg = "Sonda de OD instalada com alarme em 65% (4,5 mg/L)."; min = 20; break; }
      case "despesca": {
        if (!(cm.n > 0)) { ok = false; msg = "Sem camarão."; break; }
        const frac = clamp(p.fracao || 1, 0.05, 1), n = cm.n * frac, kg = n * cm.W / 1000, preco = precoKg(cm.W), rec = kg * preco;
        cm.n -= n; cm.colhidoKg += kg; cm.receita += rec; st.dinheiro += rec; cm.despescas.push({ t: st.t, n, kg, W: cm.W, preco });
        msg = `Despesca ${frac >= 1 ? "total" : "parcial"}: ${kg.toFixed(1)} kg de camarão de ${cm.W.toFixed(1)} g a R$ ${preco}/kg = R$ ${rec.toFixed(0)}.`;
        min = frac >= 1 ? TEMPO.despesca : 90; logA(st, msg);
        if (frac >= 1 || cm.n < 1) { cm.n = 0; cm.despescado = true; st.fim = relatorio(st); }
        break;
      }
      default: ok = false; msg = "Ação desconhecida: " + tipo;
    }
    if (ok && min > 0) avancar(st, min);
    if (GANCHO) GANCHO(st, tipo, p, { ok, msg, min });
    return { ok, msg, min };
  }
  // Preço de venda ao produtor (conferido 26/11/2026): R$ 21/kg o camarão de 10 g em abril de 2026 (Feed&Food, Marcelo Borba;
  // bate com o valor médio da PPM 2025 do IBGE no Ceará, R$ 1,93 bi ÷ 91.870 t ≈ R$ 21/kg, O Povo 30/09/2026) e "+R$ 1 por grama" (ABCC, Itamar Rocha, 2021).
  function precoKg(W) { return Math.max(15, Math.round(21 + (W - 10))); }

  /* ---------- medição com erro do instrumento ---------- */
  function cartela(v, passos) { let best = passos[0]; for (const p of passos) if (Math.abs(p - v) < Math.abs(best - v)) best = p; return best; }
  function medir(st, k) {
    const a = st.agua; if (!a.cheio && k !== "temp") return { ok: false, msg: "O tanque está vazio." };
    if (st.cfg.fartura && KIT[k]) cobra(st, KIT[k], "Kits de teste"); /* custo por teste dos kits Labcon (Petz e Cobasi, 26/11/2026) */
    let v, txt, u = "";
    const pH = pHcalc(a.alk, a.CO2);
    const g = () => gauss(st);
    switch (k) {
      case "od": v = +(a.DO + g() * 0.15).toFixed(1); txt = "Oxigênio (sonda)"; u = "mg/L"; break;
      case "temp": v = +((a.cheio ? a.T : st.clima.tAr) + g() * 0.15).toFixed(1); txt = "Temperatura"; u = "°C"; break;
      case "ph": v = +(pH + g() * 0.07).toFixed(1); txt = "pH"; break;
      case "sal": v = Math.round(a.S + g() * 0.7); txt = "Salinidade (refratômetro)"; u = "ppt"; break;
      case "alk": v = Math.round((a.alk + g() * 8) / 10) * 10; txt = "Alcalinidade (kit)"; u = "mg/L CaCO₃"; break;
      case "tan": v = cartela(a.TAN * (1 + g() * 0.15), [0, 0.25, 0.5, 1, 2, 4, 8]); txt = "Amônia total (kit)"; u = "mg/L"; break;
      case "no2": v = cartela(a.NO2 * (1 + g() * 0.15), [0, 0.25, 0.5, 1, 2, 5, 10, 20]); txt = "Nitrito (kit)"; u = "mg/L"; break;
      case "no3": v = cartela(a.NO3 * (1 + g() * 0.15), [0, 10, 25, 50, 100, 250, 500]); txt = "Nitrato (kit)"; u = "mg/L"; break;
      case "cl": v = cartela(a.Cl * (1 + g() * 0.1), [0, 0.1, 0.3, 0.5, 1, 3, 5, 10, 20]); txt = "Cloro (teste)"; u = "mg/L"; break;
      case "cone": v = Math.max(0, Math.round((tss(a) / 25 * (a.cat > 0.2 ? 0.78 : 1) + g() * 0.8) * 2) / 2); /* com catalisador o floco não assenta todo: o cone marca uns 10 de 45 a menos (canal Só Bioflocos, vídeo do catalisador, 44:09; regra do app) */ txt = "Cone Imhoff"; u = "mL/L"; break;
      case "ca": v = Math.round(a.Ca * (1 + g() * 0.08) / 5) * 5; txt = "Cálcio (kit)"; u = "mg/L"; break;
      case "mg": v = Math.round(a.Mg * (1 + g() * 0.08) / 10) * 10; txt = "Magnésio (kit)"; u = "mg/L"; break;
      case "k": v = Math.round(a.K * (1 + g() * 0.1) / 5) * 5; txt = "Potássio (kit)"; u = "mg/L"; break;
      default: return { ok: false, msg: "Medida desconhecida." };
    }
    st.leituras.push({ t: st.t, k, v }); if (st.leituras.length > 5000) st.leituras.shift();
    if (GANCHO) GANCHO(st, "medir", { k }, { ok: true, v });
    return { ok: true, v, msg: `${txt}: ${String(v).replace(".", ",")} ${u}`.trim() };
  }

  /* ---------- o que se vê ---------- */
  function corAgua(st) {
    const a = st.agua; if (!a.cheio) return "vazio";
    const T = tss(a);
    if (a.colapso > 0.3) return "acinzentada";
    if (a.ciano > 8 && a.ciano > a.alg * 0.6) return "verde-azulada";
    if (T < 25 && a.alg < 3) return "transparente";
    if (a.alg * 1.3 > (a.H + a.zoo)) return "verde";
    return a.H + a.zoo > 120 ? "marrom escura" : "marrom";
  }
  function espuma(st) {
    const a = st.agua, cm = st.camarao; if (!a.cheio) return "nenhuma";
    const carga = (a.OMc + (cm.sobraHoje || 0) / Math.max(Vm3(st), 1) * 0.3) / 25;
    if (a.H < 8 && a.OMc < 5) return a.colapso > 0.3 ? "sumiu" : "pouca";
    if (carga > 1.4 - 0.4 * clamp(a.nutrat, 0, 1)) return "crespa";
    return a.nutrat > 0.2 ? "Sprite" : "fina";
  }
  function olhar(st) {
    const a = st.agua, cm = st.camarao; if (!a.cheio) return "Tanque vazio, liner limpo.";
    const s = [`Água ${corAgua(st)}.`, `Espuma ${espuma(st)}.`];
    const h = horaLocal(st);
    if (cm.n > 0) {
      if (a.DO < 3) s.push("Camarões na borda e na superfície, boquejando!");
      if (st.obs.mortosVistos > 0 && h < 10) s.push(`Uns ${st.obs.mortosVistos} camarões mortos na borda e no fundo.`);
      if (cm.pm > 0.15 && h < 11) s.push("Cascas de muda boiando.");
      if (cm.doencas.fezes) s.push("Fios brancos (fezes) boiando.");
      if (cm.doencas.wssv > 0.2) s.push("Camarões avermelhados nadando devagar na borda.");
    }
    if (a.sulf > 0.05) s.push("Cheiro de ovo podre perto do fundo.");
    if (a.ciano > 8) s.push("Nata verde-azulada na superfície.");
    if (a.lodo > 30 && a.diasSemRodo > 7) s.push("Lodo escuro parado num canto.");
    if (a.Cl > 0.5) s.push("Cheiro de cloro.");
    return s.join(" ");
  }

  /* ---------- avançar o relógio ---------- */
  function avancar(st, minutos, parar) {
    const fim = st.t + minutos; let parou = null;
    while (st.t < fim) {
      const ne = st.eventos.length;
      passo(st);
      // resultados pendentes
      if (st.pendentes && st.pendentes.length) {
        const ok = st.pendentes.filter(x => x.t <= st.t); st.pendentes = st.pendentes.filter(x => x.t > st.t);
        ok.forEach(x => { if (x.k === "tcbs") { const ufc = Math.pow(10, x.v); ev(st, "info", `Placa TCBS: ${Math.round(ufc).toLocaleString("pt-BR")} UFC/mL${x.v > 4.443 ? " (alto: acima do teto normal do Samocha, 27.750)" : ""}.`, "tcbs"); st.leituras.push({ t: st.t, k: "vib", v: +x.v.toFixed(2) }); }
          if (x.k === "pcr") { const pos = Object.keys(x.v).filter(k => x.v[k]); ev(st, "info", "Resultado do PCR: " + (pos.length ? "positivo para " + pos.map(k => ({ wssv: "mancha branca", imnv: "mionecrose", nhp: "NHP", ehp: "EHP", ahpnd: "AHPND" }[k])).join(", ") : "negativo para tudo") + ".", "pcr"); } });
      }
      // alarme da sonda
      if (st.estufa.sondaOD && st.agua.cheio && st.agua.DO < 4.5 && (!st._alOD || st.t - st._alOD > 120)) { st._alOD = st.t; ev(st, "alarme", `Alarme da sonda: OD ${((st.agua.DO / (doSat(st.agua.T, st.agua.S) || 6.9)) * 100).toFixed(0)}% (${st.agua.DO.toFixed(1)} mg/L).`, "alarme_od"); }
      if (parar && st.eventos.length > ne) { const e = st.eventos.slice(ne).find(e => e.tipo === "alarme" || e.tipo === "quiz" || (parar === "tudo" && e.tipo !== "info")); if (e) { parou = e; break; } }
      if (st.fim) break;
    }
    return parou;
  }

  /* ---------- relatório ---------- */
  function relatorio(st) {
    const cm = st.camarao, n0 = cm.n0 || 1;
    const vivosColhidos = cm.despescas.reduce((s, d) => s + d.n, 0);
    const sob = vivosColhidos / n0 * 100;
    const fcr = cm.colhidoKg - cm.biomIni >= 1 ? (cm.racaoTotal / 1000) / Math.max(cm.colhidoKg - cm.biomIni, 0.01) : null;
    const dias = (st.t - cm.povoado) / 1440;
    const causas = Object.entries(cm.mortes).filter(x => x[1] >= 1).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ k, n: Math.round(v), pct: v / n0 * 100 }));
    return { sobrevivencia: sob, venceu: sob >= 90, kg: cm.colhidoKg, pesoFinal: cm.despescas.length ? cm.despescas[cm.despescas.length - 1].W : 0, fcr, dias,
      produtividade: cm.colhidoKg / Vm3(st), receita: cm.receita, gasto: st.gasto, lucro: cm.receita - st.gasto, causas,
      diasTotal: st.t / 1440, energia: ENERGIA.kw * 24 * ENERGIA.tarifa * st.t / 1440, lucroComEnergia: cm.receita - st.gasto - ENERGIA.kw * 24 * ENERGIA.tarifa * st.t / 1440 }; /* energia do preparo à despesca, como no app (hospital 26/11) */
  }

  /* ---------- leitura da verdade (para o relatório e testes) ---------- */
  function verdade(st) {
    const a = st.agua, cm = st.camarao, pH = a.cheio ? pHcalc(a.alk, a.CO2) : null;
    return { hora: horaLocal(st), dia: diaIdx(st), T: a.T, S: a.S, DO: a.DO, sat: a.cheio ? doSat(a.T, a.S) : 0, pH, alk: a.alk, CO2: a.CO2, TAN: a.TAN, NH3: a.cheio ? a.TAN * nh3Frac(a.T, a.S, pH) : 0,
      NO2: a.NO2, NO3: a.NO3, Cl: a.Cl, cone: tss(a) / 25, TSS: tss(a), H: a.H, AOB: a.AOB, NOB: a.NOB, alg: a.alg, zoo: a.zoo, ciano: a.ciano, OMc: a.OMc, C: a.C, Bac: a.Bac, lodo: a.lodo, vib: a.vib, sulf: a.sulf, Ca: a.Ca, Mg: a.Mg, K: a.K, P: a.P,
      n: cm.n, W: cm.W, biomKg: cm.n * cm.W / 1000, sobrev: cm.n0 ? cm.n / cm.n0 * 100 : null, casca: cm.casca, pm: cm.pm, estresse: cm.estresse, cor: corAgua(st), espuma: espuma(st), lua: janelaMuda(agoraMs(st)) };
  }


  /* ---------- o app do celular: só usa o que foi medido ---------- */
  function leit(st, k, maxH) { for (let i = st.leituras.length - 1; i >= 0; i--) { const r = st.leituras[i]; if (r.k === k) return (maxH && st.t - r.t > maxH * 60) ? null : r; } return null; }
  function appLote(st) {
    const cm = st.camarao; if (!(cm.n0 > 0) || cm.despescado || cm.povoado == null) return null;
    const dias = (st.t - cm.povoado) / 1440, b = leit(st, "peso");
    let W, origem;
    if (b && b.t >= cm.povoado) { W = curvaPeso(idadePorPeso(b.v) + (st.t - b.t) / 10080); origem = "última biometria + curva"; } else { W = curvaPeso(dias / 7); origem = "curva do manual (faça biometria)"; }
    const colhidos = cm.despescas.reduce((s, d) => s + d.n, 0);
    const vivos = Math.max(0, cm.n0 * (1 - 0.15 * Math.min(1, dias / 98)) - colhidos);
    return { dias, W, vivos, biomKg: vivos * W / 1000, origem };
  }
  function appRacao(st) {
    const L = appLote(st); if (!L) return null; const cm = st.camarao, m = [];
    const pct = pctTabela(L.W), tabela = L.biomKg * 1000 * pct / 100;
    m.push(`Tabela: ${L.biomKg.toFixed(2)} kg de biomassa × ${pct}% = ${Math.round(tabela)} g por dia, em ${horasTrato(L.W).length} tratos.`);
    let base = tabela; const u = cm.ultimoDia, bj = cm.bandejaOntem;
    if (u && u.dado > 0) {
      let f = 1;
      if (bj == null) m.push("Bandeja de ontem não conferida: repeti o total de ontem.");
      else if (bj === 2) { f = 0.85; m.push("Sobrou muita ração ontem: baixar 15%."); }
      else if (bj === 1) m.push("Sobrou pouco ontem: manter.");
      else { f = 1.07; m.push("Bandeja limpa ontem: subir 7% se a água estiver boa, até 90% da tabela."); }
      base = clamp(u.dado / (cm.travaOntem || 1) * f, tabela * 0.7, tabela * 1.3);
      if (bj === 0) { const lim = Math.max(tabela * 0.9, Math.min(u.dado, tabela * 1.3)); if (base > lim) base = lim; const _od = leit(st, "od", 30), _tn = leit(st, "tan", 50), _n2 = leit(st, "no2", 50), _boa = (!_od || _od.v >= 5) && (!_tn || _tn.v < 1) && (!_n2 || _n2.v < 1) && !janelaMuda(agoraMs(st)); /* piso só com a água boa, como o bloqueio do app */ if (base < tabela * 0.85 && _boa) { base = tabela * 0.85; m.push("Bandeja limpa e ração abaixo de 85% da tabela: subi para 85%."); } } /* revisão científica 29/11 (sim do Wagner): 70, 85 e 100% da tabela deram a mesma sobrevivência (Ferrando-Juan 2026, tanques de 90 L); 10% abaixo da tabela mínima também (Padilla 2024, berçário); com bandeja limpa sobe 7% ao dia até 90% da tabela, sem forçar a volta a 100%; regra do app nos números 85 e 90 */ // camarão pequeno cresce mais de 7% ao dia: sem isso a ração fica presa em 70% da tabela
    } else m.push("Sem trato ontem: usei a tabela.");
    let trava = 1; const add = (f, t) => { trava = Math.min(trava, f); m.push(t); };
    const od = leit(st, "od", 26), tan = leit(st, "tan", 74), no2 = leit(st, "no2", 74), cone = leit(st, "cone", 50), tp = leit(st, "temp", 26);
    if (od) { if (od.v < 3) add(0, `OD ${odPct(od.v)}: SUSPENDER o trato.`); else if (od.v < 4) add(0.8, `OD ${odPct(od.v)}: baixar 20% e Nutrat em dobro.`); }
    if (tan && (tan.v > 1 || (() => { const p = leit(st, "ph", 74), sl = leit(st, "sal", 240); return p && tan.v * nh3Frac(tp ? tp.v : 28, sl ? sl.v : 25, p.v) > 0.1; })())) { const ph = leit(st, "ph", 74), sl = leit(st, "sal", 240), x = ph ? tan.v * nh3Frac(tp ? tp.v : 28, sl ? sl.v : 25, ph.v) : null, cr = tan.v > 3 || (x != null && x > 0.1); add(cr ? 0.7 : 1, cr ? `Amônia ${tan.v} mg/L: nível crítico, baixar 30% e dar açúcar.` : `Amônia ${tan.v} mg/L: alerta, dar açúcar e manter a ração.`); } /* igual ao app: corte só acima de 3 ou NH3 > 0,1 (Lin e Chen 2001; Alune 2020) */
    if (no2 && no2.v > 1) add(no2.v > 5 ? 0.85 : 1, no2.v > 5 ? `Nitrito ${no2.v} mg/L: nível crítico, baixar 15%.` : `Nitrito ${no2.v} mg/L: alerta, alcalinidade no alto, ração mantida.`); /* igual ao app (Lin e Chen 2003) */
    if (cone && cone.v > 20) add(0.85, `Cone ${cone.v} mL/L: baixar 15% e Nutrat em dobro.`);
    if (tp && (tp.v < 22 || tp.v > 33)) add(0.75, `Temperatura ${tp.v} °C: baixar 25%.`); else if (tp && tp.v < 26) add(0.9, `Temperatura ${tp.v} °C: baixar 10%.`); else if (tp && tp.v >= 32) add(0.9, `Temperatura ${tp.v} °C: baixar 10% e não subir (Fóes/FURG; Limsuwan e Ching 2012).`);
    const jm = st.cfg.xu ? null : janelaMuda(agoraMs(st)); if (jm) add(0.6, `Janela de muda (${jm}): baixar 40% (Molina 2000).`); else if (cm.pm > 0.15 && !st.cfg.xu) add(0.6, "Muda vista (cascas boiando): baixar 40%. O camarão come menos logo antes e logo depois da muda (Bardera 2019).");
    cm.travaHoje = trava > 0 ? trava : 1;
    const final = Math.round(base * trava);
    return { L, pct, tabela, final, porTrato: Math.round(final / horasTrato(L.W).length), nt: horasTrato(L.W).length, horas: horasTrato(L.W), motivos: m, janela: jm };
  }
  function appDoses(st) { // "Quanto aplicar hoje"
    const a = st.agua, V = Vm3(st), out = []; if (!a.cheio) return out;
    const r = appRacao(st), kg = r ? r.final / 1000 : 0, cm = st.camarao;
    const tan = leit(st, "tan", 74), no2 = leit(st, "no2", 74), cone = leit(st, "cone", 50), od = leit(st, "od", 26), alk = leit(st, "alk", 100), sal = leit(st, "sal", 200), ph = leit(st, "ph", 26);
    const jm = janelaMuda(agoraMs(st)); const dias = cm.povoado != null ? (st.t - cm.povoado) / 1440 : null;
    const mot = [];
    if (cone && cone.v > 20) mot.push("cone acima de 20"); if (tan && tan.v > 1) mot.push("amônia acima de 1"); if (no2 && no2.v > 1) mot.push("nitrito acima de 1");
    if (od && od.v < 4) mot.push("OD abaixo de 58% (4 mg/L)"); if (jm && cm.n > 0) mot.push("janela da " + jm); if (st.obsEspuma === "crespa") mot.push("espuma crespa");
    const nb = Math.round(V);
    out.push({ k: "nutrat", nome: "Nutrat", qtd: mot.length ? nb * 2 : nb, un: "mL", dobra: mot.length > 0, txt: mot.length ? `Em dobro (${nb} mL de manhã + ${nb} mL à tarde) porque: ${mot.join(", ")}.` : "1 mL por m³, diluído em 2 L, sobre os difusores.", base: "campo" });
    const form = dias == null || dias < 30;
    out.push({ k: "simbiotico", nome: "Simbiótico da bombona", qtd: 20, un: "L", txt: "Rotina do Wagner: 20 L por dia (1 L por m³), tirados da bombona de 80 L. Depois entra 1 balde de prebiótico de 20 L (600 g de puim + 250 g de açúcar + 100 g de bicarbonato, 24 h vedado; na maturação, antes de povoar, só 60 g de açúcar, a proporção da tese do Pimentel) com 30 g de Bactrat P. 40 L só na emergência do Vibrio.", base: "campo" });
    if (kg > 0) {
      out.push({ k: "bicarbonato", nome: "Bicarbonato de rotina", qtd: Math.round(250 * kg), un: "g", txt: `0,25 kg por kg de ração × ${kg.toFixed(2)} kg.`, base: "estudo" });
      out.push({ k: "farelo", nome: "Farelo de arroz fermentado (carbono)", qtd: Math.round(500 * kg), un: "g", txt: `0,5 kg por kg de ração × ${kg.toFixed(2)} kg, Carbono principal, como no app. Leva a relação C:N para perto de 10.`, base: "campo" });
      { const cn = cnDoDia(kg, 20); out.push({ k: "cn", nome: "Relação C:N do dia (ração + puim + 20 L de simbiótico)", qtd: "≈ " + cn.cn.toFixed(1).replace(".", ",") + " : 1", un: "", txt: `Carbono: ração ${cn.cR.toFixed(2)} kg + puim ${cn.cF.toFixed(2)} kg + simbiótico ${cn.cS.toFixed(3)} kg = ${cn.C.toFixed(2)} kg. Nitrogênio: ração ${cn.nR.toFixed(3)} kg + puim ${cn.nF.toFixed(3)} kg + simbiótico ${cn.nS.toFixed(4)} kg = ${cn.N.toFixed(3)} kg. ` + (cn.faltaC > 0.001 ? `Para chegar a 10 : 1 faltam ${cn.faltaC.toFixed(2)} kg de carbono = ${cn.fareloKg.toFixed(2)} kg a mais de puim.` : "Já passa de 10 : 1, não precisa de puim extra.") + " Referência 10 : 1 (Xu et al. 2022). Ração 45% de C e 40% de proteína; puim 37,67% C e 2,17% N (Leite 2020); açúcar 42,11% C; simbiótico conta o balde inteiro, sem descontar o que a fermentação gasta (regra do app).", base: "estudo" }); }
      out.push({ k: "azomite_racao", nome: "Azomite na ração", qtd: +(AZO_GKG * kg).toFixed(1), un: "g", txt: `${AZO_GKG} g por kg de ração, misturado seco (manual: 2 a 4 g/kg, Tan 2014; o canal Só Bioflocos usa 5 a 6 g/kg em tilápia).`, base: "estudo" });
    }
    if (cm.povoado == null) { const pt = st.cfg.partida || { nh4cl: true, nitrif: true }; out.push({ k: "cn_mat", nome: "Relação C:N na maturação", qtd: pt.nh4cl ? "≈ 14 : 1" : "≈ 15 : 1", un: "", txt: (pt.nh4cl ? "Com 20 L de simbiótico + 20 g de cloreto de amônio por dia" : "Com 20 L de simbiótico + 100 g de ração por dia (manual 5.2) no lugar do cloreto de amônio") + " e o balde da maturação com 60 g de açúcar (antes 250), a C:N da maturação fica perto de " + (pt.nh4cl ? "14" : "15") + " : 1 (antes 18 a 19). Carbono alto na partida deu nitrito mais tardio em estudos (Pimentel 2024: nitrito só a partir do dia 40; Ferreira 2020/2021). " + (pt.nitrif ? "Com o nitrificante comercial a nitrificação arranca antes (no jogo; o produto não tem estudo isolado no nosso caso)." : "Sem nitrificante o nitrito sobe mais e por mais tempo (tese do Pimentel, Cap. III–IV, sem maturação, sem cloreto de amônio e sem inóculo: nitrito máximo de 37 a 52 mg/L e 67 a 89% de sobrevivência, com trocas de 30% da água).") + " Só povoe com amônia e nitrito estáveis. A C:N é conta do app; o atraso do nitrito é dos estudos.", base: "campo" }); }
    if (alk && alk.v < 150) { const g = Math.min(1000, Math.round((160 - alk.v) * V / 0.595)); out.push({ k: "alc", nome: "Corrigir alcalinidade", qtd: g, un: "g", txt: `Alcalinidade ${alk.v}: (160 − ${alk.v}) × ${V.toFixed(1)} m³ ÷ 0,6. No máximo 1 kg de bicarbonato por dia${jm ? "" : "; ou cal hidratada em doses de até 200 g"}.`, base: "estudo" }); }
    if (tan && tan.v > 1) out.push({ k: "acucar", nome: "Açúcar contra amônia", qtd: Math.round(tan.v * V * 20), un: "g", txt: `${tan.v} mg/L × ${V.toFixed(1)} m³ × 20 g. Dissolvido, ao longo do dia.`, base: "estudo" });
    const tp = leit(st, "temp", 26), sl = sal ? sal.v : a.S, nh3 = (tan && ph) ? tan.v * nh3Frac(tp ? tp.v : a.T, sl, ph.v) : null; /* Wagner 28/11 escolheu a recomendada: ácido só acima de 8,5 com amônia tóxica acima de 0,1 (limiares §16, último recurso; no jogo, 8,0 deu 75 doses por ciclo, OD mínimo menor e 1 ponto a menos de sobrevivência) */
    if (ph && ph.v > PH_MAX && nh3 != null && nh3 > NH3_ACID && !jm && !(alk && alk.v < 140)) { /* limiares §16: só com pH acima de 8,5 e amônia tóxica acima de 0,1, fora da janela de muda (Wagner 28/11: a recomendada) */
      out.push({ k: "acido_fosforico", nome: "Ácido fosfórico", qtd: Math.round(0.5 * V), un: "mL", txt: `pH ${ph.v} acima de ${String(PH_MAX).replace(".", ",")}` + (nh3 != null ? ` (amônia tóxica ${nh3.toFixed(2).replace(".", ",")} mg/L)` : "") + `: 0,5 mL por m³, diluído em 10 L, longe dos camarões. Meça o pH 1 h depois; alvo 7,5–8,0. Repita em doses pequenas, no máximo 3 por dia. Sombrite fechado antes do ácido.`, base: "campo" }); }
    if (semDec(st) && st.estufa.decantador) out.push({ k: "decantador", nome: "Decantador", qtd: "DESLIGAR", un: "", txt: "Criação sem decantador: desligue o decantador; o floco agora é controlado com troca pequena de água.", base: "campo" });
    if (cone && semDec(st)) { if (cm.povoado != null && cm.n > 0) { const al = alvoSolidos(st); if (cone.v > al.cone) { const fr = Math.min(0.079, 1 - al.cone / cone.v), L = Math.max(100, Math.round(a.V * fr / 100) * 100); out.push({ k: "troca_sol", nome: "Troca de água (sem decantador)", qtd: L, un: "L", txt: `Cone ${cone.v} mL/L acima do alvo de ${al.cone.toFixed(0)} (sólidos ~${al.sst.toFixed(0)} mg/L para ${al.d3.toFixed(0)} camarões/m³). Troque ${L} L (${(L / a.V * 100).toFixed(1)}% do tanque; teto de 7,9% num dia, regra do app) com água sem cloro na mesma salinidade: cerca de ${(L * a.S / 1000).toFixed(0)} kg de sal. Tire do fundo. Xu et al. 2025: sem decantador, troca média de 0,6, 2,7, 4,8 e 7,9% ao dia a 200, 400, 600 e 800/m³ para segurar os sólidos em 200 a 500 mg/L; o alvo entre os pontos do estudo é regra do app.`, base: "estudo" }); } } }
    else if (cone) { if (cone.v > 20 && !st.estufa.decantador) out.push({ k: "decantador", nome: "Decantador", qtd: "LIGAR", un: "", txt: `Cone ${cone.v} mL/L acima de 20. Desligue quando voltar a 15. Sólidos de 400 a 600 mg/L deram a maior sobrevivência e tirar demais levou o nitrificante junto (Schveitzer 2013); decantar sem parar subiu amônia e nitrito (Pinheiro 2025). Os números 20 e 15 são regra do app.`, base: "estudo" });
      else if (cone.v <= 15 && st.estufa.decantador) out.push({ k: "decantador", nome: "Decantador", qtd: "DESLIGAR", un: "", txt: `Cone ${cone.v} mL/L: já voltou a 15 ou menos.`, base: "estudo" }); }
    { const faltaT = Math.round((TANK.vol - a.V) / 50) * 50, max2 = Math.floor(a.V * 2 / Math.max(a.S - 2, 1) / 50) * 50, falta = Math.min(faltaT, max2); // no máximo 2 ppt por vez (app: "no máximo 1–2 ppt por hora")
      if (faltaT >= 300) out.push({ k: "agua_doce", nome: "Repor água doce", qtd: falta, un: "L", txt: `O nível baixou ${(faltaT / TANK.area / 10).toFixed(1)} cm pela evaporação e o sal concentrou. Complete com água doce sem cloro` + (falta < faltaT ? `, aos poucos: ${falta} L agora (baixa até 2 ppt) e o resto nos próximos dias.` : "."), base: "campo" }); }
    return out;
  }
  function appAlertas(st) {
    const F = { od: [5, null, 3, null, "Oxigênio"], temp: [26, 30, 22, 33, "Temperatura"], ph: [7.5, 8.0, 7, 8.5, "pH"], sal: [20, 25, 10, 35, "Salinidade"], alk: [150, 200, 100, null, "Alcalinidade"], tan: [null, 1, null, 3, "Amônia"], no2: [null, 1, null, 5, "Nitrito"], no3: [null, 150, null, 250, "Nitrato"], cone: [null, 20, null, 25, "Cone"] };
    const out = [];
    for (const k in F) { const r = leit(st, k, 80); if (!r) continue; const [mn, mx, cmn, cmx, n] = F[k]; const v = r.v;
      const crit = (cmn != null && v < cmn) || (cmx != null && v > cmx), aten = (mn != null && v < mn) || (mx != null && v > mx);
      if (crit || aten) out.push({ k, nivel: crit ? "crit" : "aten", txt: `${n} ${String(v).replace(".", ",")}: ${(mn != null && v < mn) ? "baixo" : "alto"}` }); }
    return out;
  }

  /* ---------- piloto: segue o app e o caderno (testes, ajudante e comparação de densidades) ---------- */
  /* simbiótico pela rotina do Wagner (decisão de 26/11): bombona de 80 L, 1 balde de 20 L por dia, 20 L por dia no tanque */
  /* C:N do dia como no app: ração (45% C; N = proteína ÷ 6,25), puim da rotina (0,5 kg por kg de ração) e os litros de simbiótico (cada litro = 1/20 de um balde) */
  /* nitrogênio do puim e do simbiótico: entra como amônia só o N que não vai com o carbono para a matéria orgânica; esse sai depois na mineralização (C:N 14). Assim o N conta uma vez (hospital 28/11; Wagner 29/11) */
  const SOMBMAT = true;
  /* fáceis de trocar (28/11): CAT_ML = dose do catalisador por balde de 20 L de simbiótico (Wagner 28/11: "10ml por 20"; dose dele, sem estudo: regra do app); AZO_GKG = Azomite na ração, 3 g/kg (manual, Tan 2014, camarão; escolha do Wagner 28/11); PH_MAX = pH acima do qual o ácido entra, só com NH3 acima de NH3_ACID (limiares §16; Wagner 28/11) */
  const CAT_ML = 10, AZO_GKG = 3, PH_MAX = 8.5, NH3_ACID = 0.1, LIM_MIN = 0.8, SIMB_MAT_L = 20, PH_POV = 8.3; /* PH_POV: pH máximo no checklist do povoamento; manual cap. 7 diz 7,5–8,0, mas a tese do Pimentel (lida inteira) rodou com 7,41–8,18 e 8,32–8,35; 8,3 recomendado ao Wagner em 29/11 */ /* SIMB_MAT_L: litros de simbiótico por dia na maturação. Wagner pediu 40 L em 28/11, viu que no jogo 40 L trava o povoamento em 4 de 6 rodadas (amônia lida em 1 toda manhã) e escolheu voltar para 20 L */
  function cnDoDia(kg, litros) { const nR = kg * 0.40 / 6.25, cR = kg * 0.45, fa = 0.5 * kg, cF = fa * 0.3767, nF = fa * 0.02172, cS = (litros || 0) * CBALDE / 20 / 1000, nS = (litros || 0) * NBALDE / 20 / 1000;
    const C = cR + cF + cS, N = nR + nF + nS, faltaC = Math.max(0, 10 * N - C); return { cn: N > 0 ? C / N : 0, C, N, cR, cF, cS, nR, nF, nS, fa, faltaC, fareloKg: faltaC / (0.3767 - 10 * 0.02172) }; }
  function simbHoje() { return true; } /* rotina do Wagner (26/11): 20 L de simbiótico todo dia */
  function piloto(st, pf) {
    if (pf && pf.solidos && st.cfg && st.cfg.partida) st.cfg.partida.decantador = pf.solidos !== "troca"; /* o app passa solidos: "decantador" ou "troca" */
    const pt = Object.assign({ nh4cl: true, nitrif: true, catalisador: false }, st.cfg && st.cfg.partida);
    pf = Object.assign({ telas: true, cloro: 10, esperaCloro: true, inoculo: pt.nitrif ? "nitrificante" : "nada", nh4cl: pt.nh4cl, carbono: true, bicarb: true, simbio: true, nutrat: true, sombrite: true, rodo: true, decantador: !semDec(st),
      aguaDoce: true, lua: true, racao: 1, aclimatar: true, dens: st.cfg.densidade || 350, sal: 22, alvo: 12, minerais: true, acucar: true, prep: true, tratos: true, medir: true, despescar: true, maxDias: 125, maturar: 16 }, pf || {});
    if (semDec(st)) pf.decantador = false; /* criação sem decantador: o modo automático do jogo passa decantador: true */
    const P = st.pil || (st.pil = { fase: 0, d: {} }), a = st.agua, cm = st.camarao;
    const h = Math.floor(horaLocal(st) + 0.01), dia = diaIdx(st), V = Vm3(st);
    const lx = () => (P.fase === 2 ? SIMB_MAT_L / 20 : 1) * (pf.loteX || 1); /* maturação: SIMB_MAT_L ÷ 20 baldes por dia (Wagner 28/11 escolheu 20 L) */
    const uma = k => { if (P.d[k] === dia) return false; P.d[k] = dia; return true; };
    const A = (t, p) => acao(st, t, p);
    /* alcalinidade abaixo de 150: cal hidratada em dose pequena (manual: no máximo 100 a 200 g por vez em 20 m³, pH medido antes e 1 h depois; caderno: cal quando a nitrificação gasta a alcalinidade) só com pH até 7,8 (caderno: acima de 7,8 já é caso de ácido) e fora da janela de muda (muda-modelo); o resto em bicarbonato até 160, no máximo 1 kg por dia (app) */
    function corrigeAlk(al, ph, jmA) { if (!(al < 150)) return; let falta = (160 - al) * V; /* em g de alcalinidade */
      if (ph != null && ph <= 7.8 && !jmA && (st.estoque.cal_hidratada || 0) >= 200) { const g = Math.min(200, Math.round(falta / 1.35)); A("cal_hidratada", { g }); falta -= g * 1.35; P.calT = st.t; P.calDia = dia; }
      if (falta > 0) A("bicarbonato", { g: Math.min(1000, Math.round(falta / 0.595)) }); }
    function minerais() { const md = k => { const v1 = medir(st, k).v, v0 = P["m_" + k]; P["m_" + k] = v1; return v0 == null ? null : (v0 + v1) / 2; }; /* falta confirmada pela média das 2 últimas leituras (o kit erra ~8%: hospital 28/11) */ const k = md("k"), mg = md("mg"), ca = md("ca"); const s = (leit(st, "sal") || { v: a.S }).v, kr = 399 * s / 35, mr = 1290 * s / 35, cr = 412 * s / 35; /* manual 3.1: K, Mg e Ca "≥" o valor da tabela pela salinidade; 3.3: corrigir só se a medição mostrar falta (gramas = aumento × m³ ÷ fração). Só abaixo de LIM_MIN da tabela (0,8 = regra antiga, escolha do Wagner 28/11) */
      if (k != null && k < LIM_MIN * kr) A("kcl", { g: Math.round((kr - k) * V / 0.524) }); if (mg != null && mg < LIM_MIN * mr) A("mgso4", { g: Math.round((mr - mg) * V / 0.0986) }); if (ca != null && ca < LIM_MIN * cr) A("cacl2", { g: Math.round((cr - ca) * V / 0.27) }); }
    if (pf.simbio && a.cheio && a.Cl <= 0.05 && h >= 6 && h <= 19) { const b = st.bombona, bd = st.balde; // rotina do Wagner: tira 20 L, entra 1 balde novo, faz o balde do dia seguinte
      if (b.fase === "simbio" && (b.morta || b.pH < 5)) A("bombona_descartar");
      if (b.fase === "simbio" && !b.morta && b.pH < 7.0) A("bombona_bicarb"); // caderno: manter 7,0–7,5
      if (b.fase === "simbio" && !b.morta && st.t - b.t0 >= 24 * 60 && (P.fase === 2 || cm.n > 0) && uma("simbap")) { if (pt.catalisador && !b.cat) { if (b.pH < 7.0) A("bombona_bicarb"); A("bombona_cat", { mL: CAT_ML * lx() }); } /* canal Só Bioflocos (O Novo Simbiótico): simbiótico pronto, pH 7 com bicarbonato, catalisador, depois o tanque */ A("simbiotico", { L: 20 * lx() }); }
      if ((b.fase === "vazia" || (b.fase === "simbio" && !b.morta && b.litros <= 80 - 20 * (bd.n || 1) + 0.5)) && bd.on && st.t - bd.t0 >= 24 * 60) A("simbio_iniciar");
      if (!bd.on && (st.bombona.fase === "vazia" || uma("balde"))) { A("prebiotico", { x: lx() }); if (bd.on) bd.t0 -= bd.t0 % 60; } }
    if (pf.prep) {
      if (!a.cheio) { st.salAlvo = pf.sal; A("encher", { sal: pf.sal }); if (pf.salLab) st.cfg.salLab = pf.salLab; /* teste: PL vindas noutra salinidade */ if (pf.cloro > 0) A("cloro", { g: Math.round(pf.cloro * Vm3(st) / 0.65) }); A("aeracao", { nivel: "max" }); if (pf.telas && !st.estufa.mantas && !(st.estoque.mantas > 0)) A("comprar", { item: "mantas" }); P.fase = 1; return; } /* telas compradas no enchimento para chegar antes da maturação (manual 5.2) */
      if (P.fase === 0) P.fase = cm.n > 0 ? 3 : 1;
      if (P.fase === 1 && h >= 6 && uma("cl")) {
        const lido = pf.cloro > 0 && pf.esperaCloro ? medir(st, "cl").v : 0;
        if (lido === 0) { A("aeracao", { nivel: "normal" });
          if (pf.bicarb) { const al = medir(st, "alk").v; if (al < 150) A("bicarbonato", { g: Math.round((160 - al) * V / 0.595) }); }
          if (pf.inoculo === "nitrificante") A("inocular_nitrificante"); else if (pf.inoculo === "vizinho") A("inocular_vizinho");
          if (pf.telas && !st.estufa.mantas) { if (st.estoque.mantas > 0) A("mantas"); else if (!st.entregas.some(e => e.item === "mantas")) A("comprar", { item: "mantas" }); } /* manual 5.2: mantas na parede junto com o primeiro simbiótico, para as nitrificantes grudarem (Serra 2021: manta + sais desde o início da maturação). Pedido do Wagner 28/11 */
          P.fase = 2; }
        return; }
      if (P.fase === 2 && h >= 7) { const b = st.bombona; // maturação do manual (cap. 5.2 e 7): simbiótico todo dia e só povoa com amônia e nitrito abaixo de 1
        if (P.mat0 == null) P.mat0 = dia;
        if (pf.telas && !st.estufa.mantas && st.estoque.mantas > 0) A("mantas");
        if (SOMBMAT && pf.sombrite && !st.estufa.sombrite) A("sombrite", { fechar: true }); /* maturação coberta com sombrite (Otoshi 2011, pesquisa da partida 22/11): as nitrificantes livres são sensíveis à luz UV */
        if (P.calT != null && st.t - P.calT >= 60) { medir(st, "ph"); P.calT = null; } /* manual: pH medido 1 h depois da cal */
        if (uma("mat")) { if (pf.nutrat) A("nutrat", { mL: Math.round(V) });
          const tn = medir(st, "tan").v, n2 = medir(st, "no2").v, md = (dia - P.mat0) % 2 === 0; /* manual 5.2 e 7: amônia e nitrito; cone e nitrato a cada 2 dias (checklist do povoamento: cone 2–5) */
          const cn = md || P.quasePronto ? medir(st, "cone").v : null; if (md) medir(st, "no3");
          if (cn != null && pf.decantador && st.estufa.temDecantador) { if (!st.estufa.decantador && cn > 5) A("decantador"); else if (st.estufa.decantador && cn <= 4) A("decantador"); } /* cone acima de 5 na maturação: decantador até voltar a 4 (regra do app, adapta o decantador do manual à faixa 2–5 do povoamento) */
          if (pf.bicarb && (md || P.quasePronto)) corrigeAlk(medir(st, "alk").v, medir(st, "ph").v, false); if (pf.nh4cl && tn < 1) A("nh4cl", { g: Math.round(V) }); else if (!pf.nh4cl && pf.racaoMat !== false && tn < 1) A("trato", { g: Math.round(5 * V) }); /* sem cloreto de amônio: 100 g de ração por dia (topo do manual 5.2, 50–100 g); dá o mesmo nitrogênio que os 20 g do sal (conta do app: 6,4 g contra 5,2 g de N) */ /* Pimentel 2025: 1 mg/L do sal por dia; com amônia acima de 1 não põe (regra do app) */
          const okHoje = tn < 1 && n2 < 1; /* estáveis = duas leituras seguidas abaixo de 1 (hospital 26/11; regra do app) */
          P.quasePronto = dia - P.mat0 >= pf.maturar - 1 && okHoje;
          if (dia - P.mat0 >= pf.maturar && okHoje && (P.okOntem || pf.maturar === 0)) {
            /* checklist do dia do povoamento (manual cap. 7): amônia e nitrito < 1 e caindo, cone 2–5, alcalinidade ≥ 150, pH 7,5 a PH_POV (8,3, tese do Pimentel; Wagner 29/11); e Ca, Mg e K medidos (manual: 1×/semana) */
            const n3 = st.leituras.filter(l => l.k === "no3" && l.t >= st.t - 5 * 1440).slice(-2), n3ok = n3.length === 2 && n3[0].v > 0 && n3[1].v >= n3[0].v; /* Wagner 29/11 (cartão): a cartela do kit saiu do 0 em 2 leituras seguidas e não caiu (regra do app; a 1ª cor do kit é 10) */
            const co = medir(st, "cone").v, al = medir(st, "alk").v, ph = medir(st, "ph").v, od = medir(st, "od").v, tp = medir(st, "temp").v, sl = medir(st, "sal").v, ok = pf.maturar === 0 || pf.checklist === false || (Math.abs(sl - st.cfg.salLab) <= 2 /* manual cap. 7: até 2 ppt de diferença do laboratório */ && n3ok && co >= 2 && co <= 5 && al >= 150 && ph >= 7.5 && ph <= PH_POV && od > 5 && tp >= 26 && tp <= 30); /* manual cap. 7: OD acima de 5 mg/L e 26 a 30 °C também */
            if (ok) { if (pf.minerais) minerais(); A("azomite_racao", { gkg: AZO_GKG }); A("povoar", { densidade: pf.dens, aclimatar: pf.aclimatar }); P.fase = 3; P.d.simb = dia; }
            else if (pf.bicarb && al < 150) corrigeAlk(al, ph, false); }
          P.okOntem = okHoje; }
        return; }
    }
    if (!(cm.n > 0) || cm.despescado) return;
    if (pf.xu) { // cenário Xu et al. 2025 (Fishes 10:326): PL de 0,36 g, 56 dias, aeração contínua, troca de 0,6 a 7,9%/dia para segurar SST em 200–500. O peso final é o do estudo; a forma da curva é a do manual, só mais rápida
      const X = pf.xu;
      if (!P.xuIni) { P.xuIni = true; st.cfg.imprevistos.ahpnd = false; /* o Xu não teve AHPND */ const f = X.W0 / cm.W; cm.W = X.W0; cm.biomIni = cm.n0 * X.W0 / 1000; cm.demandaHoje *= f; st.cfg.xu = { k: (X.ajuste || 1) * (idadePorPeso(X.Wf) - idadePorPeso(X.W0)) / (X.dias / 7) }; P.od5 = []; }
      if (st.estufa.aeracao !== "max") A("aeracao", { nivel: "max" });
      if (h === 5 && uma("xu5")) P.od5.push(a.DO);
      if (h === 8 && X.troca !== false && uma("xutroca")) { const T = tss(a); if (T > 500) A("troca", { L: Math.round(a.V * Math.min(0.079, 1 - 450 / T)) }); }
      if ((st.t - cm.povoado) / 1440 >= X.dias) { A("despesca", { fracao: 1 }); return; }
    }
    if (pf.telas && !pf.xu && !st.estufa.mantas) { if (st.estoque.mantas > 0) A("mantas"); else if (!st.entregas.some(e => e.item === "mantas")) A("comprar", { item: "mantas" }); } // regra do Wagner 22/11: telas de poliéster (Zhang 2010; Schveitzer 2013)
    if (!pf.xu && (st.cfg.densidade > 600 || tss(a) > 500)) { // acima da densidade do manual ou SST > 500: manejo de maior sobrevivência dos estudos de alta densidade (Xu 2025; Samocha 2012): ar contínuo e troca para segurar SST em 200–500
      if (st.estufa.aeracao !== "max") A("aeracao", { nivel: "max" });
      if (h === 8 && uma("adtroca")) { const T = tss(a); if (T > 500) A("troca", { L: Math.round(a.V * Math.min(0.079, 1 - 450 / T)) }); } }
    const jm = pf.lua ? janelaMuda(agoraMs(st)) : null; const dc = Math.floor((st.t - cm.povoado) / 1440);
    if (P.calT != null && st.t - P.calT >= 60) { medir(st, "ph"); P.calT = null; } /* pH 1 h depois da cal (manual) */
    if (P.acT != null && st.t - P.acT >= 60) { P.acT = null; const p2 = medir(st, "ph").v; if (p2 > PH_MAX && P.acN < 3 && !jm && pf.bicarb) { const ac = appDoses(st).find(x => x.k === "acido_fosforico"); if (ac) { A("acido_fosforico", { mL: ac.qtd }); P.acT = st.t; P.acN++; } } } /* app: pH 1 h depois e repetir em doses pequenas (no máximo 3 por dia, regra do app) */
    if (h === 18 && uma("od18") && pf.medir) { medir(st, "od"); medir(st, "temp"); } /* manual cap. 9: oxigênio e temperatura às 6 h e às 18 h */
    if (h === 6 && uma("manha")) {
      if (pf.medir) { st.obsEspuma = espuma(st); medir(st, "od"); medir(st, "temp"); medir(st, "ph"); medir(st, "cone"); if (dc % 2 === 0) { medir(st, "tan"); medir(st, "no2"); } if (dc % 2 === 1) medir(st, "alk"); if (dc % 5 === 0) medir(st, "sal"); if (dc % 7 === 0) medir(st, "no3"); } /* manual cap. 9: cone todo dia, nitrato 1×/semana (28/11) */
      const ds = appDoses(st), D = k => ds.find(x => x.k === k);
      if (pf.nutrat && D("nutrat")) { const n = D("nutrat"); P.nut2 = n.dobra ? n.qtd / 2 : 0; A("nutrat", { mL: n.dobra ? n.qtd / 2 : n.qtd }); }
      if (pf.bicarb) { if (D("bicarbonato")) A("bicarbonato", { g: D("bicarbonato").qtd }); if (D("alc")) { const al = leit(st, "alk"), ph = leit(st, "ph"); corrigeAlk(al.v, ph && ph.v, !!jm); } }
      if (pf.carbono && D("farelo")) A("farelo", { g: D("farelo").qtd });
      if (pf.acucar && D("acucar")) A("acucar", { g: D("acucar").qtd });
      if (D("acido_fosforico") && pf.bicarb && P.calDia !== dia) { if (pf.sombrite && !st.estufa.sombrite) A("sombrite", { fechar: true }); A("acido_fosforico", { mL: D("acido_fosforico").qtd }); P.acT = st.t; P.acDia = dia; P.acN = 1; } /* limiares §16: sombrite fechado antes do ácido */
      if ((pf.decantador || semDec(st)) && D("decantador")) A("decantador"); /* sem decantador: o piloto desliga se a ajuda de um desafio ligou */
      if (semDec(st) && pf.troca !== false && D("troca_sol")) { A("troca", { L: D("troca_sol").qtd }); P.trocaDia = dia; } /* sem decantador: troca diária pequena (Xu 2025) */
      if (pf.aguaDoce && D("agua_doce")) A("agua_doce", { L: D("agua_doce").qtd });
      { const n3 = leit(st, "no3", 30); if (n3 && dc % 7 === 0 && n3.v > 150 && !jm && P.trocaDia !== dia) A("troca", { L: Math.round(a.V * Math.min(0.25, 1 - 120 / n3.v) / 100) * 100 }); } /* nitrato acima do limite do manual (150; Furtado 2015: até 177 aceitável): troca com água preparada na mesma salinidade até voltar a ~120, no máximo 25% por vez (regra do app; a tese do Pimentel troca 10% com amônia acima de 1) */
      if (pf.rodo && dc % 7 === 3 && !jm) A("rodo");
      if (pf.minerais && dc > 0 && dc % 7 === 0) minerais();
      if (pf.medir && dc % 7 === 0 && dc > 0 && !jm) A("biometria"); else if (pf.medir && dc % 7 === 1 && dc > 1 && janelaMuda(agoraMs(st) - 864e5) && !jm) A("biometria");
      const pw = leit(st, "peso");
      const est = appLote(st);
      if (pf.despescar && ((pw && pw.t > cm.povoado && pw.v >= pf.alvo) || (est && est.W >= pf.alvo + 1) || dc >= pf.maxDias)) { A("despesca", { fracao: 1 }); return; }
    }
    if (h === 8 && uma("acad")) A("aeracao", { nivel: "max" });
    if (h === 9 && uma("acad2") && !(jm && pf.lua) && !pf.xu && st.cfg.densidade <= 600 && tss(a) <= 500) A("aeracao", { nivel: "normal" });
    if (h === 17 && uma("tarde") && pf.nutrat && P.nut2 > 0) A("nutrat", { mL: P.nut2 });
    if (pf.sombrite && [6, 9, 12, 15, 18].includes(h) && uma("somb" + h)) { const t = pf.medir ? medir(st, "temp").v : a.T, sol = st.clima.tipo === "sol";
      const phA = leit(st, "ph", 8); if (pf.medir && h >= 9) { medir(st, "ph"); if (h <= 15 && pf.bicarb && P.acT == null && P.calDia !== dia && uma("acid" + h)) { const ac = appDoses(st).find(x => x.k === "acido_fosforico"); if (ac && (P.acDia !== dia ? (P.acDia = dia, P.acN = 0, true) : P.acN < 3)) { if (!st.estufa.sombrite) A("sombrite", { fechar: true }); A("acido_fosforico", { mL: ac.qtd }); P.acT = st.t; P.acN++; } } } /* o pH sobe à tarde com a fotossíntese: confere às 9, 12 e 15 h (regra do app) */
      if (!st.estufa.sombrite && phA && phA.v > PH_MAX && h >= 9 && h <= 15) A("sombrite", { fechar: true }); else
      if (!st.estufa.sombrite && (t >= 30.3 || (sol && t >= 29.6 && h < 15))) A("sombrite", { fechar: true }); else if (st.estufa.sombrite && (t <= 28.6 || (!sol && t < 29.3)) && !(leit(st, "ph", 8) && leit(st, "ph", 8).v > PH_MAX)) A("sombrite", { fechar: false }); } /* não abre com pH acima do teto */
    if (pf.tratos && horasTrato(cm.W).includes(h) && uma("trato" + h)) { const r = appRacao(st); if (r && r.porTrato > 0) { let mult = pf.racao; if (pf.xu && pf.xu.fca && cm.racaoTotal > 0) mult *= clamp(pf.xu.fca * cm.ganhoKg * 1000 / cm.racaoTotal, 0.8, 2); // cenário Xu: ração total segue a conversão medida no estudo
      A("trato", { g: Math.max(1, Math.round(r.porTrato * mult)) }); } }
    if (pf.tratos && h === 21 && uma("bandeja")) A("bandeja");
  }

  /* ---------- manejo da Ajuda nos desafios (teste t_desafios e modo automático do jogo) ---------- */
  function E_phAlto(s) { const p = leit(s, "ph", 8); return p && p.v > PH_MAX; }
  function desafioManejo(s, id, t0, inicio) { const d = { id }, V = s.agua.V / 1000;
    if (inicio) { if (id === "cloro") acao(s, "tiossulfato", { g: 60 }); /* primeiro passo da ajuda, antes das medições (29/11) */ ["od", "temp", "ph", "tan", "no2", "alk", "cone"].forEach(k => medir(s, k)); s.obsEspuma = espuma(s);
    const tan = leit(s, "tan").v, od = leit(s, "od").v, alk = leit(s, "alk").v, cone = leit(s, "cone").v, ph = leit(s, "ph").v, T = leit(s, "temp").v;
    if (tan > 1) { acao(s, "acucar", { g: Math.round(tan * V * 20) }); acao(s, "nutrat", { mL: 40 }); if (s.bombona.fase === "simbio") acao(s, "simbiotico"); }
    if (od < 5 || d.id === "noite") { acao(s, "aeracao", { nivel: "max" }); acao(s, "nutrat", { mL: 40 }); if ((cone > 20 || d.id === "noite") && !s.estufa.decantador) acao(s, "decantador"); } /* ajuda da madrugada: "Ligue o decantador" (28/11: antes só com cone acima de 15) */
    if (alk < 140) acao(s, "bicarbonato", { g: Math.min(3000, Math.round((165 - alk) * V / 0.595)) });
    if (cone > 20) { if (!s.estufa.decantador) acao(s, "decantador"); acao(s, "nutrat", { mL: 40 }); acao(s, "aeracao", { nivel: "max" }); }
    if (T > 30 || ph > 8.4) acao(s, "sombrite", { fechar: true });
    if (d.id === "od3h") { acao(s, "aeracao", { nivel: "max" }); acao(s, "oxitrat", { g: 240 }); if (!s.estufa.decantador) acao(s, "decantador"); }
    if (d.id === "verde") { acao(s, "sombrite", { fechar: true }); const ac = appDoses(s).find(x => x.k === "acido_fosforico"); if (ac) acao(s, "acido_fosforico", { mL: ac.qtd }); if (tan > 1) acao(s, "troca", { L: Math.round(0.1 * s.agua.V) }); { const ac = appDoses(s).find(x => x.k === "acucar"); if (ac) acao(s, "acucar", { g: ac.qtd }); } /* açúcar contra amônia, como o celular manda */ /* tese Pimentel Cap. V: troca de 10% com amônia > 1 */ }
    if (d.id === "sal") { const ad = appDoses(s).find(x => x.k === "agua_doce"); if (ad) acao(s, "agua_doce", { L: ad.qtd }); } // dose do celular: até 2 ppt por vez
    if (d.id === "caibra") { const k = medir(s, "k").v, sl = medir(s, "sal").v; acao(s, "kcl", { g: Math.round((0.95 * 399 * sl / 35 - k) * V / 0.524) }); }
    if (d.id === "sulfeto") { acao(s, "aeracao", { nivel: "max" }); acao(s, "rodo"); if (!s.estufa.decantador) acao(s, "decantador"); }
    if (d.id === "cloro") acao(s, "aeracao", { nivel: "max" });
    if (d.id === "vibrio") { acao(s, "aeracao", { nivel: "max" }); }   return; }
    if (d.id === "verde" && s.t - t0 >= 12 * 60 && s.t - t0 < 13 * 60) { medir(s, "tan"); const ac = appDoses(s).find(x => x.k === "acucar"); if (ac) acao(s, "acucar", { g: ac.qtd }); } /* celular: açúcar de novo se a amônia seguir acima de 1 (dissolvido, ao longo do dia) */
    if (d.id === "verde" && s.t - t0 <= 6 * 60) { medir(s, "ph"); medir(s, "tan"); const ac = appDoses(s).find(x => x.k === "acido_fosforico"); if (ac) acao(s, "acido_fosforico", { mL: ac.qtd }); } /* app: medir o pH 1 h depois e repetir em doses pequenas */
    { piloto(s, { prep: false, despescar: false, aguaDoce: d.id !== "sal", racao: d.id === "vibrio" ? 0.65 : 0.75, loteX: d.id === "vibrio" ? 2 : 1, carbono: d.id !== "cone" && d.id !== "noite", simbio: d.id !== "noite", acucar: d.id !== "noite" }); /* noite: puim, açúcar e simbiótico do dia só depois das 8 h (carbono gasta oxigênio; regra do app, 29/11) */ if (["noite", "cone", "od3h", "sulfeto", "nitrito", "vibrio"].includes(d.id)) s.estufa.aeracao = "max"; if (d.id === "vibrio" && Math.floor(horaLocal(s)) === 8) { acao(s, "probiotico", { g: 30 }); /* lote dobrado pelo piloto (loteX 2) = o dobro da dose diária, como os 40 L escolhidos pelo Wagner */ } if (d.id === "verde" && ((s.t - t0 >= 12 * 60 && !s._re) || (s.t - t0 >= 21 * 60 && s._re === 1))) { s._re = (s._re || 0) + 1; medir(s, "tan"); const t2 = leit(s, "tan").v; if (t2 > 0.5) acao(s, "acucar", { g: Math.round(t2 * V * 20) }); } /* 21 h e 6 h: mede de novo e repete o açúcar (Avnimelech 1999) */ if (d.id === "sulfeto" && s.t - t0 > 1380 && s.t - t0 <= 1440) acao(s, "rodo"); if (d.id === "verde" && [10, 11, 12, 13, 14].includes(Math.floor(horaLocal(s)))) { medir(s, "ph"); medir(s, "tan"); medir(s, "temp"); const ac = appDoses(s).find(x => x.k === "acido_fosforico"); if (ac) acao(s, "acido_fosforico", { mL: ac.qtd }); } if (d.id === "calor") s.estufa.sombrite = true; /* ajuda: sombrite fechado nos três dias */ if (d.id === "amonia") s.estufa.sombrite = true; /* ajuda do desafio: "com água verde, feche o sombrite"; na janela de muda o ácido não entra (28/11) */ if (d.id === "verde") { s.estufa.sombrite = true; const hh = Math.floor(horaLocal(s)); if (hh === 10 || hh === 13) { const p = medir(s, "ph").v; if (p > 8.3) acao(s, "acido_fosforico", { mL: Math.round((p - 7.8) * 60 * V / 20) * 5 }); } } if (d.id === "noite" && s.agua.DO < 3.0 && !s._oxi) { s._oxi = 1; acao(s, "oxitrat", { g: 240 }); }; if (d.id === "alc" && Math.floor(horaLocal(s)) === 6 && s.t > t0 + 600) { const al = medir(s, "alk").v; if (al < 140) acao(s, "bicarbonato", { g: Math.round((165 - al) * V / 0.595) }); } }
  }
  const API = { _efic: v => (EFIC = v), ENERGIA, CAT_ML, AZO_GKG, PH_MAX, PH_POV, gancho: f => (GANCHO = f), vol: Vm3, horasTrato, piloto, desafioManejo, simbHoje, cnDoDia, appRacao, appDoses, appAlertas, appLote, leit,  novoEstado, acao, avancar, medir, olhar, verdade, relatorio, corAgua, espuma, horaLocal, agoraMs, diaIdx, janelaMuda, idadeLua, pHcalc, nh3Frac, doSat, tss,
    pctTabela, tratosTabela, curvaPeso, TANK, ITENS, PRECOS, TABELA, CURVA, interp, LC_NO2, LC_NH3, SAFE };
  if (typeof module !== "undefined" && module.exports) module.exports = API; else root.BFEngine = API;
})(typeof window !== "undefined" ? window : globalThis);
