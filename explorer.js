/**
 * explorer.js
 * - GitHub Pages 상대 경로 자동 해석 및 다중 폴백 로더
 * - 대/중/소/기본부문 JSON 및 로컬 엑셀(.xlsx) 파서
 * - 시트(s00~s11)별 정확한 명칭 및 단위(백만 원, 계수, 지수) 매핑
 */

const SHEET_METADATA = {
  s00: { title: "총거래표 (생산자가격)", unit: "백만 원", type: "matrix" },
  s01: { title: "국산거래표 (생산자가격)", unit: "백만 원", type: "matrix" },
  s02: { title: "수입거래표", unit: "백만 원", type: "matrix" },
  s03: { title: "총투입계수표", unit: "무차원 계수 (산출액 1단위당 투입액)", type: "coeff" },
  s04: { title: "국산투입계수표", unit: "무차원 계수 (산출액 1단위당 국산투입액)", type: "coeff" },
  s05: { title: "수입투입계수표", unit: "무차원 계수 (산출액 1단위당 수입투입액)", type: "coeff" },
  s06: { title: "총생산유발계수표 (I-A)⁻¹", unit: "무차원 계수 (최종수요 1단위당 생산유발액)", type: "leontief" },
  s07: { title: "국산생산유발계수표 (I-Aᵈ)⁻¹", unit: "무차원 계수 (국산최종수요 1단위당 생산유발액)", type: "leontief" },
  s08: { title: "부가가치유발계수표", unit: "무차원 계수 (최종수요 1단위당 부가가치유발액)", type: "va_coeff" },
  s09: { title: "수입유발계수표", unit: "무차원 계수 (최종수요 1단위당 수입유발액)", type: "imp_coeff" },
  s10: { title: "영향력계수 및 감응도계수 (총거래 기준)", unit: "지수 (전산업 평균 = 1.000)", type: "index" },
  s11: { title: "영향력계수 및 감응도계수 (국산거래 기준)", unit: "지수 (전산업 평균 = 1.000)", type: "index" }
};

const SCALE_LABELS = {
  large: "통합대분류 (33부문)",
  medium: "통합중분류 (83부문)",
  small: "통합소분류 (165부문)",
  basic: "기본부문 (380부문)"
};

window.IOStore = {
  scale: "medium",
  sourceType: null,
  manifest: null,
  sheets: {},
  sectors: []
};

function resolveDataBaseUrl() {
  const currentUrl = new URL(window.location.href);
  const dirPath = currentUrl.pathname.endsWith("/")
    ? currentUrl.pathname
    : currentUrl.pathname.substring(0, currentUrl.pathname.lastIndexOf("/") + 1);
  return `${currentUrl.origin}${dirPath}data/io/`;
}

