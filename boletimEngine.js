/**
 * RedeRisco — Motor Editorial de Boletim Técnico-Territorial (A4 + SVG + IA Analítica + Clima)
 * Gera documento técnico independente (não é print da tela do dashboard), pronto para impressão/PDF,
 * com filtros por comunidade ou projeto consolidado, gráficos vetoriais SVG, fluxo temporal e horários
 * de entrada, cruzamento hidrometeorológico (Open-Meteo 7 dias passados + 3 dias previstos) e
 * diagnóstico territorial incisivo gerado automaticamente sobre a base real.
 */
(function (root) {
  const OPEN_METEO_URL = "https://api.open-meteo.com/v1/forecast";

  function esc(str) {
    return String(str === undefined || str === null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function normText(s) {
    return String(s || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim();
  }

  function parseDateSafe(raw) {
    if (!raw) return null;
    if (raw instanceof Date && !Number.isNaN(raw.getTime())) return raw;
    const s = String(raw).trim();
    // Suporta dd/mm/yyyy hh:mm:ss comum em planilhas brasileiras
    const br = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
    if (br) {
      const d = new Date(
        Number(br[3]),
        Number(br[2]) - 1,
        Number(br[1]),
        Number(br[4] || 12),
        Number(br[5] || 0),
        Number(br[6] || 0)
      );
      return Number.isNaN(d.getTime()) ? null : d;
    }
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  function isHydroOrSlopePoint(pt) {
    const txt = normText(
      `${pt._category || ""} ${pt.categoria || ""} ${pt.altura_agua || ""} ${pt.grau_risco || ""} ${pt.descricao || ""} ${pt.problema_principal || ""} ${pt.apontamento || ""}`
    );
    return (
      txt.includes("inund") ||
      txt.includes("alag") ||
      txt.includes("enchent") ||
      txt.includes("enxurr") ||
      txt.includes("canal") ||
      txt.includes("drenag") ||
      txt.includes("desliz") ||
      txt.includes("barreira") ||
      txt.includes("encosta") ||
      txt.includes("risco alto") ||
      txt.includes("muito alto") ||
      txt.includes("80 cm")
    );
  }

  function isHighSeverityPoint(pt) {
    const txt = normText(
      `${pt._category || ""} ${pt.altura_agua || ""} ${pt.grau_risco || ""} ${pt.descricao || ""} ${pt.problema_principal || ""} ${pt.apontamento || ""}`
    );
    return (
      txt.includes("muito alto") ||
      txt.includes("ultrapassa 1 metro") ||
      txt.includes("80 cm") ||
      txt.includes("cintura") ||
      txt.includes("alta:") ||
      txt.includes("desliz") ||
      txt.includes("desabament") ||
      txt.includes("barreira")
    );
  }

  async function fetchWeatherSeriesForTarget(targetComms) {
    const list = Array.isArray(targetComms) && targetComms.length ? targetComms : [{ shortName: "Recife / RMR", center: [-8.075, -34.948] }];
    const results = await Promise.all(
      list.slice(0, 4).map(async (c) => {
        const [lat, lng] = Array.isArray(c.center) ? c.center : [-8.075, -34.948];
        const params = new URLSearchParams({
          latitude: Number(lat).toFixed(4),
          longitude: Number(lng).toFixed(4),
          current: "temperature_2m,relative_humidity_2m,precipitation",
          daily: "precipitation_sum,precipitation_probability_max,temperature_2m_max,temperature_2m_min",
          past_days: "7",
          forecast_days: "3",
          timezone: "America/Recife"
        });
        try {
          const res = await fetch(`${OPEN_METEO_URL}?${params.toString()}`);
          if (!res.ok) return null;
          const data = await res.json();
          return { comm: c, data };
        } catch (_) {
          return null;
        }
      })
    );
    const valid = results.filter(Boolean);
    if (!valid.length) return null;

    // Consolida (média entre comunidades no caso do Projeto Geral, ou direta se 1 comunidade)
    const primary = valid[0].data;
    const times = primary.daily?.time || [];
    const dailyRain = times.map((_, idx) => {
      const vals = valid.map((v) => Number(v.data.daily?.precipitation_sum?.[idx] || 0));
      return vals.reduce((a, b) => a + b, 0) / vals.length;
    });
    const dailyProb = times.map((_, idx) => {
      const vals = valid.map((v) => Number(v.data.daily?.precipitation_probability_max?.[idx] || 0));
      return Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
    });
    const avgTemp =
      valid.reduce((acc, v) => acc + Number(v.data.current?.temperature_2m || 0), 0) / valid.length;
    const avgHum =
      valid.reduce((acc, v) => acc + Number(v.data.current?.relative_humidity_2m || 0), 0) / valid.length;
    const curRain =
      valid.reduce((acc, v) => acc + Number(v.data.current?.precipitation || 0), 0) / valid.length;

    // Índice 0..6 = últimos 7 dias (past_days=7), índice 7..9 = próximos 3 dias (hoje + 2)
    const splitIdx = Math.max(0, times.length - 3);
    const past7Total = dailyRain.slice(0, splitIdx).reduce((a, b) => a + b, 0);
    const next3Total = dailyRain.slice(splitIdx).reduce((a, b) => a + b, 0);
    const maxDayMm = Math.max(0, ...dailyRain);

    return {
      times,
      dailyRain,
      dailyProb,
      splitIdx,
      past7Total,
      next3Total,
      maxDayMm,
      avgTemp,
      avgHum,
      curRain,
      stations: valid.map((v) => v.comm.shortName || v.comm.name)
    };
  }

  // ==========================================================================
  // GRÁFICOS VETORIAIS SVG (NÍTIDOS EM ALTA RESOLUÇÃO PARA PDF)
  // ==========================================================================
  function svgBarChart(items, { width = 460, height = 165, barColor = "#e67e22", unit = "", highlightMax = true } = {}) {
    if (!items.length) return '<div class="empty-note">Sem dados suficientes para este recorte.</div>';
    const maxVal = Math.max(1, ...items.map((i) => i.value));
    const padL = 28;
    const padR = 10;
    const padT = 18;
    const padB = 34;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;
    const step = plotW / items.length;
    const barW = Math.max(10, Math.min(34, step * 0.62));

    let bars = "";
    items.forEach((it, idx) => {
      const h = Math.max(it.value > 0 ? 3 : 0, (it.value / maxVal) * plotH);
      const x = padL + idx * step + (step - barW) / 2;
      const y = padT + plotH - h;
      const isPeak = highlightMax && it.value === maxVal && it.value > 0;
      const fill = it.color || (isPeak ? "#c2410c" : barColor);
      bars += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="3" fill="${fill}" />`;
      if (it.value > 0) {
        bars += `<text x="${(x + barW / 2).toFixed(1)}" y="${(y - 4).toFixed(1)}" text-anchor="middle" font-size="9" font-weight="700" fill="#1e293b">${esc(it.displayValue ?? it.value)}${unit}</text>`;
      }
      bars += `<text x="${(x + barW / 2).toFixed(1)}" y="${height - 14}" text-anchor="middle" font-size="8.5" fill="#475569">${esc(it.label)}</text>`;
      if (it.subLabel) {
        bars += `<text x="${(x + barW / 2).toFixed(1)}" y="${height - 4}" text-anchor="middle" font-size="7.5" fill="#94a3b8">${esc(it.subLabel)}</text>`;
      }
    });

    return `
      <svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}" xmlns="http://www.w3.org/2000/svg" role="img">
        <line x1="${padL}" y1="${padT + plotH}" x2="${width - padR}" y2="${padT + plotH}" stroke="#cbd5e1" stroke-width="1" />
        <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="#e2e8f0" stroke-width="1" />
        <text x="${padL - 4}" y="${padT + 4}" text-anchor="end" font-size="8" fill="#94a3b8">${maxVal.toFixed(maxVal < 10 && maxVal % 1 !== 0 ? 1 : 0)}</text>
        <text x="${padL - 4}" y="${padT + plotH}" text-anchor="end" font-size="8" fill="#94a3b8">0</text>
        ${bars}
      </svg>
    `;
  }

  function svgDonutChart(slices, total) {
    if (!slices.length || total <= 0) return '<div class="empty-note">Sem dados para composição.</div>';
    const r = 46;
    const cx = 62;
    const cy = 62;
    const circ = 2 * Math.PI * r;
    let offset = 0;
    let segs = "";
    slices.forEach((s) => {
      const frac = s.count / total;
      const len = frac * circ;
      segs += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${s.color}" stroke-width="18" stroke-dasharray="${len.toFixed(2)} ${(circ - len).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 ${cx} ${cy})" />`;
      offset += len;
    });

    const legend = slices
      .map((s) => {
        const pct = Math.round((s.count / total) * 100);
        return `<li><span class="swatch" style="background:${s.color}"></span><span class="leg-txt">${esc(s.label)}</span><strong>${s.count} (${pct}%)</strong></li>`;
      })
      .join("");

    return `
      <div class="donut-wrap">
        <svg viewBox="0 0 124 124" width="124" height="124" xmlns="http://www.w3.org/2000/svg">
          <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#e2e8f0" stroke-width="18" />
          ${segs}
          <text x="${cx}" y="${cy - 2}" text-anchor="middle" font-size="18" font-weight="800" fill="#0f172a">${total}</text>
          <text x="${cx}" y="${cy + 12}" text-anchor="middle" font-size="8.5" font-weight="600" fill="#64748b">registros</text>
        </svg>
        <ul class="donut-legend">${legend}</ul>
      </div>
    `;
  }

  function horizontalBarsHtml(rows, total) {
    if (!rows.length) return '<div class="empty-note">Sem dados.</div>';
    return rows
      .map((r) => {
        const pct = total > 0 ? Math.round((r.count / total) * 100) : 0;
        const w = r.count > 0 ? Math.max(4, pct) : 0;
        return `
          <div class="hbar-row">
            <div class="hbar-meta"><span>${esc(r.label)}</span><strong>${r.count} (${pct}%)</strong></div>
            <div class="hbar-track"><div class="hbar-fill" style="width:${w}%;background:${r.color}"></div></div>
          </div>
        `;
      })
      .join("");
  }

  // ==========================================================================
  // PEQUENA IA ANALÍTICA: DIAGNÓSTICO TERRITORIAL INCISIVO + RECOMENDAÇÕES
  // ==========================================================================
  function runTerritorialAnalytics(points, options, weather) {
    const total = points.length;
    const validGps = points.filter((p) => p._lat !== null && p._lng !== null).length;
    const manualGps = total - validGps;
    const gpsPct = total > 0 ? Math.round((validGps / total) * 100) : 0;

    const statusCounts = { Registrado: 0, Confirmado: 0, Encaminhado: 0, Resolvido: 0 };
    const catCounts = {};
    const streetCounts = {};
    const commCounts = {};
    const hourCounts = new Array(24).fill(0);
    const shiftCounts = { Madrugada: 0, Manha: 0, Tarde: 0, Noite: 0 };
    const dateFlowMap = {};
    let totalConfirmations = 0;
    let hydroSlopeCount = 0;
    let highSevCount = 0;
    let highSevUnresolved = 0;
    let datedCount = 0;

    points.forEach((p) => {
      statusCounts[p._status] = (statusCounts[p._status] || 0) + 1;
      const cat = options.normalizeCat ? options.normalizeCat(p._category) : (p._category || "Outro");
      catCounts[cat] = (catCounts[cat] || 0) + 1;
      commCounts[p._communityName || "Comunidade"] = (commCounts[p._communityName || "Comunidade"] || 0) + 1;
      totalConfirmations += Number(p._confirmacoes || 0);

      const isHydro = isHydroOrSlopePoint(p);
      const isHigh = isHighSeverityPoint(p);
      if (isHydro) hydroSlopeCount++;
      if (isHigh) {
        highSevCount++;
        if (p._status === "Registrado" || p._status === "Confirmado") highSevUnresolved++;
      }

      const rawAddr = String(p.endereco || "").split(",")[0].trim();
      if (rawAddr && rawAddr.length >= 4 && !normText(rawAddr).includes("sem endereco")) {
        streetCounts[rawAddr] = (streetCounts[rawAddr] || 0) + 1;
      }

      const d = parseDateSafe(p.data_hora);
      if (d) {
        datedCount++;
        const h = d.getHours();
        hourCounts[h]++;
        if (h < 6) shiftCounts.Madrugada++;
        else if (h < 12) shiftCounts.Manha++;
        else if (h < 18) shiftCounts.Tarde++;
        else shiftCounts.Noite++;

        const ym = `${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getFullYear()).slice(-2)}`;
        const dayKey = `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`;
        dateFlowMap[dayKey] = {
          ts: new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(),
          label: dayKey,
          month: ym,
          count: (dateFlowMap[dayKey]?.count || 0) + 1
        };
      }
    });

    const topCats = Object.entries(catCounts).sort((a, b) => b[1] - a[1]);
    const topStreets = Object.entries(streetCounts).sort((a, b) => b[1] - a[1]).slice(0, 4);
    const topComms = Object.entries(commCounts).sort((a, b) => b[1] - a[1]);

    const resolvedPct = total > 0 ? Math.round(((statusCounts.Encaminhado + statusCounts.Resolvido) / total) * 100) : 0;
    const backlogPct = total > 0 ? Math.round((statusCounts.Registrado / total) * 100) : 0;
    const highSevPct = total > 0 ? Math.round((highSevCount / total) * 100) : 0;
    const hydroPct = total > 0 ? Math.round((hydroSlopeCount / total) * 100) : 0;

    // Horário de pico de entrada de dados
    let peakHour = -1;
    let peakHourCount = 0;
    hourCounts.forEach((c, h) => {
      if (c > peakHourCount) {
        peakHourCount = c;
        peakHour = h;
      }
    });
    const shiftsArr = [
      { label: "Madrugada", subLabel: "00h–05h", value: shiftCounts.Madrugada, color: "#475569" },
      { label: "Manhã", subLabel: "06h–11h", value: shiftCounts.Manha, color: "#2563eb" },
      { label: "Tarde", subLabel: "12h–17h", value: shiftCounts.Tarde, color: "#e67e22" },
      { label: "Noite", subLabel: "18h–23h", value: shiftCounts.Noite, color: "#7c3aed" }
    ];
    const dominantShift = shiftsArr.slice().sort((a, b) => b.value - a.value)[0];

    // Série temporal de fluxo (agrupada nos últimos até 10 dias com registro ou por mês se muito espalhado)
    const dayEntries = Object.values(dateFlowMap).sort((a, b) => a.ts - b.ts);
    let flowSeries = [];
    if (dayEntries.length <= 10) {
      flowSeries = dayEntries.map((d) => ({ label: d.label, value: d.count }));
    } else {
      const byMonth = {};
      dayEntries.forEach((d) => {
        byMonth[d.month] = { ts: d.ts, label: d.month, value: (byMonth[d.month]?.value || 0) + d.count };
      });
      const mList = Object.values(byMonth).sort((a, b) => a.ts - b.ts);
      flowSeries = mList.length >= 2
        ? mList.slice(-10).map((m) => ({ label: m.label, value: m.value }))
        : dayEntries.slice(-10).map((d) => ({ label: d.label, value: d.count }));
    }

    // Índice de Criticidade Territorial (0-100)
    const rainFactor = weather ? Math.min(25, Math.round((weather.past7Total + weather.next3Total) * 0.4)) : 0;
    const criticalityIndex = Math.min(
      100,
      Math.round(highSevPct * 0.55 + backlogPct * 0.25 + rainFactor + (total > 0 ? Math.min(15, (totalConfirmations / total) * 10) : 0))
    );
    const critTier =
      criticalityIndex >= 65
        ? { label: "Elevada", color: "#dc2626", bg: "#fef2f2" }
        : criticalityIndex >= 38
          ? { label: "Moderada-Alta", color: "#d97706", bg: "#fffbeb" }
          : { label: "Controlada", color: "#15803d", bg: "#f0fdf4" };

    // Síntese Incisiva da IA Analítica
    const scopeName = options.scopeLabel || "Projeto RedeRisco (Consolidado)";
    const mainCat = topCats[0] ? `${topCats[0][0]} (${topCats[0][1]} registros, ${Math.round((topCats[0][1] / Math.max(1, total)) * 100)}%)` : "sem categoria predominante";
    const secondCat = topCats[1] ? ` seguida por ${topCats[1][0]} (${topCats[1][1]})` : "";

    const hotspotsText = topStreets.length
      ? `Os focos de maior recorrência concentram-se em <strong>${topStreets.map(([st, c]) => `${esc(st)} (${c}x)`).join(", ")}</strong>.`
      : "Os registros estão distribuídos de forma difusa pelo território, sem concentração repetida em um único logradouro.";

    const flowText =
      datedCount > 0 && peakHour >= 0
        ? `O fluxo temporal evidencia predominância de entrada no turno da <strong>${dominantShift.label} (${dominantShift.subLabel})</strong> com ${dominantShift.value} registros (${Math.round((dominantShift.value / datedCount) * 100)}% dos datados), atingindo pico às <strong>${String(peakHour).padStart(2, "0")}h</strong> (${peakHourCount} registros).`
        : "Parte dos registros provém de oficinas consolidadas sem carimbo de hora individual; novos relatos pelo aplicativo passam a registrar timestamp automático do servidor.";

    let climateCrossText = "Dados meteorológicos indisponíveis no momento da emissão.";
    let climateStatusBadge = { label: "Sem telemetria", color: "#64748b", bg: "#f1f5f9" };
    if (weather) {
      const total10d = weather.past7Total + weather.next3Total;
      if (weather.next3Total >= 35 || weather.past7Total >= 70) {
        climateStatusBadge = { label: "Atenção Hidrometeorológica", color: "#b45309", bg: "#fef3c7" };
        climateCrossText =
          `O acumulado recente de <strong>${weather.past7Total.toFixed(1)} mm nos últimos 7 dias</strong> somado à previsão de <strong>${weather.next3Total.toFixed(1)} mm nos próximos 3 dias</strong> encontra <strong>${hydroSlopeCount} pontos (${hydroPct}%)</strong> diretamente associados a alagamento, inundação ou encosta em ${esc(scopeName)}. Recomenda-se monitoramento preventivo dos logradouros críticos e verificação da drenagem local.`;
      } else if (total10d >= 12) {
        climateStatusBadge = { label: "Chuva Moderada / Acompanhamento", color: "#0369a1", bg: "#e0f2fe" };
        climateCrossText =
          `Registra-se acumulado de <strong>${weather.past7Total.toFixed(1)} mm (7d passados)</strong> e previsão de <strong>${weather.next3Total.toFixed(1)} mm (próximos 3d)</strong> (temperatura atual ${weather.avgTemp.toFixed(1)}°C, umidade ${Math.round(weather.avgHum)}%). Com <strong>${hydroSlopeCount} pontos hídricos/geotécnicos mapeados</strong>, o cenário atual permite ações preventivas e vistorias de campo planejadas.`;
      } else {
        climateStatusBadge = { label: "Janela Estável para Campo", color: "#15803d", bg: "#dcfce7" };
        climateCrossText =
          `Cenário seco/estável: <strong>${weather.past7Total.toFixed(1)} mm</strong> nos últimos 7 dias e apenas <strong>${weather.next3Total.toFixed(1)} mm</strong> previstos para os próximos 3 dias (${weather.avgTemp.toFixed(1)}°C). Janela meteorológica favorável para mutirões de curadoria GPS, oficinas comunitárias e manutenção preventiva nos ${hydroSlopeCount} pontos de risco hídrico/encosta.`;
      }
    }

    const recommendations = [];
    if (highSevUnresolved > 0) {
      recommendations.push(
        `<strong>Prioridade Imediata de Encaminhamento:</strong> ${highSevUnresolved} ocorrências de alta gravidade (inundação >80 cm, risco muito alto ou encosta/barreira) ainda aguardam avanço para "Encaminhado" no ciclo de gestão.`
      );
    }
    if (manualGps > 0) {
      recommendations.push(
        `<strong>Curadoria Geográfica Pendente:</strong> ${manualGps} registro(s) (${100 - gpsPct}%) permanecem em "Revisão Manual (GPS)". Fixar essas coordenadas no Dashboard elevará a precisão espacial da Mancha de Ocorrência.`
      );
    }
    if (topStreets.length) {
      recommendations.push(
        `<strong>Foco Territorial Concentrado:</strong> direcionar vistoria técnica e pactuação do Plano de Ação Comunitário prioritariamente para <strong>${esc(topStreets[0][0])}</strong>${topStreets[1] ? ` e <strong>${esc(topStreets[1][0])}</strong>` : ""}.`
      );
    }
    recommendations.push(
      `<strong>Engajamento e Validação VGI:</strong> a base soma <strong>${totalConfirmations} confirmações comunitárias</strong> ("Eu confirmo"). Estimular a validação no turno de maior adesão (${dominantShift.label}) amplia a confiabilidade para tomada de decisão.`
    );

    const priorityTop10 = points
      .slice()
      .map((p) => {
        let score = (p._confirmacoes || 0) * 3 + (isHighSeverityPoint(p) ? 5 : 0) + (isHydroOrSlopePoint(p) ? 2 : 0);
        if (p._status === "Resolvido") score = Math.max(0, score - 6);
        return { p, score };
      })
      .sort((a, b) => b.score - a.score || (b.p._confirmacoes || 0) - (a.p._confirmacoes || 0))
      .slice(0, 10)
      .map((x) => x.p);

    return {
      total,
      validGps,
      manualGps,
      gpsPct,
      statusCounts,
      resolvedPct,
      backlogPct,
      totalConfirmations,
      hydroSlopeCount,
      hydroPct,
      highSevCount,
      highSevPct,
      highSevUnresolved,
      topCats,
      topComms,
      topStreets,
      shiftsArr,
      flowSeries,
      criticalityIndex,
      critTier,
      mainCat,
      secondCat,
      hotspotsText,
      flowText,
      climateCrossText,
      climateStatusBadge,
      recommendations,
      priorityTop10
    };
  }

  async function generateAndOpenBoletim(allPoints, allCommunities, opts) {
    const scopeId = opts.communityId || "all";
    const categoryFilter = opts.category || "all";
    const statusFilter = opts.status || "all";
    const periodDays = Number(opts.periodDays || 0);
    const title = (opts.title || "Boletim Técnico-Territorial RedeRisco").trim();
    const author = (opts.author || "GEOTEC / PPGEO / UFPE").trim();
    const normalizeCat = opts.normalizeCat || ((s) => s || "Outro");

    const nowMs = Date.now();
    const filtered = (allPoints || []).filter((p) => {
      if (scopeId !== "all" && p._communityId !== scopeId) return false;
      if (categoryFilter !== "all" && normalizeCat(p._category) !== categoryFilter) return false;
      if (statusFilter === "pendentes") {
        if (p._status !== "Registrado" && p._status !== "Confirmado") return false;
      } else if (statusFilter !== "all" && p._status !== statusFilter) {
        return false;
      }
      if (periodDays > 0) {
        const d = parseDateSafe(p.data_hora);
        if (!d || nowMs - d.getTime() > periodDays * 86400000) return false;
      }
      return true;
    });

    const targetComms =
      scopeId === "all"
        ? allCommunities
        : allCommunities.filter((c) => c.id === scopeId);
    const scopeLabel =
      scopeId === "all"
        ? `Projeto RedeRisco Consolidado (${allCommunities.length} territórios)`
        : (targetComms[0]?.name || scopeId);

    const weather = await fetchWeatherSeriesForTarget(targetComms);
    const stats = runTerritorialAnalytics(filtered, { scopeLabel, normalizeCat }, weather);

    const catPalette = ["#d93025", "#2563eb", "#16a34a", "#e67e22", "#7c3aed", "#64748b"];
    const donutSlices = stats.topCats.slice(0, 6).map(([label, count], idx) => ({
      label,
      count,
      color: catPalette[idx % catPalette.length]
    }));

    const statusBars = [
      { label: "Registrado (Triagem)", count: stats.statusCounts.Registrado, color: "#64748b" },
      { label: "Confirmado (Validado)", count: stats.statusCounts.Confirmado, color: "#2563eb" },
      { label: "Encaminhado (Em Ação)", count: stats.statusCounts.Encaminhado, color: "#d97706" },
      { label: "Resolvido (Concluído)", count: stats.statusCounts.Resolvido, color: "#16a34a" }
    ];

    const commBars = stats.topComms.map(([label, count], idx) => ({
      label,
      count,
      color: ["#e67e22", "#2563eb", "#16a34a", "#7c3aed"][idx % 4]
    }));

    let weatherChartSvg = '<div class="empty-note">Sem dados pluviométricos disponíveis no momento.</div>';
    if (weather && weather.times.length) {
      const items = weather.times.map((iso, idx) => {
        const parts = String(iso).split("-");
        const lbl = parts.length === 3 ? `${parts[2]}/${parts[1]}` : iso;
        const isForecast = idx >= weather.splitIdx;
        const mm = Number(weather.dailyRain[idx] || 0);
        return {
          label: lbl,
          subLabel: isForecast ? "Prev." : "Real",
          value: Number(mm.toFixed(1)),
          displayValue: mm.toFixed(1),
          color: isForecast ? "#e67e22" : "#2563eb"
        };
      });
      weatherChartSvg = svgBarChart(items, { width: 640, height: 155, unit: "mm", highlightMax: false });
    }

    const emitDateStr = new Date().toLocaleString("pt-BR");
    const docCode = `RR-BOL-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${scopeId.slice(0, 4).toUpperCase()}`;
    const logoUrl = new URL("./logo-rederisco.png", window.location.href).href;

    const priorityRowsHtml = stats.priorityTop10.length
      ? stats.priorityTop10
          .map(
            (p, idx) => `
              <tr>
                <td><strong>#${idx + 1}</strong></td>
                <td>${esc(p._communityName)}</td>
                <td><strong>${esc(p.endereco || p._id)}</strong><div class="td-sub">${esc((p.descricao || p.problema_principal || p.apontamento || "").slice(0, 110))}</div></td>
                <td>${esc(normalizeCat(p._category))}</td>
                <td style="text-align:center;"><strong>✓ ${p._confirmacoes || 0}</strong></td>
                <td><span class="st-chip st-${normText(p._status)}">${esc(p._status)}</span></td>
              </tr>
            `
          )
          .join("")
      : '<tr><td colspan="6" style="text-align:center;color:#64748b;">Nenhuma ocorrência encontrada para os filtros selecionados.</td></tr>';

    const html = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <title>${esc(title)} — ${esc(scopeLabel)}</title>
  <style>
    @page { size: A4; margin: 12mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      background: #e2e8f0;
      color: #0f172a;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .print-toolbar {
      position: sticky;
      top: 0;
      z-index: 50;
      background: #0f172a;
      color: #ffffff;
      padding: 10px 20px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      box-shadow: 0 4px 16px rgba(15, 23, 42, 0.25);
    }
    .print-toolbar button {
      border: none;
      border-radius: 9px;
      padding: 9px 16px;
      font-weight: 700;
      font-size: 0.85rem;
      cursor: pointer;
    }
    .btn-print { background: #e67e22; color: #fff; }
    .btn-close { background: rgba(255,255,255,0.14); color: #fff; }
    .sheet {
      width: 210mm;
      max-width: calc(100% - 20px);
      margin: 16px auto 32px;
      background: #ffffff;
      padding: 14mm 15mm;
      box-shadow: 0 12px 40px rgba(15, 23, 42, 0.16);
      border-radius: 8px;
    }
    .bol-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 14px;
      padding-bottom: 12px;
      border-bottom: 3px solid #e67e22;
      margin-bottom: 14px;
    }
    .bol-brand { display: flex; align-items: center; gap: 12px; }
    .bol-logo { width: 52px; height: 52px; object-fit: contain; }
    .bol-kicker { font-size: 0.68rem; font-weight: 800; text-transform: uppercase; letter-spacing: 0.08em; color: #c2410c; }
    .bol-header h1 { margin: 2px 0; font-size: 1.32rem; color: #0f172a; line-height: 1.15; }
    .bol-sub { margin: 0; font-size: 0.8rem; color: #475569; font-weight: 600; }
    .bol-meta { text-align: right; font-size: 0.72rem; color: #475569; line-height: 1.45; }
    .bol-meta strong { color: #0f172a; }

    .ai-box {
      background: linear-gradient(135deg, #fff7ed 0%, #f8fafc 100%);
      border: 1px solid #fed7aa;
      border-left: 5px solid #e67e22;
      border-radius: 10px;
      padding: 13px 15px;
      margin-bottom: 14px;
    }
    .ai-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 8px;
    }
    .ai-title { font-size: 0.84rem; font-weight: 800; text-transform: uppercase; letter-spacing: 0.04em; color: #9a3412; }
    .crit-pill {
      padding: 3px 10px;
      border-radius: 999px;
      font-size: 0.72rem;
      font-weight: 800;
      border: 1px solid currentColor;
    }
    .ai-box p { margin: 0 0 7px; font-size: 0.82rem; line-height: 1.5; color: #1e293b; }
    .ai-recs { margin: 8px 0 0; padding-left: 18px; font-size: 0.79rem; line-height: 1.48; color: #334155; }
    .ai-recs li { margin-bottom: 4px; }

    .kpi-strip {
      display: grid;
      grid-template-columns: repeat(6, 1fr);
      gap: 8px;
      margin-bottom: 14px;
    }
    .kpi-item {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 8px 6px;
      text-align: center;
    }
    .kpi-item strong { display: block; font-size: 1.15rem; color: #0f172a; line-height: 1.15; }
    .kpi-item span { display: block; font-size: 0.65rem; color: #64748b; font-weight: 700; margin-top: 3px; text-transform: uppercase; }

    .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 12px; }
    .card {
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      padding: 11px 13px;
      background: #ffffff;
      break-inside: avoid;
    }
    .card h3 {
      margin: 0 0 8px;
      font-size: 0.78rem;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: #334155;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .card-note { font-size: 0.74rem; color: #475569; line-height: 1.45; margin: 6px 0 0; }
    .empty-note { font-size: 0.76rem; color: #94a3b8; padding: 14px; text-align: center; }

    .donut-wrap { display: flex; align-items: center; gap: 12px; }
    .donut-legend { list-style: none; margin: 0; padding: 0; flex: 1; display: flex; flex-direction: column; gap: 5px; font-size: 0.72rem; }
    .donut-legend li { display: flex; align-items: center; gap: 6px; }
    .donut-legend .leg-txt { flex: 1; color: #334155; }
    .swatch { width: 9px; height: 9px; border-radius: 3px; flex-shrink: 0; }

    .hbar-row { margin-bottom: 7px; }
    .hbar-row:last-child { margin-bottom: 0; }
    .hbar-meta { display: flex; justify-content: space-between; font-size: 0.73rem; margin-bottom: 3px; color: #334155; }
    .hbar-track { height: 7px; background: #e2e8f0; border-radius: 999px; overflow: hidden; }
    .hbar-fill { height: 100%; border-radius: 999px; }

    .climate-card {
      border: 1px solid #bae6fd;
      background: linear-gradient(180deg, #f0f9ff 0%, #ffffff 42%);
      margin-bottom: 12px;
    }
    .climate-kpis {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
      margin-bottom: 8px;
    }
    .climate-kpi { background: #ffffff; border: 1px solid #e0f2fe; border-radius: 7px; padding: 6px 8px; text-align: center; }
    .climate-kpi strong { display: block; font-size: 0.95rem; color: #0369a1; }
    .climate-kpi span { font-size: 0.65rem; color: #64748b; font-weight: 700; }

    table { width: 100%; border-collapse: collapse; font-size: 0.73rem; }
    th { background: #f1f5f9; color: #334155; text-align: left; padding: 6px 7px; font-size: 0.67rem; text-transform: uppercase; border-bottom: 1px solid #cbd5e1; }
    td { padding: 6px 7px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
    .td-sub { font-size: 0.67rem; color: #64748b; margin-top: 2px; }
    .st-chip { display: inline-block; padding: 2px 7px; border-radius: 999px; font-size: 0.66rem; font-weight: 700; }
    .st-registrado { background: #f1f5f9; color: #475569; }
    .st-confirmado { background: #dbeafe; color: #1d4ed8; }
    .st-encaminhado { background: #fef3c7; color: #b45309; }
    .st-resolvido { background: #dcfce7; color: #15803d; }

    .bol-footer {
      margin-top: 14px;
      padding-top: 8px;
      border-top: 1px solid #cbd5e1;
      display: flex;
      justify-content: space-between;
      font-size: 0.68rem;
      color: #64748b;
    }

    @media print {
      body { background: #ffffff; }
      .print-toolbar { display: none !important; }
      .sheet { width: auto; max-width: none; margin: 0; padding: 0; box-shadow: none; border-radius: 0; }
    }
  </style>
</head>
<body>
  <div class="print-toolbar">
    <div><strong>Prévia do Boletim Técnico-Territorial</strong> &bull; ${esc(scopeLabel)}</div>
    <div style="display:flex;gap:8px;">
      <button type="button" class="btn-print" onclick="window.print()">Imprimir / Salvar em PDF</button>
      <button type="button" class="btn-close" onclick="window.close()">Fechar</button>
    </div>
  </div>

  <article class="sheet">
    <header class="bol-header">
      <div class="bol-brand">
        <img src="${esc(logoUrl)}" alt="RedeRisco" class="bol-logo" />
        <div>
          <div class="bol-kicker">RedeRisco • Conectar para Prevenir • ${esc(author)}</div>
          <h1>${esc(title)}</h1>
          <p class="bol-sub">Recorte: ${esc(scopeLabel)} ${periodDays > 0 ? `• Últimos ${periodDays} dias` : "• Base Consolidada"}</p>
        </div>
      </div>
      <div class="bol-meta">
        <div><strong>Código:</strong> ${esc(docCode)}</div>
        <div><strong>Emissão:</strong> ${esc(emitDateStr)}</div>
        <div><strong>Amostra:</strong> ${stats.total} ocorrência(s)</div>
      </div>
    </header>

    <!-- 1. DIAGNÓSTICO TERRITORIAL INCISIVO (IA ANALÍTICA) -->
    <section class="ai-box">
      <div class="ai-head">
        <span class="ai-title">1. Diagnóstico Territorial Inteligente (Síntese Analítica)</span>
        <span class="crit-pill" style="color:${stats.critTier.color};background:${stats.critTier.bg}">
          Criticidade ${esc(stats.critTier.label)} (${stats.criticalityIndex}/100)
        </span>
      </div>
      <p>
        O recorte <strong>${esc(scopeLabel)}</strong> reúne <strong>${stats.total} registros participativos</strong>, com <strong>${stats.gpsPct}% georreferenciados</strong> (${stats.validGps} validados e ${stats.manualGps} em revisão manual). A pressão territorial é liderada por <strong>${esc(stats.mainCat)}</strong>${esc(stats.secondCat)}, sendo <strong>${stats.highSevCount} registros (${stats.highSevPct}%)</strong> classificados em alta severidade (inundação severa, encosta/deslizamento ou risco muito alto).
      </p>
      <p>
        ${stats.hotspotsText} Quanto à governança do ciclo, <strong>${stats.resolvedPct}%</strong> já avançaram para <em>Encaminhado/Resolvido</em>, enquanto <strong>${stats.backlogPct}%</strong> permanecem na triagem inicial (<em>Registrado</em>).
      </p>
      <ul class="ai-recs">
        ${stats.recommendations.map((r) => `<li>${r}</li>`).join("")}
      </ul>
    </section>

    <!-- 2. INDICADORES EXECUTIVOS -->
    <section class="kpi-strip">
      <div class="kpi-item"><strong>${stats.total}</strong><span>Ocorrências</span></div>
      <div class="kpi-item"><strong style="color:#15803d">${stats.gpsPct}%</strong><span>GPS Validado</span></div>
      <div class="kpi-item"><strong style="color:#b45309">${stats.manualGps}</strong><span>Rev. Manual</span></div>
      <div class="kpi-item"><strong style="color:#dc2626">${stats.highSevCount}</strong><span>Alta Gravidade</span></div>
      <div class="kpi-item"><strong style="color:#2563eb">${stats.resolvedPct}%</strong><span>Ciclo Avançado</span></div>
      <div class="kpi-item"><strong style="color:#7c3aed">✓ ${stats.totalConfirmations}</strong><span>Confirmações</span></div>
    </section>

    <!-- 3. FLUXO DE PONTOS & HORÁRIOS DE ENTRADA -->
    <section class="grid-2">
      <div class="card">
        <h3><span>2. Fluxo de Entrada de Pontos</span><small style="color:#64748b;font-weight:600;">Série Temporal</small></h3>
        ${svgBarChart(stats.flowSeries, { width: 320, height: 150, barColor: "#2563eb" })}
      </div>
      <div class="card">
        <h3><span>3. Horários de Entrada de Dados</span><small style="color:#64748b;font-weight:600;">Por Turno</small></h3>
        ${svgBarChart(stats.shiftsArr, { width: 320, height: 150, highlightMax: false })}
        <p class="card-note">${stats.flowText}</p>
      </div>
    </section>

    <!-- 4. COMPOSIÇÃO TEMÁTICA & CICLO DE GESTÃO -->
    <section class="grid-2">
      <div class="card">
        <h3><span>4. Composição por Categoria</span></h3>
        ${svgDonutChart(donutSlices, stats.total)}
      </div>
      <div class="card">
        <h3><span>5. ${scopeId === "all" ? "Distribuição por Território & Ciclo" : "Funil do Status do Ciclo"}</span></h3>
        ${horizontalBarsHtml(statusBars, stats.total)}
        ${scopeId === "all" && commBars.length > 1 ? `<div style="margin-top:10px;padding-top:8px;border-top:1px solid #e2e8f0;">${horizontalBarsHtml(commBars, stats.total)}</div>` : ""}
      </div>
    </section>

    <!-- 5. CRUZAMENTO HIDROMETEOROLÓGICO (CLIMA x TERRITÓRIO) -->
    <section class="card climate-card">
      <h3>
        <span>6. Cruzamento Clima × Território (Open-Meteo ao vivo)</span>
        <span class="crit-pill" style="color:${stats.climateStatusBadge.color};background:${stats.climateStatusBadge.bg}">
          ${esc(stats.climateStatusBadge.label)}
        </span>
      </h3>
      ${
        weather
          ? `<div class="climate-kpis">
              <div class="climate-kpi"><strong>${weather.past7Total.toFixed(1)} mm</strong><span>Chuva 7d Passados</span></div>
              <div class="climate-kpi"><strong style="color:#c2410c">${weather.next3Total.toFixed(1)} mm</strong><span>Previsão Próx. 3 Dias</span></div>
              <div class="climate-kpi"><strong>${weather.avgTemp.toFixed(1)}°C • ${Math.round(weather.avgHum)}%</strong><span>Temp. / Umidade Agora</span></div>
              <div class="climate-kpi"><strong style="color:#dc2626">${stats.hydroSlopeCount} (${stats.hydroPct}%)</strong><span>Pontos Hídricos/Encosta</span></div>
            </div>`
          : ""
      }
      ${weatherChartSvg}
      <p class="card-note">${stats.climateCrossText}</p>
    </section>

    <!-- 6. TABELA DE PONTOS PRIORITÁRIOS -->
    <section class="card">
      <h3><span>7. Top 10 Pontos Prioritários (Gravidade + Validação Comunitária)</span></h3>
      <table>
        <thead>
          <tr>
            <th>#</th>
            <th>Território</th>
            <th>Logradouro / Relato</th>
            <th>Categoria</th>
            <th style="text-align:center;">Conf.</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>${priorityRowsHtml}</tbody>
      </table>
    </section>

    <footer class="bol-footer">
      <span>RedeRisco • Plataforma de Mapeamento Participativo e Governança de Riscos (${esc(author)})</span>
      <span>Documento técnico gerado automaticamente • ${esc(docCode)}</span>
    </footer>
  </article>
</body>
</html>`;

    // Abre prévia editorial em tela cheia dentro do próprio Dashboard (zero bloqueio de pop-up!)
    let overlay = document.getElementById("boletim-fullscreen-overlay");
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.id = "boletim-fullscreen-overlay";
      overlay.style.cssText =
        "position:fixed;inset:0;z-index:2500;background:#0f172a;display:flex;flex-direction:column;";
      overlay.innerHTML =
        '<div style="padding:10px 18px;background:#0f172a;border-bottom:1px solid rgba(148,163,184,0.25);display:flex;align-items:center;justify-content:space-between;gap:12px;color:#fff;">' +
        '<div><strong id="bol-preview-head-title" style="font-size:0.95rem;">Boletim Técnico-Territorial</strong></div>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
        '<button id="btn-bol-iframe-print" type="button" class="btn btn-primary">Imprimir / Salvar em PDF</button>' +
        '<button id="btn-bol-download-html" type="button" class="btn btn-outline">Baixar HTML</button>' +
        '<button id="btn-bol-iframe-close" type="button" class="btn btn-ghost">Fechar &times;</button>' +
        "</div></div>" +
        '<iframe id="bol-preview-iframe" style="flex:1;width:100%;border:none;background:#e2e8f0;" title="Prévia do Boletim Técnico-Territorial"></iframe>';
      document.body.appendChild(overlay);
      overlay.querySelector("#btn-bol-iframe-close").addEventListener("click", () => {
        overlay.classList.add("hidden");
      });
    }

    const cleanDocHtml = html.replace(/<div class="print-toolbar">[\s\S]*?<\/div>\s*<\/div>/, "");
    const headTitle = overlay.querySelector("#bol-preview-head-title");
    if (headTitle) headTitle.textContent = `${title} • ${scopeLabel}`;
    overlay.classList.remove("hidden");

    const iframe = overlay.querySelector("#bol-preview-iframe");
    iframe.srcdoc = cleanDocHtml;

    const printBtn = overlay.querySelector("#btn-bol-iframe-print");
    printBtn.onclick = () => {
      try {
        iframe.contentWindow.focus();
        iframe.contentWindow.print();
      } catch (_) {
        window.print();
      }
    };

    const dlBtn = overlay.querySelector("#btn-bol-download-html");
    dlBtn.onclick = () => {
      const blob = new Blob([cleanDocHtml], { type: "text/html;charset=utf-8" });
      const u = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = u;
      a.download = `${docCode.toLowerCase()}.html`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(u);
    };
  }

  root.BoletimEngine = {
    generateAndOpenBoletim
  };
})(window);
