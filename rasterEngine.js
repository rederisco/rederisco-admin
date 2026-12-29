/**
 * RedeRisco — Motor GIS de Leitura e Classificação de Raster no Navegador
 * Suporta GeoTIFF (.tif/.tiff) em WGS84 (EPSG:4326), SIRGAS 2000 / UTM 25S (EPSG:31985),
 * WGS84 / UTM 25S (EPSG:32725) e Web Mercator (EPSG:3857), além de imagens PNG/JPG/WebP.
 * Classificação estilo QGIS: Intervalos Iguais, Quantis, Gradiente Contínuo e Quebras Manuais.
 */
(function (root) {
  const PALETTES = {
    risco: {
      name: "Risco / Suscetibilidade (Verde → Vermelho)",
      colors: ["#16a34a", "#84cc16", "#facc15", "#f97316", "#dc2626", "#7f1d1d"],
      defaultLabels: ["Muito Baixa", "Baixa", "Moderada", "Alta", "Muito Alta", "Crítica"]
    },
    hipsometria: {
      name: "Elevação / MDT (Hipsometria)",
      colors: ["#14532d", "#22c55e", "#bef264", "#facc15", "#b45309", "#f8fafc"],
      defaultLabels: ["Muito Baixa", "Baixa", "Média-Baixa", "Média-Alta", "Alta", "Topo"]
    },
    agua: {
      name: "Água / Inundação (Azul)",
      colors: ["#e0f2fe", "#7dd3fc", "#38bdf8", "#0284c7", "#1d4ed8", "#1e3a8a"],
      defaultLabels: ["Lâmina Mínima", "Baixa", "Moderada", "Elevada", "Alta", "Extrema"]
    },
    ndvi: {
      name: "Vegetação / NDVI (Marrom → Verde)",
      colors: ["#92400e", "#d97706", "#fde047", "#84cc16", "#22c55e", "#14532d"],
      defaultLabels: ["Solo Exposto / Urbano", "Vegetação Rala", "Esparsa", "Moderada", "Densa", "Muito Densa"]
    },
    termal: {
      name: "Temperatura / Calor (Azul → Vermelho)",
      colors: ["#2563eb", "#06b6d4", "#a3e635", "#facc15", "#f97316", "#dc2626"],
      defaultLabels: ["Amena", "Suave", "Moderada", "Quente", "Muito Quente", "Extrema"]
    },
    cinza: {
      name: "Escala de Cinza (Preto → Branco)",
      colors: ["#111827", "#374151", "#6b7280", "#9ca3af", "#d1d5db", "#f9fafb"],
      defaultLabels: ["Classe 1", "Classe 2", "Classe 3", "Classe 4", "Classe 5", "Classe 6"]
    }
  };

  function hexToRgb(hex) {
    const clean = String(hex || "#e67e22").replace("#", "");
    const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
    const n = parseInt(full, 16);
    if (!Number.isFinite(n)) return [230, 126, 34];
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function rgbToHex(r, g, b) {
    return (
      "#" +
      [r, g, b]
        .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0"))
        .join("")
    );
  }

  function samplePalette(paletteId, count, invert) {
    const pal = PALETTES[paletteId] || PALETTES.risco;
    const base = invert ? pal.colors.slice().reverse() : pal.colors.slice();
    if (count <= 1) return [base[0]];
    const out = [];
    for (let i = 0; i < count; i++) {
      const t = i / (count - 1);
      const pos = t * (base.length - 1);
      const lo = Math.floor(pos);
      const hi = Math.min(base.length - 1, Math.ceil(pos));
      const frac = pos - lo;
      const c1 = hexToRgb(base[lo]);
      const c2 = hexToRgb(base[hi]);
      out.push(
        rgbToHex(
          c1[0] + (c2[0] - c1[0]) * frac,
          c1[1] + (c2[1] - c1[1]) * frac,
          c1[2] + (c2[2] - c1[2]) * frac
        )
      );
    }
    return out;
  }

  // Conversão exata UTM (Zona 25 Sul — SIRGAS 2000 EPSG:31985 / WGS84 EPSG:32725) -> WGS84 Lat/Lng
  function utmToLatLng(easting, northing, zoneNumber, isSouth) {
    const a = 6378137.0;
    const f = 1 / 298.257223563;
    const e2 = 2 * f - f * f;
    const ePrime2 = e2 / (1 - e2);
    const k0 = 0.9996;

    const x = easting - 500000.0;
    const y = isSouth ? northing - 10000000.0 : northing;
    const M = y / k0;
    const mu = M / (a * (1 - e2 / 4 - (3 * e2 * e2) / 64 - (5 * e2 * e2 * e2) / 256));
    const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));

    const phi1 =
      mu +
      ((3 * e1) / 2 - (27 * Math.pow(e1, 3)) / 32) * Math.sin(2 * mu) +
      ((21 * e1 * e1) / 16 - (55 * Math.pow(e1, 4)) / 32) * Math.sin(4 * mu) +
      ((151 * Math.pow(e1, 3)) / 96) * Math.sin(6 * mu) +
      ((1097 * Math.pow(e1, 4)) / 512) * Math.sin(8 * mu);

    const sinPhi = Math.sin(phi1);
    const cosPhi = Math.cos(phi1);
    const tanPhi = Math.tan(phi1);

    const N1 = a / Math.sqrt(1 - e2 * sinPhi * sinPhi);
    const T1 = tanPhi * tanPhi;
    const C1 = ePrime2 * cosPhi * cosPhi;
    const R1 = (a * (1 - e2)) / Math.pow(1 - e2 * sinPhi * sinPhi, 1.5);
    const D = x / (N1 * k0);

    const latRad =
      phi1 -
      ((N1 * tanPhi) / R1) *
        ((D * D) / 2 -
          ((5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * ePrime2) * Math.pow(D, 4)) / 24 +
          ((61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * ePrime2 - 3 * C1 * C1) * Math.pow(D, 6)) / 720);

    const lonOriginRad = (((zoneNumber - 1) * 6 - 180 + 3) * Math.PI) / 180;
    const lonRad =
      lonOriginRad +
      (D -
        ((1 + 2 * T1 + C1) * Math.pow(D, 3)) / 6 +
        ((5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * ePrime2 + 24 * T1 * T1) * Math.pow(D, 5)) / 120) /
        cosPhi;

    return [(latRad * 180) / Math.PI, (lonRad * 180) / Math.PI];
  }

  function webMercatorToLatLng(x, y) {
    const R = 6378137.0;
    const lng = ((x / R) * 180) / Math.PI;
    const lat = ((2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * 180) / Math.PI;
    return [lat, lng];
  }

  function convertGeoTiffBboxToWgs84(bbox, geoKeys) {
    const [minX, minY, maxX, maxY] = bbox;
    const epsg = Number(geoKeys?.ProjectedCSTypeGeoKey || 0);

    // Já está em graus geográficos (WGS84 / SIRGAS 2000 EPSG:4326 ou 4674)
    if (Math.abs(minX) <= 180 && Math.abs(maxX) <= 180 && Math.abs(minY) <= 90 && Math.abs(maxY) <= 90) {
      return {
        crs: "WGS84 / SIRGAS 2000 (Graus)",
        bounds: [
          [minY, minX],
          [maxY, maxX]
        ]
      };
    }

    // Web Mercator (EPSG:3857)
    if (epsg === 3857 || (Math.abs(minX) > 1000000 && Math.abs(minY) < 20000000 && minY < 0)) {
      const sw = webMercatorToLatLng(minX, minY);
      const ne = webMercatorToLatLng(maxX, maxY);
      return { crs: "Web Mercator (EPSG:3857 → WGS84)", bounds: [sw, ne] };
    }

    // UTM Zona 25S (SIRGAS 2000 EPSG:31985 / WGS84 EPSG:32725 — padrão Recife / Jaboatão / PE)
    let zone = 25;
    let isSouth = true;
    if (epsg >= 31978 && epsg <= 31985) {
      zone = epsg - 31960;
      isSouth = true;
    } else if (epsg >= 32701 && epsg <= 32760) {
      zone = epsg - 32700;
      isSouth = true;
    } else if (epsg >= 32601 && epsg <= 32660) {
      zone = epsg - 32600;
      isSouth = false;
    }

    const sw = utmToLatLng(minX, minY, zone, isSouth);
    const ne = utmToLatLng(maxX, maxY, zone, isSouth);
    return {
      crs: `UTM ${zone}${isSouth ? "S" : "N"} (EPSG:${epsg || 31985} → WGS84)`,
      bounds: [sw, ne]
    };
  }

  function isNoDataValue(v, noDataVal) {
    if (!Number.isFinite(v)) return true;
    if (noDataVal !== null && noDataVal !== undefined && Math.abs(v - noDataVal) < 1e-6) return true;
    if (v <= -1e20 || v >= 1e20 || v === -9999 || v === -32768) return true;
    return false;
  }

  async function parseGeoTiffFile(file) {
    if (typeof window.GeoTIFF === "undefined") {
      throw new Error("Biblioteca GeoTIFF ainda carregando. Aguarde 2 segundos e tente novamente.");
    }
    const buf = await file.arrayBuffer();
    const tiff = await window.GeoTIFF.fromArrayBuffer(buf);
    const image = await tiff.getImage();
    const rawW = image.getWidth();
    const rawH = image.getHeight();
    const samplesPerPixel = image.getSamplesPerPixel();
    const noData = image.getGDALNoData();
    const geoKeys = image.getGeoKeys ? image.getGeoKeys() : {};

    // Downsample seguro para manter a interface ultra fluida (máx 900 px no maior lado)
    const maxDim = 900;
    const scale = Math.min(1, maxDim / Math.max(rawW, rawH));
    const width = Math.max(1, Math.round(rawW * scale));
    const height = Math.max(1, Math.round(rawH * scale));

    const rasters = await image.readRasters({ width, height, resampleMethod: "nearest" });
    const band0 = rasters[0];

    let crsInfo = { crs: "Manual (sem georreferência)", bounds: null };
    try {
      const bbox = image.getBoundingBox();
      if (bbox && bbox.every((n) => Number.isFinite(n))) {
        crsInfo = convertGeoTiffBboxToWgs84(bbox, geoKeys);
      }
    } catch (_) {}

    // Se tiver >= 3 bandas e parecer RGB, ainda extrai luminância como banda classificável + preserva RGB original
    const isRgb = samplesPerPixel >= 3 && rasters.length >= 3;
    const values = new Float32Array(width * height);
    const sampleForQuantiles = [];
    const stride = Math.max(1, Math.floor((width * height) / 40000));
    let min = Infinity;
    let max = -Infinity;
    let validCount = 0;

    for (let i = 0; i < width * height; i++) {
      let v = band0[i];
      if (isRgb) {
        const r = rasters[0][i];
        const g = rasters[1][i];
        const b = rasters[2][i];
        if (r === 0 && g === 0 && b === 0 && noData === 0) {
          values[i] = NaN;
          continue;
        }
        v = 0.299 * r + 0.587 * g + 0.114 * b;
      }
      if (isNoDataValue(v, noData)) {
        values[i] = NaN;
        continue;
      }
      values[i] = v;
      validCount++;
      if (v < min) min = v;
      if (v > max) max = v;
      if (i % stride === 0) sampleForQuantiles.push(v);
    }

    sampleForQuantiles.sort((a, b) => a - b);
    if (!Number.isFinite(min) || !Number.isFinite(max)) {
      min = 0;
      max = 1;
    }

    return {
      sourceType: "geotiff",
      fileName: file.name,
      width,
      height,
      origWidth: rawW,
      origHeight: rawH,
      samplesPerPixel,
      isRgb,
      rgbBands: isRgb ? [rasters[0], rasters[1], rasters[2], rasters[3] || null] : null,
      values,
      min,
      max,
      validCount,
      sortedSample: sampleForQuantiles,
      crs: crsInfo.crs,
      bounds: crsInfo.bounds
    };
  }

  async function parseImageRasterFile(file, fallbackBounds) {
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });

    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = dataUrl;
    });

    const maxDim = 900;
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0, width, height);
    const imgData = ctx.getImageData(0, 0, width, height).data;

    const values = new Float32Array(width * height);
    const rArr = new Uint8Array(width * height);
    const gArr = new Uint8Array(width * height);
    const bArr = new Uint8Array(width * height);
    const aArr = new Uint8Array(width * height);
    const sampleForQuantiles = [];
    const stride = Math.max(1, Math.floor((width * height) / 30000));

    let min = Infinity;
    let max = -Infinity;
    let validCount = 0;

    for (let i = 0; i < width * height; i++) {
      const idx = i * 4;
      const r = imgData[idx];
      const g = imgData[idx + 1];
      const b = imgData[idx + 2];
      const a = imgData[idx + 3];
      rArr[i] = r;
      gArr[i] = g;
      bArr[i] = b;
      aArr[i] = a;
      if (a < 10) {
        values[i] = NaN;
        continue;
      }
      const lum = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
      values[i] = lum;
      validCount++;
      if (lum < min) min = lum;
      if (lum > max) max = lum;
      if (i % stride === 0) sampleForQuantiles.push(lum);
    }

    sampleForQuantiles.sort((a, b) => a - b);
    return {
      sourceType: "image",
      fileName: file.name,
      width,
      height,
      origWidth: img.width,
      origHeight: img.height,
      samplesPerPixel: 4,
      isRgb: true,
      rgbBands: [rArr, gArr, bArr, aArr],
      values,
      min: Number.isFinite(min) ? min : 0,
      max: Number.isFinite(max) ? max : 255,
      validCount,
      sortedSample: sampleForQuantiles,
      crs: "Imagem georreferenciada por Bounding Box",
      bounds: fallbackBounds || [
        [-8.145, -34.995],
        [-8.095, -34.94]
      ]
    };
  }

  function formatNum(v) {
    if (!Number.isFinite(v)) return "0";
    if (Math.abs(v) >= 100) return v.toFixed(0);
    if (Math.abs(v) >= 10) return v.toFixed(1);
    return v.toFixed(2);
  }

  function buildClasses(rasterObj, { method = "equal", numClasses = 5, paletteId = "risco", invert = false } = {}) {
    const n = Math.max(2, Math.min(7, Number(numClasses) || 5));
    const min = rasterObj.min;
    const max = rasterObj.max;
    const colors = samplePalette(paletteId, n, invert);
    const pal = PALETTES[paletteId] || PALETTES.risco;
    const breaks = [min];

    if (method === "quantile" && rasterObj.sortedSample && rasterObj.sortedSample.length > n) {
      const arr = rasterObj.sortedSample;
      for (let i = 1; i < n; i++) {
        const idx = Math.min(arr.length - 1, Math.floor((i / n) * arr.length));
        breaks.push(arr[idx]);
      }
      breaks.push(max);
    } else {
      const span = max > min ? max - min : 1;
      for (let i = 1; i < n; i++) {
        breaks.push(min + (span * i) / n);
      }
      breaks.push(max);
    }

    const classes = [];
    for (let i = 0; i < n; i++) {
      const lo = breaks[i];
      const hi = breaks[i + 1];
      const labelIdx = Math.min(pal.defaultLabels.length - 1, Math.round((i / Math.max(1, n - 1)) * (pal.defaultLabels.length - 1)));
      const suggestedName = pal.defaultLabels[labelIdx] || `Classe ${i + 1}`;
      classes.push({
        min: Number(lo.toFixed(4)),
        max: Number(hi.toFixed(4)),
        color: colors[i],
        label: `${suggestedName} (${formatNum(lo)} – ${formatNum(hi)})`
      });
    }
    return classes;
  }

  function renderRasterToDataUrl(rasterObj, classes, mode) {
    const { width, height, values } = rasterObj;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    const imgData = ctx.createImageData(width, height);
    const out = imgData.data;

    // Modo original RGB (para ortofotos/PNGs que o usuário quer manter sem reclassificar)
    if (mode === "original_rgb" && rasterObj.isRgb && rasterObj.rgbBands) {
      const [rB, gB, bB, aB] = rasterObj.rgbBands;
      for (let i = 0; i < width * height; i++) {
        const p = i * 4;
        if (Number.isNaN(values[i])) {
          out[p + 3] = 0;
          continue;
        }
        out[p] = rB[i];
        out[p + 1] = gB[i];
        out[p + 2] = bB[i];
        out[p + 3] = aB ? aB[i] : 255;
      }
      ctx.putImageData(imgData, 0, 0);
      return canvas.toDataURL("image/png");
    }

    const rgbClasses = classes.map((c) => ({
      min: Number(c.min),
      max: Number(c.max),
      rgb: hexToRgb(c.color)
    }));

    const minVal = rasterObj.min;
    const maxVal = rasterObj.max > rasterObj.min ? rasterObj.max : rasterObj.min + 1;
    const span = maxVal - minVal;

    for (let i = 0; i < width * height; i++) {
      const v = values[i];
      const p = i * 4;
      if (Number.isNaN(v)) {
        out[p + 3] = 0;
        continue;
      }

      if (mode === "continuous" && rgbClasses.length >= 2) {
        const t = Math.max(0, Math.min(1, (v - minVal) / span));
        const pos = t * (rgbClasses.length - 1);
        const lo = Math.floor(pos);
        const hi = Math.min(rgbClasses.length - 1, Math.ceil(pos));
        const frac = pos - lo;
        const c1 = rgbClasses[lo].rgb;
        const c2 = rgbClasses[hi].rgb;
        out[p] = Math.round(c1[0] + (c2[0] - c1[0]) * frac);
        out[p + 1] = Math.round(c1[1] + (c2[1] - c1[1]) * frac);
        out[p + 2] = Math.round(c1[2] + (c2[2] - c1[2]) * frac);
        out[p + 3] = 255;
      } else {
        let chosen = rgbClasses[rgbClasses.length - 1];
        for (let k = 0; k < rgbClasses.length; k++) {
          if (v <= rgbClasses[k].max || k === rgbClasses.length - 1) {
            chosen = rgbClasses[k];
            break;
          }
        }
        out[p] = chosen.rgb[0];
        out[p + 1] = chosen.rgb[1];
        out[p + 2] = chosen.rgb[2];
        out[p + 3] = 255;
      }
    }

    ctx.putImageData(imgData, 0, 0);
    return canvas.toDataURL("image/png");
  }

  root.RasterEngine = {
    PALETTES,
    parseGeoTiffFile,
    parseImageRasterFile,
    buildClasses,
    renderRasterToDataUrl,
    formatNum
  };
})(window);