async function fetchJsonSafe(url) {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} (${url})`);
  }
  return await res.json();
}

async function loadServerData(scale) {
  const baseUrl = resolveDataBaseUrl();
  const manifestUrl = `${baseUrl}manifest.json`;

  let manifest = null;
  try {
    manifest = await fetchJsonSafe(manifestUrl);
  } catch (err) {
    throw new Error(
      `경로 탐색 실패: [${manifestUrl}]에 접근할 수 없습니다. ` +
      `GitHub 저장소 최상위(Root)에 index.html과 data/io/ 폴더가 위치하는지 확인하세요. (${err.message})`
    );
  }

  const targetSheets = ["s00", "s01", "s02", "s03", "s04", "s05", "s06", "s07", "s08", "s09", "s10", "s11"];
  const loadedSheets = {};

  await Promise.all(
    targetSheets.map(async (sheetId) => {
      const sheetUrl = `${baseUrl}${scale}/${sheetId}.json`;
      try {
        const raw = await fetchJsonSafe(sheetUrl);
        loadedSheets[sheetId] = normalizeSheetJson(raw, sheetId);
      } catch (e) {
        console.warn(`시트 ${sheetId} 생략됨:`, e.message);
      }
    })
  );

  if (Object.keys(loadedSheets).length === 0) {
    throw new Error(`${SCALE_LABELS[scale]}의 JSON 시트 파일을 찾을 수 없습니다. (${baseUrl}${scale}/s00.json)`);
  }

  const baseSheet = loadedSheets.s06 || loadedSheets.s00 || Object.values(loadedSheets)[0];

  window.IOStore = {
    scale,
    sourceType: "server",
    manifest,
    sheets: loadedSheets,
    sectors: baseSheet.sectors
  };

  return window.IOStore;
}

function normalizeSheetJson(raw, sheetId) {
  if (raw && Array.isArray(raw.matrix) && Array.isArray(raw.sectors)) {
    return {
      sheetId,
      meta: SHEET_METADATA[sheetId] || { title: sheetId, unit: "단위 미상" },
      sectors: raw.sectors.map((s, idx) => ({
        code: String(s.code ?? idx + 1).trim(),
        name: String(s.name ?? `부문 ${idx + 1}`).trim()
      })),
      matrix: raw.matrix
    };
  }

  const rowHeaders = raw.row_headers || raw.rows || raw.index || [];
  const dataMatrix = raw.data || raw.values || raw.matrix || [];

  if (Array.isArray(rowHeaders) && Array.isArray(dataMatrix)) {
    const sectors = rowHeaders.map((item, idx) => {
      if (typeof item === "object" && item !== null) {
        return {
          code: String(item.code || item.id || idx + 1).trim(),
          name: String(item.name || item.title || `부문 ${idx + 1}`).trim()
        };
      }
      const str = String(item).trim();
      const match = str.match(/^([A-Z0-9\-]+)\s+(.+)$/i);
      return match
        ? { code: match[1], name: match[2] }
        : { code: String(idx + 1).padStart(2, "0"), name: str };
    });

    return {
      sheetId,
      meta: SHEET_METADATA[sheetId] || { title: sheetId, unit: "단위 미상" },
      sectors,
      matrix: dataMatrix
    };
  }

  if (Array.isArray(raw) && raw.length > 0) {
    const keys = Object.keys(raw[0]);
    const codeKey = keys.find((k) => /code|코드/i.test(k)) || keys[0];
    const nameKey = keys.find((k) => /name|부문|산업/i.test(k)) || keys[1];
    const numKeys = keys.filter((k) => k !== codeKey && k !== nameKey);

    const sectors = raw.map((r, i) => ({
      code: String(r[codeKey] ?? i + 1).trim(),
      name: String(r[nameKey] ?? `부문 ${i + 1}`).trim()
    }));

    const matrix = raw.map((r) => numKeys.map((k) => Number(r[k]) || 0));

    return {
      sheetId,
      meta: SHEET_METADATA[sheetId] || { title: sheetId, unit: "단위 미상" },
      sectors,
      matrix
    };
  }

  throw new Error(`시트(${sheetId})의 JSON 구조를 해석할 수 없습니다.`);
}

async function loadExcelFile(file, scale) {
  const arrayBuffer = await file.arrayBuffer();
  const workbook = XLSX.read(arrayBuffer, { type: "array" });
  const loadedSheets = {};

  workbook.SheetNames.forEach((sheetName, idx) => {
    const ws = workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null });
    if (!rows || rows.length < 5) return;

    let headerRowIdx = rows.findIndex(
      (r) => r && r.some((cell) => typeof cell === "string" && (cell.includes("부문") || cell.includes("코드") || cell.includes("농림")))
    );
    if (headerRowIdx < 0) headerRowIdx = 3;

    const sectors = [];
    const matrix = [];

    for (let i = headerRowIdx + 1; i < rows.length; i++) {
      const r = rows[i];
      if (!r || r.length < 3) continue;
      const code = r[0] !== null ? String(r[0]).trim() : "";
      const name = r[1] !== null ? String(r[1]).trim() : "";
      if (!name || /합계|총계|부가가치계|총투입액/.test(name)) continue;

      const numericVals = r.slice(2).map((v) => (typeof v === "number" ? v : Number(String(v).replace(/,/g, "")) || 0));
      if (numericVals.some((v) => v !== 0)) {
        sectors.push({ code: code || String(sectors.length + 1), name });
        matrix.push(numericVals);
      }
    }

    if (sectors.length > 0) {
      const key = `s${String(idx).padStart(2, "0")}`;
      const guessedUnit = /계수/.test(sheetName)
        ? "무차원 계수"
        : /지수|영향력|감응도/.test(sheetName)
        ? "지수 (평균 = 1.000)"
        : "백만 원";

      loadedSheets[key] = {
        sheetId: key,
        meta: { title: sheetName, unit: guessedUnit },
        sectors,
        matrix
      };
    }
  });

  if (Object.keys(loadedSheets).length === 0) {
    throw new Error("엑셀 파일에서 유효한 투입산출표 행렬을 추출하지 못했습니다.");
  }

  const firstSheet = Object.values(loadedSheets)[0];
  window.IOStore = {
    scale,
    sourceType: "excel",
    manifest: { filename: file.name },
    sheets: loadedSheets,
    sectors: firstSheet.sectors
  };

  return window.IOStore;
}
