(function () {
  "use strict";

  const STORAGE_THEME_KEY = "ml_p1_theme";
  const STORAGE_PROGRESS_KEY = "ml_p1_completed_steps";
  const STORAGE_SARVAM_KEY = "ml_p1_sarvam_key";
  const STORAGE_SARVAM_MODEL = "ml_p1_sarvam_model";
  const STORAGE_SARVAM_ENDPOINT = "ml_p1_sarvam_endpoint";
  const MAX_PREVIEW_ROWS = 5000;
  const MAX_FILE_BYTES_WARN = 10 * 1024 * 1024;
  const PAGE_SIZE = 25;
  const MAX_PREVIEW_ENCODED_COLS = 36;

  const TITANIC_HEADERS = [
    "passengerId", "survived", "pclass", "name", "sex",
    "age", "sibSp", "parch", "ticket", "fare", "cabin", "embarked"
  ];

  const MISSING_TOKENS = new Set(["", "na", "n/a", "null", "nan", "?", "none"]);

  const state = {
    presetId: "curated15",
    customDataset: null,
    columnRoles: {},
    options: {
      numImputer: "median",
      catImputer: "most_frequent",
      scaler: "standard",
      encoder: "onehot",
      testSize: 0.2,
      includeTarget: false,
      colabLoadMode: "upload",
      dropDuplicates: false,
      trimWhitespace: true,
      lowercaseCats: false,
      dropHighMissing: 0,
      dropMissingTarget: true,
      outliers: "none",
      customCleaningNotes: ""
    },
    sarvam: {
      apiKey: "",
      model: "sarvam-105b",
      endpoint: "v2",
      isGenerating: false,
      aiScript: null,
      aiModelUsed: null
    },
    stageIndex: 0,
    splitFilter: "all",
    searchQuery: "",
    leakageMode: false,
    selectedRowIdx: null,
    pageIndex: 0,
    activePartFilter: "all",
    allVivaExpanded: false,
    completedSteps: new Set()
  };

  /* -------------------- Utilities -------------------- */
  function createRng(seed) {
    let a = seed >>> 0;
    return function () {
      let t = (a += 0x6d2b79f5);
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffleWithRng(arr, rng) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatNum(val, decimals) {
    if (val === null || val === undefined || Number.isNaN(val)) return "NaN";
    return Number(val).toFixed(decimals);
  }

  function parseNumericValue(val) {
    if (val === null || val === undefined) return null;
    if (typeof val === "number") return Number.isFinite(val) ? val : null;
    const trimmed = String(val).trim();
    if (MISSING_TOKENS.has(trimmed.toLowerCase())) return null;
    const num = Number(trimmed);
    return Number.isFinite(num) ? num : null;
  }

  function pyStr(val) {
    return JSON.stringify(String(val));
  }

  function pyList(arr) {
    return "[" + arr.map(pyStr).join(", ") + "]";
  }

  function sanitizeBaseFilename(filename) {
    const base = String(filename || "dataset").replace(/\.[^.]+$/, "");
    const clean = base.replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "");
    return clean || "Dataset";
  }

  /* -------------------- RFC-4180 CSV / TSV Parser -------------------- */
  function detectDelimiter(cleanText) {
    const firstLine = cleanText.split(/\r?\n/, 1)[0] || "";
    let inQuotes = false;
    const counts = { ",": 0, ";": 0, "\t": 0 };
    for (let i = 0; i < firstLine.length; i++) {
      const ch = firstLine[i];
      if (ch === '"') inQuotes = !inQuotes;
      else if (!inQuotes && Object.prototype.hasOwnProperty.call(counts, ch)) counts[ch]++;
    }
    let best = ",";
    let bestCount = counts[","];
    for (const sep of [";", "\t"]) {
      if (counts[sep] > bestCount) {
        best = sep;
        bestCount = counts[sep];
      }
    }
    return best;
  }

  function parseCsvText(text) {
    const cleanText = String(text || "").replace(/^\uFEFF/, "");
    if (!cleanText.trim()) {
      throw new Error("The uploaded CSV file is empty.");
    }

    const delimiter = detectDelimiter(cleanText);
    const rows = [];
    let currentRow = [];
    let currentField = "";
    let inQuotes = false;

    for (let i = 0; i < cleanText.length; i++) {
      const ch = cleanText[i];
      const next = cleanText[i + 1];

      if (inQuotes) {
        if (ch === '"' && next === '"') {
          currentField += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          currentField += ch;
        }
      } else {
        if (ch === '"') {
          inQuotes = true;
        } else if (ch === delimiter) {
          currentRow.push(currentField);
          currentField = "";
        } else if (ch === "\r" && next === "\n") {
          currentRow.push(currentField);
          rows.push(currentRow);
          currentRow = [];
          currentField = "";
          i++;
        } else if (ch === "\n" || ch === "\r") {
          currentRow.push(currentField);
          rows.push(currentRow);
          currentRow = [];
          currentField = "";
        } else {
          currentField += ch;
        }
      }
    }

    if (currentField.length > 0 || currentRow.length > 0) {
      currentRow.push(currentField);
      rows.push(currentRow);
    }

    const nonEmptyRows = rows.filter((r) => r.some((cell) => String(cell).trim() !== ""));
    if (nonEmptyRows.length < 2) {
      throw new Error("CSV must contain a header row and at least 1 data row.");
    }

    const rawHeaders = nonEmptyRows[0];
    if (rawHeaders.length < 1) {
      throw new Error("Could not detect any columns in the CSV header row.");
    }

    // Deduplicate or fill blank header names safely
    const seen = new Map();
    const headers = rawHeaders.map((h, idx) => {
      const base = String(h).trim() || `column_${idx + 1}`;
      const count = seen.get(base) || 0;
      seen.set(base, count + 1);
      return count === 0 ? base : `${base}_${count + 1}`;
    });

    const dataRows = nonEmptyRows.slice(1);
    const totalRowCount = dataRows.length;
    const truncatedForPreview = totalRowCount > MAX_PREVIEW_ROWS;
    const previewSlice = truncatedForPreview ? dataRows.slice(0, MAX_PREVIEW_ROWS) : dataRows;

    const parsedObjects = previewSlice.map((cells, rowIdx) => {
      const obj = { _rowIdx: rowIdx + 1 };
      headers.forEach((col, cIdx) => {
        const rawVal = cells[cIdx] !== undefined ? String(cells[cIdx]).trim() : "";
        obj[col] = MISSING_TOKENS.has(rawVal.toLowerCase()) ? null : rawVal;
      });
      return obj;
    });

    return {
      headers,
      rows: parsedObjects,
      totalRowCount,
      truncatedForPreview,
      delimiter
    };
  }

  /* -------------------- Schema Statistics & Auto-Inference -------------------- */
  function computeColumnProfiles(headers, rawRows) {
    return headers.map((col) => {
      let missingCount = 0;
      let numericCount = 0;
      const uniqueVals = new Set();
      const samples = [];

      for (const row of rawRows) {
        const v = row[col];
        if (v === null || v === undefined || v === "") {
          missingCount++;
          continue;
        }
        const str = String(v);
        uniqueVals.add(str);
        if (samples.length < 3 && !samples.includes(str)) {
          samples.push(str);
        }
        if (parseNumericValue(v) !== null) {
          numericCount++;
        }
      }

      const nonNullCount = rawRows.length - missingCount;
      const isNumeric = nonNullCount > 0 && numericCount / nonNullCount >= 0.9;
      return {
        name: col,
        missingCount,
        nonNullCount,
        uniqueCount: uniqueVals.size,
        isNumeric,
        samples
      };
    });
  }

  function inferColumnRoles(headers, rawRows, isBuiltInTitanic) {
    const roles = {};
    if (isBuiltInTitanic) {
      for (const col of headers) {
        if (["age", "sibSp", "parch", "fare"].includes(col)) roles[col] = "numeric";
        else if (["pclass", "sex", "embarked"].includes(col)) roles[col] = "categorical";
        else if (col === "survived") roles[col] = "target";
        else roles[col] = "drop";
      }
      return roles;
    }

    const profiles = computeColumnProfiles(headers, rawRows);
    let targetAssigned = false;
    const targetNameHints = new Set(["survived", "target", "label", "class", "y", "outcome", "diagnosis", "churn", "species", "price"]);
    const dropNamePattern = /^(id|.*_id|uuid|name|full_name|ticket|cabin|email|phone|address|timestamp|date)$/i;

    for (const prof of profiles) {
      const lower = prof.name.toLowerCase();
      if (!targetAssigned && targetNameHints.has(lower)) {
        roles[prof.name] = "target";
        targetAssigned = true;
      } else if (prof.nonNullCount === 0) {
        roles[prof.name] = "drop";
      } else if (dropNamePattern.test(prof.name)) {
        roles[prof.name] = "drop";
      } else if (!prof.isNumeric && prof.uniqueCount > 25 && prof.uniqueCount / prof.nonNullCount > 0.5) {
        roles[prof.name] = "drop";
      } else if (prof.isNumeric) {
        roles[prof.name] = "numeric";
      } else {
        roles[prof.name] = "categorical";
      }
    }
    return roles;
  }

  /* -------------------- Active Dataset Context -------------------- */
  function getActiveDataset() {
    if (state.presetId === "custom" && state.customDataset) {
      return {
        isCustom: true,
        id: "custom",
        filename: state.customDataset.filename,
        label: state.customDataset.filename,
        description: state.customDataset.truncatedForPreview
          ? `Uploaded ${state.customDataset.filename} (${state.customDataset.totalRowCount} total rows; previewing first ${state.customDataset.rows.length} rows in browser while Colab code processes all ${state.customDataset.totalRowCount} rows).`
          : `Uploaded ${state.customDataset.filename} (${state.customDataset.totalRowCount} rows, ${state.customDataset.headers.length} columns).`,
        headers: state.customDataset.headers,
        rows: state.customDataset.rows,
        totalRowCount: state.customDataset.totalRowCount,
        truncatedForPreview: state.customDataset.truncatedForPreview,
        delimiter: state.customDataset.delimiter || ","
      };
    }

    const preset = window.SUBSET_PRESETS[state.presetId] || window.SUBSET_PRESETS.curated15;
    const idSet = new Set(preset.ids);
    const rows = window.TITANIC_RECORDS
      .filter((r) => idSet.has(r.passengerId))
      .map((r, idx) => ({ ...r, _rowIdx: idx + 1 }));

    return {
      isCustom: false,
      id: preset.id,
      filename: "Titanic_Dataset.csv",
      label: preset.label,
      description: preset.description,
      headers: TITANIC_HEADERS,
      rows,
      totalRowCount: rows.length,
      truncatedForPreview: false
    };
  }

  /* -------------------- Math Statistics Helpers -------------------- */
  function computeMedian(values) {
    const valid = values.filter((v) => v !== null && v !== undefined && !Number.isNaN(v)).slice().sort((a, b) => a - b);
    if (valid.length === 0) return 0;
    const mid = Math.floor(valid.length / 2);
    if (valid.length % 2 === 1) return valid[mid];
    return (valid[mid - 1] + valid[mid]) / 2;
  }

  function computeMean(values) {
    const valid = values.filter((v) => v !== null && v !== undefined && !Number.isNaN(v));
    if (valid.length === 0) return 0;
    return valid.reduce((a, b) => a + b, 0) / valid.length;
  }

  function computeQuantile(sorted, q) {
    if (sorted.length === 0) return 0;
    const pos = (sorted.length - 1) * q;
    const base = Math.floor(pos);
    const rest = pos - base;
    if (sorted[base + 1] !== undefined) {
      return sorted[base] + rest * (sorted[base + 1] - sorted[base]);
    }
    return sorted[base];
  }

  function computeMode(values) {
    const counts = new Map();
    for (const v of values) {
      if (v === null || v === undefined || v === "") continue;
      const key = String(v);
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    if (counts.size === 0) return "";
    const sorted = Array.from(counts.entries()).sort((a, b) => {
      if (b[1] !== a[1]) return b[1] - a[1];
      return a[0].localeCompare(b[0]);
    });
    return sorted[0][0];
  }

  function computeScalerStats(values, scalerType) {
    if (values.length === 0) return { center: 0, scale: 1, min: 0, max: 0, mean: 0, std: 1 };
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    const variance = values.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / values.length;
    const std = Math.sqrt(variance) || 1;
    const sorted = values.slice().sort((a, b) => a - b);
    const min = sorted[0];
    const max = sorted[sorted.length - 1];
    const median = computeQuantile(sorted, 0.5);
    const q25 = computeQuantile(sorted, 0.25);
    const q75 = computeQuantile(sorted, 0.75);
    const iqr = q75 - q25;

    if (scalerType === "minmax") {
      return { center: min, scale: max - min === 0 ? 1 : max - min, min, max, mean, std };
    }
    if (scalerType === "robust") {
      return { center: median, scale: iqr === 0 ? 1 : iqr, min, max, mean, std };
    }
    return { center: mean, scale: std, min, max, mean, std };
  }

  /* -------------------- Stratification Check -------------------- */
  function checkStratifyEligibility(rows, targetCol, testSize) {
    if (!targetCol || testSize <= 0) {
      return { canStratify: false, reason: targetCol ? "No train/test split selected" : "No target (y) selected" };
    }
    const groups = new Map();
    for (const r of rows) {
      const val = r[targetCol];
      if (val === null || val === undefined || val === "") {
        return { canStratify: false, reason: `Target column '${targetCol}' contains missing values` };
      }
      const key = String(val);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(r);
    }
    if (groups.size < 2) {
      return { canStratify: false, reason: `Target '${targetCol}' has fewer than 2 classes` };
    }
    if (groups.size > 20 && groups.size > rows.length * 0.4) {
      return { canStratify: false, reason: `Target '${targetCol}' looks continuous (${groups.size} distinct values)` };
    }
    const totalTest = Math.round(rows.length * testSize);
    if (totalTest < groups.size) {
      return { canStratify: false, reason: `Test split (${totalTest} rows) smaller than ${groups.size} classes` };
    }
    for (const [cls, members] of groups.entries()) {
      if (members.length < 2) {
        return { canStratify: false, reason: `Class '${cls}' has only 1 sample` };
      }
    }
    return { canStratify: true, reason: "Discrete target with >= 2 samples per class", groups };
  }

  /* -------------------- Core Generalized Pipeline Engine -------------------- */
  function computePipeline(datasetCtx, roles, options, leakageMode) {
    let numericCols = [];
    let categoricalCols = [];
    let targetCol = null;
    const droppedCols = [];

    for (const col of datasetCtx.headers) {
      const role = roles[col] || "drop";
      if (role === "numeric") numericCols.push(col);
      else if (role === "categorical") categoricalCols.push(col);
      else if (role === "target" && !targetCol) targetCol = col;
      else droppedCols.push(col);
    }

    const warnings = [];
    const cleaningStats = {
      autoDroppedHighMissing: [],
      removedDuplicates: 0,
      droppedMissingTarget: 0,
      clippedOutliers: 0,
      droppedOutlierRows: 0
    };

    // 1. Drop high-missing feature columns if threshold > 0
    if (options.dropHighMissing > 0 && datasetCtx.rows.length > 0) {
      const keepNum = [];
      const keepCat = [];
      for (const col of numericCols) {
        const miss = datasetCtx.rows.filter((r) => r[col] === null || r[col] === undefined || r[col] === "").length;
        if (miss / datasetCtx.rows.length > options.dropHighMissing) {
          droppedCols.push(col);
          cleaningStats.autoDroppedHighMissing.push(col);
        } else {
          keepNum.push(col);
        }
      }
      for (const col of categoricalCols) {
        const miss = datasetCtx.rows.filter((r) => r[col] === null || r[col] === undefined || r[col] === "").length;
        if (miss / datasetCtx.rows.length > options.dropHighMissing) {
          droppedCols.push(col);
          cleaningStats.autoDroppedHighMissing.push(col);
        } else {
          keepCat.push(col);
        }
      }
      numericCols = keepNum;
      categoricalCols = keepCat;
      if (cleaningStats.autoDroppedHighMissing.length > 0) {
        warnings.push(
          `Auto-dropped column(s) exceeding ${Math.round(options.dropHighMissing * 100)}% missing: ${cleaningStats.autoDroppedHighMissing.join(", ")}.`
        );
      }
    }

    const featureCols = [...numericCols, ...categoricalCols];

    // 2. Normalize values (trim whitespace, lowercase categoricals, numeric parse)
    let workingRows = datasetCtx.rows.map((r) => {
      const clean = { _rowIdx: r._rowIdx };
      for (const col of datasetCtx.headers) {
        let val = r[col];
        if (typeof val === "string" && options.trimWhitespace) {
          val = val.trim();
        }
        if (numericCols.includes(col)) {
          clean[col] = parseNumericValue(val);
        } else if (categoricalCols.includes(col) && typeof val === "string" && options.lowercaseCats) {
          clean[col] = val === "" ? null : val.toLowerCase();
        } else {
          clean[col] = val === "" ? null : val;
        }
      }
      return clean;
    });

    // 3. Drop rows missing target (y)
    if (options.dropMissingTarget && targetCol) {
      const before = workingRows.length;
      workingRows = workingRows.filter((r) => r[targetCol] !== null && r[targetCol] !== undefined && r[targetCol] !== "");
      cleaningStats.droppedMissingTarget = before - workingRows.length;
    }

    // 4. Drop duplicate rows
    if (options.dropDuplicates) {
      const seenKeys = new Set();
      const deduped = [];
      for (const r of workingRows) {
        const key = JSON.stringify(datasetCtx.headers.map((h) => r[h]));
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          deduped.push(r);
        }
      }
      cleaningStats.removedDuplicates = workingRows.length - deduped.length;
      workingRows = deduped;
    }

    // 5. Train / Test Split
    const rng = createRng(42);
    const stratInfo = checkStratifyEligibility(workingRows, targetCol, options.testSize);
    let testIdxSet = new Set();

    if (options.testSize > 0 && workingRows.length >= 2) {
      const totalTest = Math.max(1, Math.round(workingRows.length * options.testSize));
      if (stratInfo.canStratify) {
        let allocated = 0;
        const groupEntries = Array.from(stratInfo.groups.entries());
        groupEntries.forEach(([, members], idx) => {
          const shuffled = shuffleWithRng(members, rng);
          let count;
          if (idx === groupEntries.length - 1) {
            count = Math.max(0, totalTest - allocated);
          } else {
            count = Math.max(1, Math.round((members.length / workingRows.length) * totalTest));
            count = Math.min(count, members.length - 1, totalTest - allocated);
          }
          allocated += count;
          shuffled.slice(0, count).forEach((m) => testIdxSet.add(m._rowIdx));
        });
      } else {
        const shuffled = shuffleWithRng(workingRows, rng);
        shuffled.slice(0, totalTest).forEach((m) => testIdxSet.add(m._rowIdx));
      }
    }

    let rowsWithSplit = workingRows.map((r) => ({
      ...r,
      split: testIdxSet.has(r._rowIdx) ? "test" : "train"
    }));

    // 6. IQR Outlier Handling (bounds learned from fitRows)
    if (options.outliers && options.outliers !== "none" && numericCols.length > 0) {
      const initialTrain = rowsWithSplit.filter((r) => r.split === "train");
      const outlierFitRows = leakageMode || initialTrain.length === 0 ? rowsWithSplit : initialTrain;
      const bounds = {};
      for (const col of numericCols) {
        const vals = outlierFitRows.map((r) => r[col]).filter((v) => v !== null && !Number.isNaN(v)).sort((a, b) => a - b);
        if (vals.length >= 4) {
          const q1 = computeQuantile(vals, 0.25);
          const q3 = computeQuantile(vals, 0.75);
          const iqr = q3 - q1;
          bounds[col] = { low: q1 - 1.5 * iqr, high: q3 + 1.5 * iqr };
        }
      }

      if (options.outliers === "iqr_clip") {
        rowsWithSplit = rowsWithSplit.map((r) => {
          const copy = { ...r };
          for (const col of numericCols) {
            const b = bounds[col];
            if (b && copy[col] !== null && !Number.isNaN(copy[col])) {
              if (copy[col] < b.low) {
                copy[col] = Number(b.low.toFixed(4));
                cleaningStats.clippedOutliers++;
              } else if (copy[col] > b.high) {
                copy[col] = Number(b.high.toFixed(4));
                cleaningStats.clippedOutliers++;
              }
            }
          }
          return copy;
        });
      } else if (options.outliers === "drop_iqr") {
        const filtered = [];
        for (const r of rowsWithSplit) {
          if (r.split === "test" && !leakageMode) {
            filtered.push(r);
            continue;
          }
          const isOutlier = numericCols.some((col) => {
            const b = bounds[col];
            return b && r[col] !== null && !Number.isNaN(r[col]) && (r[col] < b.low || r[col] > b.high);
          });
          if (isOutlier) cleaningStats.droppedOutlierRows++;
          else filtered.push(r);
        }
        if (filtered.some((r) => r.split === "train") || filtered.length > 0) {
          rowsWithSplit = filtered;
        } else {
          warnings.push("IQR outlier removal would drop all training rows; keeping rows intact.");
        }
      }
    }

    const trainRows = rowsWithSplit.filter((r) => r.split === "train");
    const testRows = rowsWithSplit.filter((r) => r.split === "test");
    const fitRows = leakageMode || trainRows.length === 0 ? rowsWithSplit : trainRows;

    // Fit Imputers
    const numImputeValues = {};
    for (const col of numericCols) {
      const colVals = fitRows.map((r) => r[col]);
      const validCount = colVals.filter((v) => v !== null && !Number.isNaN(v)).length;
      if (validCount === 0) {
        numImputeValues[col] = 0;
        warnings.push(`Numeric column '${col}' has all missing values in fit data; defaulting fill value to 0.`);
      } else if (options.numImputer === "mean") {
        numImputeValues[col] = computeMean(colVals);
      } else if (options.numImputer === "most_frequent") {
        const modeNum = Number(computeMode(colVals));
        numImputeValues[col] = Number.isFinite(modeNum) ? modeNum : 0;
      } else {
        numImputeValues[col] = computeMedian(colVals);
      }
    }

    const catImputeValues = {};
    for (const col of categoricalCols) {
      if (options.catImputer === "constant") {
        catImputeValues[col] = "Missing";
      } else {
        const modeVal = computeMode(fitRows.map((r) => r[col]));
        catImputeValues[col] = modeVal || "Missing";
      }
    }

    // Apply Imputation
    const imputedRows = rowsWithSplit.map((row) => {
      const imputed = { ...row, imputedCols: [] };
      for (const col of numericCols) {
        if (row[col] === null || row[col] === undefined || Number.isNaN(row[col])) {
          imputed[col] = numImputeValues[col];
          imputed.imputedCols.push(col);
        }
      }
      for (const col of categoricalCols) {
        if (row[col] === null || row[col] === undefined || row[col] === "") {
          imputed[col] = catImputeValues[col];
          imputed.imputedCols.push(col);
        }
      }
      return imputed;
    });

    // Fit Encoder on imputed fitRows
    const fitImputed = imputedRows.filter((r) => (leakageMode || trainRows.length === 0 ? true : r.split === "train"));
    const encoderCategories = {};
    const encodedFeatureNames = [];
    const ordinalMaps = {};

    for (const col of categoricalCols) {
      const uniqueVals = Array.from(new Set(fitImputed.map((r) => String(r[col])))).sort((a, b) => {
        const na = Number(a);
        const nb = Number(b);
        if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
        return a.localeCompare(b);
      });
      encoderCategories[col] = uniqueVals;

      if (options.encoder === "ordinal") {
        encodedFeatureNames.push(`cat__${col}`);
        const map = new Map();
        uniqueVals.forEach((v, idx) => map.set(v, idx));
        ordinalMaps[col] = map;
      } else {
        for (const val of uniqueVals) {
          encodedFeatureNames.push(`cat__${col}_${val}`);
        }
      }
    }

    if (options.encoder === "onehot" && encodedFeatureNames.length > MAX_PREVIEW_ENCODED_COLS) {
      warnings.push(
        `One-Hot Encoding produced ${encodedFeatureNames.length} columns; preview table caps display at the first ${MAX_PREVIEW_ENCODED_COLS} encoded columns. Consider switching a high-cardinality column to Drop or OrdinalEncoder.`
      );
    }

    // Fit Numeric Scaler
    const scalerStats = {};
    for (const col of numericCols) {
      scalerStats[col] = computeScalerStats(fitImputed.map((r) => r[col]), options.scaler);
    }

    // Build Final Transformed Rows
    const transformedRows = imputedRows.map((impRow, idx) => {
      const rawRow = rowsWithSplit[idx];
      const encoded = {};

      for (const col of categoricalCols) {
        const valStr = String(impRow[col]);
        if (options.encoder === "ordinal") {
          encoded[`cat__${col}`] = ordinalMaps[col].has(valStr) ? ordinalMaps[col].get(valStr) : -1;
        } else {
          for (const cat of encoderCategories[col]) {
            encoded[`cat__${col}_${cat}`] = valStr === cat ? 1 : 0;
          }
        }
      }

      const scaled = {};
      for (const col of numericCols) {
        if (options.scaler === "none") {
          scaled[`num__${col}`] = impRow[col];
        } else {
          const { center, scale } = scalerStats[col];
          scaled[`num__${col}`] = (impRow[col] - center) / scale;
        }
      }

      return {
        _rowIdx: rawRow._rowIdx,
        split: rawRow.split,
        targetVal: targetCol ? rawRow[targetCol] : null,
        raw: rawRow,
        imputed: impRow,
        imputedCols: impRow.imputedCols,
        encoded,
        scaled,
        hasAnyOriginalMissing: featureCols.some(
          (c) => rawRow[c] === null || rawRow[c] === undefined || rawRow[c] === ""
        )
      };
    });

    const rawMissingCount = rowsWithSplit.reduce((sum, r) => {
      let c = 0;
      for (const col of datasetCtx.headers) {
        if (r[col] === null || r[col] === undefined || r[col] === "") c++;
      }
      return sum + c;
    }, 0);

    const featureMissingCount = rowsWithSplit.reduce((sum, r) => {
      let c = 0;
      for (const col of featureCols) {
        if (r[col] === null || r[col] === undefined || r[col] === "") c++;
      }
      return sum + c;
    }, 0);

    return {
      datasetCtx,
      numericCols,
      categoricalCols,
      targetCol,
      droppedCols,
      featureCols,
      stratified: stratInfo.canStratify,
      stratifyReason: stratInfo.reason,
      rows: transformedRows,
      trainCount: trainRows.length,
      testCount: testRows.length,
      numImputeValues,
      catImputeValues,
      encoderCategories,
      encodedFeatureNames,
      scalerStats,
      rawMissingCount,
      featureMissingCount,
      warnings,
      cleaningStats
    };
  }

  /* -------------------- Colab Python & Notebook Code Generator -------------------- */
  function buildColabCells(pipelineResult, options) {
    const { datasetCtx, numericCols, categoricalCols, targetCol, stratified, stratifyReason } = pipelineResult;
    const baseName = sanitizeBaseFilename(datasetCtx.filename);
    const cleanedCsvName = `${baseName}_Cleaned_Dataset.csv`;
    const hasNum = numericCols.length > 0;
    const hasCat = categoricalCols.length > 0;
    const hasSplit = options.testSize > 0;

    // Imports cell
    const sklearnImports = [];
    if (hasSplit) sklearnImports.push("from sklearn.model_selection import train_test_split");
    sklearnImports.push("from sklearn.impute import SimpleImputer");
    const preprocImports = [];
    if (hasCat) {
      preprocImports.push(options.encoder === "ordinal" ? "OrdinalEncoder" : "OneHotEncoder");
    }
    if (hasNum && options.scaler !== "none") {
      if (options.scaler === "minmax") preprocImports.push("MinMaxScaler");
      else if (options.scaler === "robust") preprocImports.push("RobustScaler");
      else preprocImports.push("StandardScaler");
    }
    if (preprocImports.length > 0) {
      sklearnImports.push(`from sklearn.preprocessing import ${preprocImports.join(", ")}`);
    }
    sklearnImports.push("from sklearn.compose import ColumnTransformer");
    sklearnImports.push("from sklearn.pipeline import Pipeline");

    const cell1 = [
      "# Step 1: Import required libraries",
      "import pandas as pd",
      "import numpy as np",
      "",
      ...sklearnImports
    ].join("\n");

    const sepArg = datasetCtx.delimiter && datasetCtx.delimiter !== "," ? `, sep=${pyStr(datasetCtx.delimiter)}` : "";
    const cell2 =
      options.colabLoadMode === "upload"
        ? [
            "# Step 2: Upload your CSV dataset in Google Colab",
            "from google.colab import files",
            "",
            "uploaded = files.upload()",
            "csv_filename = next(iter(uploaded))",
            `df = pd.read_csv(csv_filename${sepArg})`,
            `print(f"Loaded {csv_filename} with shape {df.shape}")`,
            "df.head()"
          ].join("\n")
        : [
            "# Step 2: Load your CSV dataset from Colab /content/",
            `df = pd.read_csv(${pyStr("/content/" + datasetCtx.filename)}${sepArg})`,
            `print(f"Loaded dataset with shape {df.shape}")`,
            "df.head()"
          ].join("\n");

    const cell3Lines = [
      "# Step 3: Explore dimensions, data types, and missing values",
      'print("Shape:", df.shape)',
      "df.info()",
      'print("\\nMissing values per column:")',
      "print(df.isnull().sum())"
    ];
    const cleaningStepsCode = [];
    if (options.dropDuplicates) {
      cleaningStepsCode.push("df = df.drop_duplicates().reset_index(drop=True)");
    }
    if (options.trimWhitespace) {
      cleaningStepsCode.push(
        "for _col in df.select_dtypes(include='object').columns:",
        "    df[_col] = df[_col].apply(lambda v: v.strip() if isinstance(v, str) else v)"
      );
    }
    if (options.dropMissingTarget && targetCol) {
      cleaningStepsCode.push(`df = df.dropna(subset=[${pyStr(targetCol)}]).reset_index(drop=True)`);
    }
    if (cleaningStepsCode.length > 0) {
      cell3Lines.push("", "# Apply selected dataset cleaning operations", ...cleaningStepsCode);
    }
    const cell3 = cell3Lines.join("\n");

    const featureLines = [
      "# Step 4: Define feature groups and separate X and y",
      `numeric_features = ${pyList(numericCols)}`,
      `categorical_features = ${pyList(categoricalCols)}`
    ];
    if (options.dropHighMissing > 0) {
      featureLines.push(
        "",
        `# Drop feature columns with > ${Math.round(options.dropHighMissing * 100)}% missing values`,
        `numeric_features = [c for c in numeric_features if df[c].isnull().mean() <= ${options.dropHighMissing}]`,
        `categorical_features = [c for c in categorical_features if df[c].isnull().mean() <= ${options.dropHighMissing}]`
      );
    }
    if (options.lowercaseCats && hasCat) {
      featureLines.push(
        "",
        "# Normalize categorical text casing",
        "for _col in categorical_features:",
        "    df[_col] = df[_col].apply(lambda v: v.lower() if isinstance(v, str) else v)"
      );
    }
    featureLines.push("", "X = df[numeric_features + categorical_features].copy()");
    if (targetCol) {
      featureLines.push(`y = df[${pyStr(targetCol)}].copy()`);
    } else {
      featureLines.push("# No target column selected; preprocessing input features X only");
    }
    const cell4 = featureLines.join("\n");

    // Step 5: Split
    let cell5;
    if (!hasSplit) {
      if (targetCol) {
        cell5 = [
          "# Step 5: No train/test split selected (fitting on 100% of rows)",
          "X_train = X.copy()",
          "y_train = y.copy()",
          'print("Dataset shape:", X_train.shape)'
        ].join("\n");
      } else {
        cell5 = [
          "# Step 5: No train/test split selected (fitting on 100% of rows)",
          "X_train = X.copy()",
          'print("Dataset shape:", X_train.shape)'
        ].join("\n");
      }
    } else if (targetCol) {
      const splitArgs = [
        "    X,",
        "    y,",
        `    test_size=${options.testSize},`,
        "    random_state=42" + (stratified ? "," : "")
      ];
      if (stratified) {
        splitArgs.push("    stratify=y");
      }
      const stratNote = stratified
        ? "# Stratified split keeps target class proportions balanced"
        : `# stratify=y omitted (${stratifyReason})`;
      cell5 = [
        "# Step 5: Divide into training and testing data BEFORE preprocessing (prevents data leakage)",
        stratNote,
        "X_train, X_test, y_train, y_test = train_test_split(",
        ...splitArgs,
        ")",
        'print("Training data:", X_train.shape)',
        'print("Testing data:", X_test.shape)'
      ].join("\n");
    } else {
      cell5 = [
        "# Step 5: Divide into training and testing data BEFORE preprocessing (prevents data leakage)",
        "X_train, X_test = train_test_split(",
        "    X,",
        `    test_size=${options.testSize},`,
        "    random_state=42",
        ")",
        'print("Training data:", X_train.shape)',
        'print("Testing data:", X_test.shape)'
      ].join("\n");
    }

    // Step 5b (optional IQR outlier handling learned from X_train only)
    if (hasNum && options.outliers && options.outliers !== "none") {
      const outlierLines = [
        "",
        "# Handle numeric outliers using IQR bounds learned strictly from X_train",
        "for _col in numeric_features:",
        "    _q1 = X_train[_col].quantile(0.25)",
        "    _q3 = X_train[_col].quantile(0.75)",
        "    _iqr = _q3 - _q1",
        "    _low, _high = _q1 - 1.5 * _iqr, _q3 + 1.5 * _iqr"
      ];
      if (options.outliers === "iqr_clip") {
        outlierLines.push("    X_train[_col] = X_train[_col].clip(lower=_low, upper=_high)");
        if (hasSplit) {
          outlierLines.push("    X_test[_col] = X_test[_col].clip(lower=_low, upper=_high)");
        }
      } else if (options.outliers === "drop_iqr") {
        outlierLines.push(
          "    _keep = X_train[_col].isna() | ((X_train[_col] >= _low) & (X_train[_col] <= _high))",
          "    X_train = X_train[_keep]"
        );
        if (targetCol) {
          outlierLines.push("    y_train = y_train.loc[X_train.index]");
        }
      }
      cell5 = cell5 + "\n" + outlierLines.join("\n");
    }

    // Step 6: Transformers
    const pipeLines = ["# Step 6: Build preprocessing pipelines and ColumnTransformer"];
    const transformersList = [];

    if (hasNum) {
      const numSteps = [`    ('imputer', SimpleImputer(strategy=${pyStr(options.numImputer)}))`];
      if (options.scaler === "standard") {
        numSteps.push("    ('scaler', StandardScaler())");
      } else if (options.scaler === "minmax") {
        numSteps.push("    ('scaler', MinMaxScaler())");
      } else if (options.scaler === "robust") {
        numSteps.push("    ('scaler', RobustScaler())");
      }
      pipeLines.push("numeric_transformer = Pipeline(steps=[");
      pipeLines.push(numSteps.join(",\n"));
      pipeLines.push("])", "");
      transformersList.push("        ('num', numeric_transformer, numeric_features)");
    }

    if (hasCat) {
      const catImputerCode =
        options.catImputer === "constant"
          ? "    ('imputer', SimpleImputer(strategy='constant', fill_value='Missing'))"
          : "    ('imputer', SimpleImputer(strategy='most_frequent'))";
      const encoderCode =
        options.encoder === "ordinal"
          ? "    ('encoder', OrdinalEncoder(handle_unknown='use_encoded_value', unknown_value=-1))"
          : "    ('encoder', OneHotEncoder(handle_unknown='ignore'))";
      pipeLines.push("categorical_transformer = Pipeline(steps=[");
      pipeLines.push(`${catImputerCode},\n${encoderCode}`);
      pipeLines.push("])", "");
      transformersList.push("        ('cat', categorical_transformer, categorical_features)");
    }

    pipeLines.push("preprocessor = ColumnTransformer(");
    pipeLines.push("    transformers=[");
    pipeLines.push(transformersList.join(",\n"));
    pipeLines.push("    ]");
    pipeLines.push(")");
    const cell6 = pipeLines.join("\n");

    // Step 7: Fit & Transform
    const cell7Lines = [
      "# Step 7: Fit on training data and transform into a clean DataFrame",
      "X_train_processed = preprocessor.fit_transform(X_train)",
      "if hasattr(X_train_processed, 'toarray'):",
      "    X_train_processed = X_train_processed.toarray()",
      "",
      "feature_names = preprocessor.get_feature_names_out()",
      "X_train_ready = pd.DataFrame(",
      "    X_train_processed,",
      "    columns=feature_names,",
      "    index=X_train.index",
      ")"
    ];

    if (hasSplit) {
      cell7Lines.push(
        "",
        "X_test_processed = preprocessor.transform(X_test)",
        "if hasattr(X_test_processed, 'toarray'):",
        "    X_test_processed = X_test_processed.toarray()",
        "X_test_ready = pd.DataFrame(",
        "    X_test_processed,",
        "    columns=feature_names,",
        "    index=X_test.index",
        ")"
      );
    }

    if (options.includeTarget && targetCol) {
      cell7Lines.push("", `X_train_ready[${pyStr(targetCol)}] = y_train.values`);
      if (hasSplit) {
        cell7Lines.push(`X_test_ready[${pyStr(targetCol)}] = y_test.values`);
      }
    }

    cell7Lines.push("", "X_train_ready.head()");
    const cell7 = cell7Lines.join("\n");

    // Step 8: Verify and Save
    const cell8Lines = [
      "# Step 8: Verify zero missing values and export the cleaned CSV",
      'print("Missing values in processed training data:", X_train_ready.isnull().sum().sum())',
      'print("Original shape:", df.shape)',
      'print("Cleaned training shape:", X_train_ready.shape)'
    ];
    if (hasSplit) {
      cell8Lines.push('print("Cleaned testing shape:", X_test_ready.shape)');
    }
    cell8Lines.push(
      "",
      `output_filename = ${pyStr(cleanedCsvName)}`,
      "X_train_ready.to_csv(output_filename, index=False)",
      'print(f"Saved {output_filename} successfully!")',
      "",
      "from google.colab import files",
      "files.download(output_filename)"
    );
    const cell8 = cell8Lines.join("\n");

    return {
      baseName,
      cleanedCsvName,
      cells: [cell1, cell2, cell3, cell4, cell5, cell6, cell7, cell8],
      fullScript: [cell1, cell2, cell3, cell4, cell5, cell6, cell7, cell8].join("\n\n")
    };
  }

  function stripCodeFences(text) {
    const trimmed = String(text || "").trim();
    const fenceMatch = trimmed.match(/```(?:python|py)?\s*\n([\s\S]*?)```/i);
    if (fenceMatch && fenceMatch[1]) {
      return fenceMatch[1].trim();
    }
    return trimmed.replace(/^```(?:python|py)?\s*/i, "").replace(/```\s*$/, "").trim();
  }

  function splitPythonIntoCells(scriptText) {
    const lines = String(scriptText || "").split("\n");
    const cells = [];
    let current = [];
    for (const line of lines) {
      if ((/^#\s*(Step\s+\d+|%%)/i.test(line)) && current.length > 0) {
        const chunk = current.join("\n").trim();
        if (chunk) cells.push(chunk);
        current = [line];
      } else {
        current.push(line);
      }
    }
    const tail = current.join("\n").trim();
    if (tail) cells.push(tail);
    return cells.length > 0 ? cells : [String(scriptText || "")];
  }

  function buildSarvamPrompt(pipelineResult, options) {
    const { datasetCtx, numericCols, categoricalCols, targetCol, droppedCols } = pipelineResult;
    const profiles = computeColumnProfiles(datasetCtx.headers, datasetCtx.rows);
    const colLines = profiles.map((p) => {
      const role = numericCols.includes(p.name)
        ? "numeric"
        : categoricalCols.includes(p.name)
        ? "categorical"
        : p.name === targetCol
        ? "target"
        : "drop";
      return `- ${p.name} (role=${role}, missing=${p.missingCount}/${datasetCtx.rows.length}, unique=${p.uniqueCount}, samples=${JSON.stringify(p.samples)})`;
    });

    const sepNote = datasetCtx.delimiter && datasetCtx.delimiter !== "," ? `delimiter=${JSON.stringify(datasetCtx.delimiter)}` : "delimiter=','";
    const loadSpec =
      options.colabLoadMode === "upload"
        ? `Use google.colab.files.upload() and read the uploaded CSV with pd.read_csv(csv_filename${datasetCtx.delimiter && datasetCtx.delimiter !== "," ? `, sep=${pyStr(datasetCtx.delimiter)}` : ""}).`
        : `Read directly from ${pyStr("/content/" + datasetCtx.filename)} using pd.read_csv(${datasetCtx.delimiter && datasetCtx.delimiter !== "," ? `sep=${pyStr(datasetCtx.delimiter)}` : ""}).`;

    return [
      `Dataset: ${datasetCtx.filename} (${datasetCtx.totalRowCount} total rows, ${sepNote})`,
      `Load instruction: ${loadSpec}`,
      "",
      "Columns and profiles:",
      ...colLines,
      "",
      "Requested cleaning & preprocessing configuration:",
      `- Numeric features: ${JSON.stringify(numericCols)}`,
      `- Categorical features: ${JSON.stringify(categoricalCols)}`,
      `- Target column (y): ${targetCol ? JSON.stringify(targetCol) : "None"}`,
      `- Dropped columns: ${JSON.stringify(droppedCols)}`,
      `- Remove duplicate rows: ${options.dropDuplicates}`,
      `- Trim text whitespace: ${options.trimWhitespace}`,
      `- Lowercase categorical text: ${options.lowercaseCats}`,
      `- Drop columns exceeding missing threshold: ${options.dropHighMissing > 0 ? Math.round(options.dropHighMissing * 100) + "%" : "disabled"}`,
      `- Drop rows missing target (y): ${options.dropMissingTarget}`,
      `- Numeric outlier handling (IQR on X_train): ${options.outliers}`,
      `- Numeric imputer: ${options.numImputer}`,
      `- Categorical imputer: ${options.catImputer}`,
      `- Numeric scaler: ${options.scaler}`,
      `- Categorical encoder: ${options.encoder}`,
      `- Train/test split test_size: ${options.testSize}`,
      `- Append target y to exported CSV: ${options.includeTarget}`,
      options.customCleaningNotes.trim()
        ? `- Custom user cleaning instructions: ${options.customCleaningNotes.trim()}`
        : "- Custom user cleaning instructions: None",
      "",
      "Requirements:",
      "1. Output ONLY valid, runnable Google Colab Python code (no markdown prose outside Python comments).",
      "2. Separate logical notebook sections with `# Step 1: ...`, `# Step 2: ...`, etc.",
      "3. Prevent data leakage by splitting before fitting imputers, encoders, scalers, or IQR bounds (unless test_size == 0).",
      "4. Convert sparse matrices with `.toarray()` if needed, verify zero missing values remain (`isnull().sum().sum() == 0`), save the cleaned CSV, and call `google.colab.files.download(...)`."
    ].join("\n");
  }

  function buildIpynbString(colabOutput, datasetCtx) {
    const titleMd = {
      cell_type: "markdown",
      metadata: {},
      source: [
        `# Feature Engineering Pipeline: ${datasetCtx.filename}\n`,
        "\n",
        `Generated for Google Colab. Runs **Imputation -> Encoding -> Scaling** on the complete dataset (${datasetCtx.totalRowCount} rows).`
      ]
    };

    const codeCells = colabOutput.cells.map((src) => ({
      cell_type: "code",
      execution_count: null,
      metadata: {},
      outputs: [],
      source: src.split("\n").map((line, idx, arr) => (idx < arr.length - 1 ? line + "\n" : line))
    }));

    const notebook = {
      nbformat: 4,
      nbformat_minor: 5,
      metadata: {
        colab: { provenance: [] },
        kernelspec: { display_name: "Python 3", name: "python3" },
        language_info: { name: "python" }
      },
      cells: [titleMd, ...codeCells]
    };
    return JSON.stringify(notebook, null, 2);
  }

  /* -------------------- Filtering & Table Columns -------------------- */
  function getFilteredRows(pipelineResult) {
    const query = state.searchQuery.trim().toLowerCase();
    return pipelineResult.rows.filter((item) => {
      if (state.splitFilter === "train" && item.split !== "train") return false;
      if (state.splitFilter === "test" && item.split !== "test") return false;
      if (state.splitFilter === "missing" && !item.hasAnyOriginalMissing) return false;
      if (query) {
        if (String(item._rowIdx) === query) return true;
        const hit = pipelineResult.datasetCtx.headers.some((col) => {
          const val = item.raw[col];
          return val !== null && val !== undefined && String(val).toLowerCase().includes(query);
        });
        if (!hit) return false;
      }
      return true;
    });
  }

  function getStageColumns(stageId, pipelineResult) {
    const { datasetCtx, numericCols, categoricalCols, targetCol, encodedFeatureNames } = pipelineResult;
    const cappedEncoded = encodedFeatureNames.slice(0, MAX_PREVIEW_ENCODED_COLS);
    const hasSplit = state.options.testSize > 0;

    switch (stageId) {
      case "raw":
        return [
          { key: "_rowIdx", label: "#", type: "rowIdx" },
          ...datasetCtx.headers.map((h) => ({
            key: h,
            label: h,
            type: h === targetCol ? "target" : numericCols.includes(h) ? "num" : categoricalCols.includes(h) ? "cat" : "text"
          }))
        ];
      case "select":
        return [
          { key: "_rowIdx", label: "#", type: "rowIdx" },
          ...numericCols.map((c) => ({ key: c, label: `X: ${c}`, type: "num" })),
          ...categoricalCols.map((c) => ({ key: c, label: `X: ${c}`, type: "cat" })),
          ...(targetCol ? [{ key: targetCol, label: `y: ${targetCol}`, type: "target" }] : [])
        ];
      case "split":
      case "impute":
        return [
          ...(hasSplit ? [{ key: "split", label: "split", type: "split" }] : []),
          { key: "_rowIdx", label: "#", type: "rowIdx" },
          ...numericCols.map((c) => ({ key: c, label: c, type: "num" })),
          ...categoricalCols.map((c) => ({ key: c, label: c, type: "cat" })),
          ...(targetCol ? [{ key: targetCol, label: `y: ${targetCol}`, type: "target" }] : [])
        ];
      case "encode":
        return [
          ...(hasSplit ? [{ key: "split", label: "split", type: "split" }] : []),
          { key: "_rowIdx", label: "#", type: "rowIdx" },
          ...numericCols.map((c) => ({ key: c, label: c, type: "num" })),
          ...cappedEncoded.map((fn) => ({ key: fn, label: fn, type: "encoded" })),
          ...(targetCol ? [{ key: targetCol, label: `y: ${targetCol}`, type: "target" }] : [])
        ];
      case "scale":
        return [
          ...(hasSplit ? [{ key: "split", label: "split", type: "split" }] : []),
          { key: "_rowIdx", label: "#", type: "rowIdx" },
          ...numericCols.map((c) => ({
            key: `num__${c}`,
            label: state.options.scaler === "none" ? c : `num__${c}`,
            type: "scaled",
            baseCol: c
          })),
          ...categoricalCols.map((c) => ({ key: c, label: c, type: "cat" }))
        ];
      case "final":
      default:
        return [
          ...(hasSplit ? [{ key: "split", label: "split", type: "split" }] : []),
          { key: "_rowIdx", label: "#", type: "rowIdx" },
          ...numericCols.map((c) => ({
            key: `num__${c}`,
            label: state.options.scaler === "none" ? c : `num__${c}`,
            type: "scaled",
            baseCol: c
          })),
          ...cappedEncoded.map((fn) => ({ key: fn, label: fn, type: "encoded" }))
        ];
    }
  }

  /* -------------------- UI Renderers -------------------- */
  function renderHeroMetrics(pipelineResult) {
    const total = pipelineResult.datasetCtx.totalRowCount;
    const catIn = pipelineResult.categoricalCols.length;
    const catOut = pipelineResult.encodedFeatureNames.length;
    const finalColCount = pipelineResult.numericCols.length + catOut;

    document.getElementById("hero-subset-name").textContent = pipelineResult.datasetCtx.isCustom
      ? `${total} rows (${pipelineResult.datasetCtx.filename})`
      : `${total} passengers`;
    document.getElementById("hero-missing-metric").textContent = `${pipelineResult.featureMissingCount} NaNs -> 0 NaNs`;
    document.getElementById("hero-encode-metric").textContent = `${catIn} cat -> ${catOut} encoded cols`;
    document.getElementById("hero-scale-metric").textContent = `(${pipelineResult.trainCount}, ${finalColCount}) ready`;
  }

  function renderSchemaConfigPanel(datasetCtx, pipelineResult) {
    const summaryEl = document.getElementById("schema-summary-text");
    const targetText = pipelineResult.targetCol ? `target: ${pipelineResult.targetCol}` : "target: none";
    const splitText = state.options.testSize > 0 ? `${Math.round((1 - state.options.testSize) * 100)}/${Math.round(state.options.testSize * 100)} split` : "no split";
    summaryEl.textContent = `${pipelineResult.numericCols.length} numeric, ${pipelineResult.categoricalCols.length} categorical, ${targetText} (${state.options.numImputer} / ${state.options.encoder} / ${state.options.scaler} / ${splitText})`;

    const tbody = document.getElementById("column-role-tbody");
    const profiles = computeColumnProfiles(datasetCtx.headers, datasetCtx.rows);
    tbody.innerHTML = profiles
      .map((p) => {
        const currentRole = state.columnRoles[p.name] || "drop";
        const sampleStr = p.samples.length ? p.samples.join(", ") : "all NaN";
        return `
          <tr>
            <td class="mono-num"><strong>${escapeHtml(p.name)}</strong></td>
            <td>${escapeHtml(sampleStr.slice(0, 42))}${sampleStr.length > 42 ? "..." : ""}</td>
            <td class="mono-num">${p.missingCount}</td>
            <td class="mono-num">${p.uniqueCount}</td>
            <td>
              <select class="role-select" data-col-name="${escapeHtml(p.name)}" aria-label="Role for column ${escapeHtml(p.name)}">
                <option value="numeric" ${currentRole === "numeric" ? "selected" : ""}>Numeric Feature</option>
                <option value="categorical" ${currentRole === "categorical" ? "selected" : ""}>Categorical Feature</option>
                <option value="target" ${currentRole === "target" ? "selected" : ""}>Target (y)</option>
                <option value="drop" ${currentRole === "drop" ? "selected" : ""}>Drop / Ignore</option>
              </select>
            </td>
          </tr>`;
      })
      .join("");

    tbody.querySelectorAll(".role-select").forEach((sel) => {
      sel.addEventListener("change", (e) => {
        const col = e.target.getAttribute("data-col-name");
        const nextRole = e.target.value;
        // Enforce single target column (y): demote previous target to categorical/numeric
        if (nextRole === "target") {
          for (const [k, r] of Object.entries(state.columnRoles)) {
            if (r === "target" && k !== col) {
              const prof = profiles.find((pr) => pr.name === k);
              state.columnRoles[k] = prof && prof.isNumeric ? "numeric" : "categorical";
            }
          }
        }
        state.columnRoles[col] = nextRole;
        state.pageIndex = 0;
        invalidateAiCode();
        renderWorkbench();
      });
    });
  }

  function renderStageStepper() {
    const container = document.querySelector(".stage-stepper");
    container.innerHTML = "";
    window.PIPELINE_STAGES.forEach((stage, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "stage-tab";
      btn.setAttribute("role", "tab");
      btn.setAttribute("aria-selected", idx === state.stageIndex ? "true" : "false");
      btn.textContent = stage.shortLabel;
      btn.addEventListener("click", () => {
        state.stageIndex = idx;
        renderWorkbench();
      });
      btn.addEventListener("keydown", (e) => {
        if (e.key === "ArrowRight") {
          e.preventDefault();
          state.stageIndex = (idx + 1) % window.PIPELINE_STAGES.length;
          renderWorkbench();
          container.querySelectorAll(".stage-tab")[state.stageIndex].focus();
        } else if (e.key === "ArrowLeft") {
          e.preventDefault();
          state.stageIndex = (idx - 1 + window.PIPELINE_STAGES.length) % window.PIPELINE_STAGES.length;
          renderWorkbench();
          container.querySelectorAll(".stage-tab")[state.stageIndex].focus();
        }
      });
      container.appendChild(btn);
    });

    document.getElementById("prev-stage-btn").disabled = state.stageIndex === 0;
    document.getElementById("next-stage-btn").disabled = state.stageIndex === window.PIPELINE_STAGES.length - 1;
  }

  function renderScaleChart(stageId, pipelineResult) {
    const container = document.getElementById("scale-chart-container");
    const titleEl = document.getElementById("viz-chart-title");
    const captionEl = document.getElementById("viz-chart-caption");
    const isScaledStage = stageId === "scale" || stageId === "final";

    if (pipelineResult.numericCols.length === 0) {
      titleEl.textContent = "No Numeric Features Selected";
      captionEl.textContent = "Assign at least one column as Numeric Feature in Configure Columns to view range and scaling comparisons.";
      container.innerHTML = "";
      return;
    }

    const plotCols = pipelineResult.numericCols.slice(0, 5);
    const rowsForPlot = pipelineResult.rows;
    const selectedItem = rowsForPlot.find((r) => r._rowIdx === state.selectedRowIdx) || null;
    const width = 400;
    const rowStep = 39;
    const height = Math.max(120, 44 + plotCols.length * rowStep);

    if (!isScaledStage || state.options.scaler === "none") {
      titleEl.textContent =
        isScaledStage && state.options.scaler === "none"
          ? "Unscaled Numeric Feature Ranges (Scaler = None)"
          : "Raw Numeric Feature Ranges Before Scaling";
      captionEl.textContent =
        plotCols.length > 1
          ? "Comparing min-to-max ranges across your selected numeric columns before scaling."
          : `Showing min-to-max spread for '${plotCols[0]}'.`;

      const features = plotCols.map((col) => {
        const vals = rowsForPlot.map((r) => r.imputed[col]);
        return { key: col, label: col.slice(0, 10), minV: Math.min(...vals), maxV: Math.max(...vals) };
      });
      const globalMin = Math.min(0, ...features.map((f) => f.minV));
      const globalMax = Math.max(...features.map((f) => f.maxV), globalMin + 1);
      const span = globalMax - globalMin;

      const leftPad = 82;
      const rightPad = 64;
      const barAreaW = width - leftPad - rightPad;

      let svg = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Bar chart comparing raw feature ranges">`;
      features.forEach((f, i) => {
        const y = 16 + i * rowStep;
        const barX = leftPad + ((f.minV - globalMin) / span) * barAreaW;
        const barW = Math.max(4, ((f.maxV - f.minV) / span) * barAreaW);

        svg += `<text x="4" y="${y + 14}" fill="currentColor" font-family="IBM Plex Mono, monospace" font-size="11" font-weight="600">${escapeHtml(f.label)}</text>`;
        svg += `<rect x="${leftPad}" y="${y + 3}" width="${barAreaW}" height="15" rx="3" fill="var(--bg-well)" stroke="var(--border-subtle)" stroke-width="1"/>`;
        svg += `<rect x="${barX.toFixed(1)}" y="${y + 3}" width="${barW.toFixed(1)}" height="15" rx="3" fill="var(--accent)"/>`;

        if (selectedItem) {
          const selVal = selectedItem.imputed[f.key];
          const selX = leftPad + ((selVal - globalMin) / span) * barAreaW;
          svg += `<circle cx="${selX.toFixed(1)}" cy="${y + 10.5}" r="5" fill="var(--navy)" stroke="var(--bg-surface)" stroke-width="1.5"/>`;
        }

        svg += `<text x="${leftPad + barAreaW + 6}" y="${y + 14}" fill="var(--ink-muted)" font-family="IBM Plex Mono, monospace" font-size="10">${formatNum(f.minV, 0)}..${formatNum(f.maxV, 1)}</text>`;
      });
      svg += `<text x="${leftPad}" y="${height - 6}" fill="var(--ink-muted)" font-family="IBM Plex Sans, sans-serif" font-size="10">${formatNum(globalMin, 0)}</text>`;
      svg += `<text x="${leftPad + barAreaW}" y="${height - 6}" text-anchor="end" fill="var(--ink-muted)" font-family="IBM Plex Sans, sans-serif" font-size="10">Max: ${formatNum(globalMax, 1)}</text>`;
      svg += `</svg>`;
      container.innerHTML = svg;
    } else {
      const scalerLabel =
        state.options.scaler === "minmax"
          ? "MinMaxScaler (0 to 1)"
          : state.options.scaler === "robust"
          ? "RobustScaler (median / IQR)"
          : "StandardScaler (Z-Score)";
      titleEl.textContent = `Scaled Feature Ranges After ${scalerLabel}`;
      captionEl.textContent =
        state.options.scaler === "minmax"
          ? "Training feature bounds map to [0, 1] via (X - min) / (max - min)."
          : state.options.scaler === "robust"
          ? "Features are centered at training median and scaled by interquartile range (IQR)."
          : "Numeric features are centered at training mean 0 with unit standard deviation (Z = (X - mu) / sigma).";

      const features = plotCols.map((col) => {
        const vals = rowsForPlot.map((r) => r.scaled[`num__${col}`]);
        return { key: col, label: col.slice(0, 10), minS: Math.min(...vals), maxS: Math.max(...vals) };
      });
      const absMin = state.options.scaler === "minmax" ? Math.min(0, ...features.map((f) => f.minS)) : Math.min(-2.5, ...features.map((f) => f.minS));
      const absMax = state.options.scaler === "minmax" ? Math.max(1, ...features.map((f) => f.maxS)) : Math.max(2.5, ...features.map((f) => f.maxS));
      const leftPad = 82;
      const rightPad = 56;
      const plotW = width - leftPad - rightPad;
      const toX = (v) => leftPad + ((v - absMin) / (absMax - absMin || 1)) * plotW;
      const refVal = state.options.scaler === "minmax" ? 0.5 : 0;
      const refX = toX(refVal);

      let svg = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Scaled numeric feature range plot">`;
      svg += `<line x1="${refX.toFixed(1)}" y1="8" x2="${refX.toFixed(1)}" y2="${height - 20}" stroke="var(--scale-ink)" stroke-width="1.5" stroke-dasharray="3 3"/>`;

      features.forEach((f, i) => {
        const y = 16 + i * rowStep;
        const x1 = toX(f.minS);
        const x2 = toX(f.maxS);
        svg += `<text x="4" y="${y + 13}" fill="currentColor" font-family="IBM Plex Mono, monospace" font-size="11" font-weight="600">${escapeHtml(f.label)}</text>`;
        svg += `<line x1="${x1.toFixed(1)}" y1="${y + 9}" x2="${x2.toFixed(1)}" y2="${y + 9}" stroke="var(--scale-ink)" stroke-width="4" stroke-linecap="round"/>`;
        svg += `<circle cx="${x1.toFixed(1)}" cy="${y + 9}" r="3.5" fill="var(--scale-ink)"/>`;
        svg += `<circle cx="${x2.toFixed(1)}" cy="${y + 9}" r="3.5" fill="var(--scale-ink)"/>`;

        if (selectedItem) {
          const selS = selectedItem.scaled[`num__${f.key}`];
          const selX = toX(selS);
          svg += `<circle cx="${selX.toFixed(1)}" cy="${y + 9}" r="5.5" fill="var(--accent)" stroke="var(--bg-surface)" stroke-width="1.5"/>`;
        }
        svg += `<text x="${leftPad + plotW + 6}" y="${y + 13}" fill="var(--ink-muted)" font-family="IBM Plex Mono, monospace" font-size="10">${formatNum(f.minS, 1)}..${formatNum(f.maxS, 1)}</text>`;
      });

      svg += `<text x="${refX.toFixed(1)}" y="${height - 6}" text-anchor="middle" fill="var(--scale-ink)" font-family="IBM Plex Mono, monospace" font-size="10">${state.options.scaler === "minmax" ? "0.5" : "center = 0"}</text>`;
      svg += `</svg>`;
      container.innerHTML = svg;
    }
  }

  function renderInspector(pipelineResult) {
    const emptyEl = document.getElementById("inspector-empty");
    const detailEl = document.getElementById("inspector-detail");
    const item = pipelineResult.rows.find((r) => r._rowIdx === state.selectedRowIdx);

    if (!item) {
      emptyEl.hidden = false;
      detailEl.hidden = true;
      return;
    }

    emptyEl.hidden = true;
    detailEl.hidden = false;

    const labelCol = pipelineResult.droppedCols.find((c) => /name/i.test(c)) || pipelineResult.droppedCols[0];
    const rowTitle = labelCol && item.raw[labelCol] !== null ? `Row #${item._rowIdx}: ${item.raw[labelCol]}` : `Row #${item._rowIdx}`;

    const imputeSummary = pipelineResult.featureCols
      .filter((col) => item.imputedCols.includes(col))
      .map((col) => `${col}: NaN -> ${item.imputed[col]}`)
      .join(" | ");

    const encodedActive =
      state.options.encoder === "ordinal"
        ? pipelineResult.categoricalCols.map((c) => `${c}=${item.encoded[`cat__${c}`]}`).join(", ")
        : Object.entries(item.encoded)
            .filter(([, v]) => v === 1)
            .map(([k]) => k.replace("cat__", ""))
            .join(", ");

    const scaleLines = pipelineResult.numericCols.slice(0, 4).map((col) => {
      const st = pipelineResult.scalerStats[col];
      const outVal = item.scaled[`num__${col}`];
      if (state.options.scaler === "none") {
        return `${col}: ${formatNum(outVal, 3)} (unscaled)`;
      }
      return `${col}: (${formatNum(item.imputed[col], 2)} - ${formatNum(st.center, 2)}) / ${formatNum(st.scale, 2)} = ${formatNum(outVal, 3)}`;
    });

    detailEl.innerHTML = `
      <div class="trace-header">
        <span class="trace-name">${escapeHtml(rowTitle)}</span>
        ${state.options.testSize > 0 ? `<span class="split-badge ${item.split === "train" ? "split-train" : "split-test"}">${item.split.toUpperCase()}</span>` : ""}
      </div>
      <ul class="trace-list">
        <li class="trace-row">
          <div class="trace-row-top">
            <span>1. Target &amp; Dropped Columns</span>
            <span class="mono-num">${pipelineResult.targetCol ? `${pipelineResult.targetCol}=${item.targetVal ?? "NaN"}` : "No target"}</span>
          </div>
          <div class="trace-math">Dropped: ${pipelineResult.droppedCols.length ? escapeHtml(pipelineResult.droppedCols.join(", ")) : "none"}</div>
        </li>
        <li class="trace-row">
          <div class="trace-row-top">
            <span>2. Imputation (${state.options.numImputer} / ${state.options.catImputer})</span>
            <span class="mono-num">${item.imputedCols.length > 0 ? item.imputedCols.length + " filled" : "No NaNs"}</span>
          </div>
          <div class="trace-math">${escapeHtml(imputeSummary || "All selected feature cells were present.")}</div>
        </li>
        <li class="trace-row">
          <div class="trace-row-top">
            <span>3. Encoding (${state.options.encoder === "ordinal" ? "OrdinalEncoder" : "OneHotEncoder"})</span>
            <span class="mono-num">${pipelineResult.categoricalCols.length} cat cols</span>
          </div>
          <div class="trace-math">${escapeHtml(encodedActive || (pipelineResult.categoricalCols.length ? "none (unknown to train)" : "No categorical columns selected"))}</div>
        </li>
        <li class="trace-row">
          <div class="trace-row-top">
            <span>4. Scaling (${state.options.scaler})</span>
            <span class="mono-num">${pipelineResult.numericCols.length} num cols</span>
          </div>
          <div class="trace-math">${scaleLines.length ? scaleLines.map(escapeHtml).join("<br>") : "No numeric columns selected"}</div>
        </li>
      </ul>
    `;
  }

  function getActiveColabExport(datasetCtx, pipelineResult) {
    const baseName = sanitizeBaseFilename(datasetCtx.filename);
    const cleanedCsvName = `${baseName}_Cleaned_Dataset.csv`;
    if (state.sarvam.aiScript) {
      return {
        baseName,
        cleanedCsvName,
        cells: splitPythonIntoCells(state.sarvam.aiScript),
        fullScript: state.sarvam.aiScript,
        isSarvam: true
      };
    }
    const out = buildColabCells(pipelineResult, state.options);
    return { ...out, isSarvam: false };
  }

  function setColabStatus(message, kind, showOpenSettings) {
    const bar = document.getElementById("colab-gen-status");
    const textEl = document.getElementById("colab-gen-status-text");
    const openBtn = document.getElementById("open-settings-from-colab-btn");
    if (!message) {
      bar.hidden = true;
      bar.classList.remove("is-error", "is-success");
      openBtn.hidden = true;
      return;
    }
    bar.hidden = false;
    bar.classList.remove("is-error", "is-success");
    if (kind === "error") bar.classList.add("is-error");
    if (kind === "success") bar.classList.add("is-success");
    textEl.textContent = message;
    openBtn.hidden = !showOpenSettings;
  }

  function renderGeneratedColabCard(pipelineResult) {
    const copyBtn = document.getElementById("copy-generated-code-btn");
    const pyBtn = document.getElementById("download-generated-py-btn");
    const ipynbBtn = document.getElementById("download-generated-ipynb-btn");
    const cleanedBtn = document.getElementById("download-cleaned-btn");
    const sarvamBtn = document.getElementById("sarvam-generate-btn");
    const standardBtn = document.getElementById("standard-generate-btn");

    if (pipelineResult.featureCols.length === 0) {
      copyBtn.disabled = true;
      pyBtn.disabled = true;
      ipynbBtn.disabled = true;
      cleanedBtn.disabled = true;
      sarvamBtn.disabled = true;
      standardBtn.hidden = true;
      document.getElementById("generated-code-filename").textContent = "no_features_selected.py";
      document.getElementById("generated-code-meta").textContent = "Select at least 1 feature column above";
      document.getElementById("generated-python-code").textContent =
        "# Select at least one Numeric or Categorical Feature in 'Configure Columns & Preprocessing Choices' to generate Colab code.";
      return null;
    }

    copyBtn.disabled = false;
    pyBtn.disabled = false;
    ipynbBtn.disabled = false;
    cleanedBtn.disabled = false;
    sarvamBtn.disabled = state.sarvam.isGenerating;

    const colabOutput = getActiveColabExport(pipelineResult.datasetCtx, pipelineResult);
    standardBtn.hidden = !colabOutput.isSarvam;
    document.getElementById("generated-code-filename").textContent = colabOutput.isSarvam
      ? `${colabOutput.baseName}_sarvam_colab.py`
      : `${colabOutput.baseName}_colab.py`;
    document.getElementById("generated-code-meta").textContent = colabOutput.isSarvam
      ? `Sarvam AI (${state.sarvam.aiModelUsed || state.sarvam.model}) | All ${pipelineResult.datasetCtx.totalRowCount} rows`
      : `Standard Pipeline | All ${pipelineResult.datasetCtx.totalRowCount} rows | Output: ${colabOutput.cleanedCsvName}`;
    document.getElementById("generated-python-code").textContent = colabOutput.fullScript;
    return colabOutput;
  }

  async function generateWithSarvamAI() {
    if (state.sarvam.isGenerating) return;
    if (!state.sarvam.apiKey || !state.sarvam.apiKey.trim()) {
      setColabStatus("No Sarvam API key is saved. Open Settings to paste your Sarvam API key.", "error", true);
      return;
    }

    const datasetCtx = getActiveDataset();
    const pipelineResult = computePipeline(datasetCtx, state.columnRoles, state.options, state.leakageMode);
    if (pipelineResult.featureCols.length === 0) {
      setColabStatus("Select at least one numeric or categorical feature before generating code.", "error", false);
      return;
    }

    const sarvamBtn = document.getElementById("sarvam-generate-btn");
    const activeModel = state.sarvam.model || "sarvam-105b";
    const endpointVer = state.sarvam.endpoint === "v1" ? "v1" : "v2";
    const url = `https://api.sarvam.ai/${endpointVer}/chat/completions`;

    state.sarvam.isGenerating = true;
    sarvamBtn.disabled = true;
    sarvamBtn.textContent = "Generating...";
    setColabStatus(`Calling Sarvam AI (${activeModel}) to generate custom cleaning code...`, "info", false);

    try {
      const prompt = buildSarvamPrompt(pipelineResult, state.options);
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "api-subscription-key": state.sarvam.apiKey.trim()
        },
        body: JSON.stringify({
          model: activeModel,
          temperature: 0.2,
          messages: [
            {
              role: "system",
              content:
                "You are a senior Python data engineering instructor. Produce clean, complete, runnable Google Colab Python code using pandas and scikit-learn. Return only Python code with concise # Step comments and no markdown commentary."
            },
            {
              role: "user",
              content: prompt
            }
          ]
        })
      });

      if (!response.ok) {
        let errDetail = `HTTP ${response.status}`;
        try {
          const errJson = await response.json();
          if (errJson && (errJson.message || errJson.error?.message)) {
            errDetail = errJson.message || errJson.error.message;
          }
        } catch (_) {
          /* Ignore JSON parse error on error response */
        }
        if (response.status === 401 || response.status === 403) {
          throw new Error(`Sarvam API rejected the key (${errDetail}). Check your Sarvam API key in Settings.`);
        }
        throw new Error(`Sarvam API error (${errDetail}).`);
      }

      const data = await response.json();
      const rawContent = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
      const cleanedScript = stripCodeFences(rawContent);
      if (!cleanedScript) {
        throw new Error("Sarvam AI returned an empty response.");
      }

      state.sarvam.aiScript = cleanedScript;
      state.sarvam.aiModelUsed = activeModel;
      setColabStatus(`Generated custom Colab cleaning script with Sarvam AI (${activeModel}).`, "success", false);
      renderGeneratedColabCard(pipelineResult);
    } catch (err) {
      setColabStatus(err && err.message ? err.message : "Failed to call Sarvam AI.", "error", /key/i.test(err && err.message ? err.message : ""));
    } finally {
      state.sarvam.isGenerating = false;
      sarvamBtn.textContent = "Generate with Sarvam AI";
      renderGeneratedColabCard(pipelineResult);
    }
  }

  function renderWorkbench() {
    const bannerEl = document.getElementById("table-state-banner");
    try {
      bannerEl.hidden = true;
      bannerEl.classList.remove("is-error");

      const datasetCtx = getActiveDataset();
      const pipelineResult = computePipeline(datasetCtx, state.columnRoles, state.options, state.leakageMode);
      const stage = window.PIPELINE_STAGES[state.stageIndex];
      const filteredRows = getFilteredRows(pipelineResult);

      if (pipelineResult.featureCols.length === 0) {
        bannerEl.textContent = "Assign at least one Numeric or Categorical Feature inside Configure Columns to run preprocessing.";
        bannerEl.classList.add("is-error");
        bannerEl.hidden = false;
      } else if (pipelineResult.warnings.length > 0) {
        bannerEl.textContent = pipelineResult.warnings[0];
        bannerEl.hidden = false;
      } else {
        const cs = pipelineResult.cleaningStats;
        const notes = [];
        if (cs.removedDuplicates > 0) notes.push(`Removed ${cs.removedDuplicates} duplicate row(s)`);
        if (cs.droppedMissingTarget > 0) notes.push(`Dropped ${cs.droppedMissingTarget} row(s) missing target`);
        if (cs.clippedOutliers > 0) notes.push(`Clipped ${cs.clippedOutliers} outlier value(s) to 1.5x IQR`);
        if (cs.droppedOutlierRows > 0) notes.push(`Removed ${cs.droppedOutlierRows} outlier training row(s)`);
        if (notes.length > 0) {
          bannerEl.textContent = notes.join(" | ");
          bannerEl.hidden = false;
        }
      }

      renderHeroMetrics(pipelineResult);
      renderSchemaConfigPanel(datasetCtx, pipelineResult);
      renderStageStepper();

      document.getElementById("subset-description").textContent = datasetCtx.description;
      document.getElementById("stage-steps-ref").textContent = stage.stepsRef;
      document.getElementById("stage-title").textContent = stage.title;
      document.getElementById("stage-description").textContent = stage.summary;
      document.getElementById("leakage-badge").hidden = !state.leakageMode;

      const cols = getStageColumns(stage.id, pipelineResult);
      const nOutputCols = pipelineResult.numericCols.length + pipelineResult.encodedFeatureNames.length;
      let shapeText = "";
      let missingCount = 0;

      if (stage.id === "raw") {
        shapeText = `(${datasetCtx.rows.length}, ${datasetCtx.headers.length})`;
        missingCount = pipelineResult.rawMissingCount;
      } else if (stage.id === "select") {
        shapeText = pipelineResult.targetCol
          ? `X: (${datasetCtx.rows.length}, ${pipelineResult.featureCols.length}) | y: (${datasetCtx.rows.length},)`
          : `X: (${datasetCtx.rows.length}, ${pipelineResult.featureCols.length})`;
        missingCount = pipelineResult.featureMissingCount;
      } else if (stage.id === "split") {
        shapeText =
          state.options.testSize > 0
            ? `Train (${pipelineResult.trainCount}, ${pipelineResult.featureCols.length}) | Test (${pipelineResult.testCount}, ${pipelineResult.featureCols.length})`
            : `All (${pipelineResult.trainCount}, ${pipelineResult.featureCols.length})`;
        missingCount = pipelineResult.featureMissingCount;
      } else if (stage.id === "impute") {
        shapeText =
          state.options.testSize > 0
            ? `Train (${pipelineResult.trainCount}, ${pipelineResult.featureCols.length}) | Test (${pipelineResult.testCount}, ${pipelineResult.featureCols.length})`
            : `All (${pipelineResult.trainCount}, ${pipelineResult.featureCols.length})`;
        missingCount = 0;
      } else {
        shapeText =
          state.options.testSize > 0
            ? `Train (${pipelineResult.trainCount}, ${nOutputCols}) | Test (${pipelineResult.testCount}, ${nOutputCols})`
            : `All (${pipelineResult.trainCount}, ${nOutputCols})`;
        missingCount = 0;
      }

      document.getElementById("stat-shape").textContent = shapeText;
      document.getElementById("stat-missing").textContent = String(missingCount);

      const firstNum = pipelineResult.numericCols[0];
      const firstCat = pipelineResult.categoricalCols[0];
      document.getElementById("stat-num-label").textContent = firstNum
        ? `Train ${firstNum} (${state.options.numImputer})`
        : "Numeric Fill Value";
      document.getElementById("stat-age-median").textContent = firstNum
        ? formatNum(pipelineResult.numImputeValues[firstNum], 2)
        : "N/A";
      document.getElementById("stat-cat-label").textContent = firstCat
        ? `Train ${firstCat} (${state.options.catImputer === "constant" ? "constant" : "mode"})`
        : "Categorical Fill Value";
      document.getElementById("stat-embarked-mode").textContent = firstCat
        ? pipelineResult.catImputeValues[firstCat] || "N/A"
        : "N/A";

      // Pagination
      const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
      if (state.pageIndex >= totalPages) state.pageIndex = totalPages - 1;
      const start = state.pageIndex * PAGE_SIZE;
      const pageRows = filteredRows.slice(start, start + PAGE_SIZE);

      const paginationEl = document.getElementById("table-pagination");
      if (filteredRows.length > PAGE_SIZE) {
        paginationEl.hidden = false;
        document.getElementById("page-status-text").textContent = `Page ${state.pageIndex + 1} of ${totalPages} (${filteredRows.length} rows)`;
        document.getElementById("prev-page-btn").disabled = state.pageIndex === 0;
        document.getElementById("next-page-btn").disabled = state.pageIndex >= totalPages - 1;
      } else {
        paginationEl.hidden = true;
      }

      const thead = document.getElementById("dataset-thead");
      const tbody = document.getElementById("dataset-tbody");
      const emptyStateEl = document.getElementById("table-empty-state");
      const scrollEl = document.querySelector(".table-scroll-container");

      document.getElementById("visible-row-count").textContent =
        filteredRows.length > PAGE_SIZE
          ? `Showing ${start + 1} to ${start + pageRows.length} of ${filteredRows.length} rows`
          : `Showing ${filteredRows.length} of ${pipelineResult.rows.length} rows`;

      if (filteredRows.length === 0) {
        scrollEl.hidden = true;
        emptyStateEl.hidden = false;
        document.getElementById("empty-state-title").textContent = "No rows match this filter";
        document.getElementById("empty-state-desc").textContent = state.searchQuery.trim()
          ? `No rows matched "${state.searchQuery.trim()}". Clear the search box or reset filters.`
          : "No rows match the selected split/missing filter. Reset filters to inspect all rows.";
      } else {
        scrollEl.hidden = false;
        emptyStateEl.hidden = true;

        thead.innerHTML = `<tr>${cols
          .map((c) => {
            let cls = "";
            if (c.type === "target") cls = "col-target";
            else if (c.type === "encoded") cls = "col-encoded";
            return `<th scope="col" class="${cls}">${escapeHtml(c.label)}</th>`;
          })
          .join("")}</tr>`;

        const useImputed = state.stageIndex >= 3;
        tbody.innerHTML = pageRows
          .map((item) => {
            const isSelected = item._rowIdx === state.selectedRowIdx;
            const rowClasses = [
              item.split === "test" && state.stageIndex >= 2 && state.options.testSize > 0 ? "row-test" : "",
              isSelected ? "is-selected" : ""
            ]
              .filter(Boolean)
              .join(" ");

            const cells = cols
              .map((col) => {
                if (col.type === "split") {
                  return `<td><span class="split-badge ${item.split === "train" ? "split-train" : "split-test"}">${item.split}</span></td>`;
                }
                if (col.type === "rowIdx") {
                  return `<td class="mono-num">${item._rowIdx}</td>`;
                }
                if (col.type === "target") {
                  const tv = item.raw[col.key];
                  return tv === null || tv === undefined || tv === ""
                    ? `<td class="cell-nan">NaN</td>`
                    : `<td class="mono-num">${escapeHtml(String(tv))}</td>`;
                }
                if (col.type === "encoded") {
                  const v = item.encoded[col.key] ?? 0;
                  if (state.options.encoder === "ordinal") {
                    return `<td class="cell-encoded-1">${v}</td>`;
                  }
                  return `<td class="${v === 1 ? "cell-encoded-1" : "cell-encoded-0"}">${v}</td>`;
                }
                if (col.type === "scaled") {
                  const val = item.scaled[col.key];
                  const wasImputed = item.imputedCols.includes(col.baseCol);
                  const title = wasImputed ? `Imputed then scaled: ${formatNum(val, 3)}` : `Scaled value: ${formatNum(val, 3)}`;
                  return `<td class="cell-scaled" title="${title}">${formatNum(val, 3)}</td>`;
                }

                const sourceObj = useImputed ? item.imputed : item.raw;
                const val = sourceObj[col.key];
                if (val === null || val === undefined || val === "") {
                  return `<td class="cell-nan">NaN</td>`;
                }
                const wasImputed = useImputed && item.imputedCols.includes(col.key);
                if (wasImputed) {
                  return `<td class="cell-imputed" title="Imputed value">${escapeHtml(String(val))}</td>`;
                }
                if (stage.id === "raw" && col.type === "text") {
                  return `<td class="cell-dropped">${escapeHtml(String(val))}</td>`;
                }
                return `<td>${escapeHtml(String(val))}</td>`;
              })
              .join("");

            return `<tr data-row-idx="${item._rowIdx}" tabindex="0" class="${rowClasses}" aria-selected="${isSelected ? "true" : "false"}">${cells}</tr>`;
          })
          .join("");

        tbody.querySelectorAll("tr").forEach((tr) => {
          const selectRow = () => {
            state.selectedRowIdx = Number(tr.getAttribute("data-row-idx"));
            renderWorkbench();
          };
          tr.addEventListener("click", selectRow);
          tr.addEventListener("keydown", (e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              selectRow();
            }
          });
        });
      }

      renderScaleChart(stage.id, pipelineResult);
      renderInspector(pipelineResult);
      renderGeneratedColabCard(pipelineResult);
    } catch (err) {
      bannerEl.textContent = err && err.message ? err.message : "Unable to compute pipeline transformation. Check your CSV format or column roles.";
      bannerEl.classList.add("is-error");
      bannerEl.hidden = false;
    }
  }

  /* -------------------- Custom CSV File Loader -------------------- */
  let pendingUploadedFile = null;

  function readFileAsText(file) {
    if (file && typeof file.text === "function") {
      return file.text();
    }
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("FileReader failed."));
      reader.readAsText(file);
    });
  }

  function handleCsvFile(file) {
    const statusEl = document.getElementById("custom-file-status");
    const bannerEl = document.getElementById("table-state-banner");

    if (!file) {
      statusEl.textContent = "No CSV file selected yet. Choose or drop a .csv file first, then click Submit & Auto-Detect.";
      bannerEl.textContent = "Please choose or drop a .csv file before submitting.";
      bannerEl.classList.add("is-error");
      bannerEl.hidden = false;
      return;
    }

    pendingUploadedFile = file;
    const lowerName = file.name.toLowerCase();
    if (lowerName.endsWith(".xlsx") || lowerName.endsWith(".xls") || lowerName.endsWith(".numbers")) {
      bannerEl.textContent = `"${file.name}" is a spreadsheet workbook, not plain CSV. Export it as .csv from Excel, Numbers, or Google Sheets first.`;
      bannerEl.classList.add("is-error");
      bannerEl.hidden = false;
      return;
    }

    if (file.size > MAX_FILE_BYTES_WARN) {
      statusEl.textContent = `Reading large CSV "${file.name}" (${(file.size / (1024 * 1024)).toFixed(1)} MB)... Preview shows up to ${MAX_PREVIEW_ROWS} rows; generated Colab code cleans 100% of the file.`;
    } else {
      statusEl.textContent = `Loading "${file.name}"...`;
    }

    readFileAsText(file).then((text) => {
      try {
        const parsed = parseCsvText(text);
        state.customDataset = {
          filename: file.name,
          ...parsed
        };
        state.columnRoles = inferColumnRoles(parsed.headers, parsed.rows, false);

        // Reset filters so uploaded rows are always visible immediately
        state.splitFilter = "all";
        state.searchQuery = "";
        document.getElementById("split-filter").value = "all";
        document.getElementById("row-search").value = "";

        // Ensure "custom" option exists in #subset-select
        const subsetSel = document.getElementById("subset-select");
        let customOpt = subsetSel.querySelector('option[value="custom"]');
        if (!customOpt) {
          customOpt = document.createElement("option");
          customOpt.value = "custom";
          subsetSel.prepend(customOpt);
        }
        customOpt.textContent = `Uploaded: ${file.name} (${parsed.totalRowCount} rows)`;
        subsetSel.value = "custom";
        state.presetId = "custom";
        state.pageIndex = 0;
        state.selectedRowIdx = parsed.rows[0] ? parsed.rows[0]._rowIdx : null;

        document.getElementById("clear-custom-csv-btn").hidden = false;
        const sepLabel = parsed.delimiter === ";" ? " (semicolon-delimited)" : parsed.delimiter === "\t" ? " (tab-delimited)" : "";
        statusEl.textContent = parsed.truncatedForPreview
          ? `Loaded ${file.name}${sepLabel}: ${parsed.totalRowCount} total rows (previewing first ${parsed.rows.length} rows). Generated Colab code processes the complete dataset.`
          : `Loaded ${file.name}${sepLabel}: ${parsed.totalRowCount} rows, ${parsed.headers.length} columns auto-detected. Review column roles below or copy your Colab code.`;

        // Expand schema mapper automatically so user sees auto-detected roles
        const schemaPanel = document.getElementById("schema-config-panel");
        const schemaBtn = document.getElementById("schema-config-toggle");
        schemaPanel.hidden = false;
        schemaBtn.setAttribute("aria-expanded", "true");

        invalidateAiCode();
        renderWorkbench();
      } catch (err) {
        statusEl.textContent = `Could not parse "${file.name}". Fix the CSV or choose another file.`;
        bannerEl.textContent = err.message;
        bannerEl.classList.add("is-error");
        bannerEl.hidden = false;
      }
    }).catch(() => {
      bannerEl.textContent = `Failed to read "${file.name}".`;
      bannerEl.classList.add("is-error");
      bannerEl.hidden = false;
    });
  }

  /* -------------------- Step-by-Step Colab Guide -------------------- */
  function renderLibraryDrawer() {
    const list = document.getElementById("library-ref-list");
    list.innerHTML = window.LIBRARIES_TABLE.map(
      (lib) => `
      <li>
        <span class="lib-mini-name">${escapeHtml(lib.name)}</span>
        <span class="lib-mini-purpose">${escapeHtml(lib.purpose)}</span>
      </li>`
    ).join("");
  }

  function updateProgressUI() {
    const total = 26;
    const count = state.completedSteps.size;
    const pct = Math.round((count / total) * 100);
    document.getElementById("header-progress-text").textContent = `${count} / ${total} steps`;
    document.getElementById("sidebar-progress-count").textContent = `${count} / ${total}`;
    const bar = document.getElementById("guide-progressbar");
    bar.setAttribute("aria-valuenow", String(count));
    document.getElementById("guide-progress-fill").style.width = `${pct}%`;
  }

  function saveCompletedSteps() {
    try {
      localStorage.setItem(STORAGE_PROGRESS_KEY, JSON.stringify(Array.from(state.completedSteps)));
    } catch (_) {
      /* Ignore storage quota errors */
    }
  }

  function loadCompletedSteps() {
    try {
      const raw = localStorage.getItem(STORAGE_PROGRESS_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        parsed.forEach((n) => state.completedSteps.add(Number(n)));
      }
    } catch (_) {
      /* Ignore malformed storage */
    }
  }

  function copyTextWithFeedback(text, btn, defaultLabel) {
    const markCopied = () => {
      btn.textContent = "Copied";
      setTimeout(() => {
        btn.textContent = defaultLabel;
      }, 1600);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(markCopied).catch(() => fallbackCopy(text, markCopied));
    } else {
      fallbackCopy(text, markCopied);
    }
  }

  function fallbackCopy(text, done) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    document.body.removeChild(ta);
    done();
  }

  function renderGuideSteps() {
    const container = document.getElementById("guide-steps-container");
    const partsToRender =
      state.activePartFilter === "all"
        ? window.PRACTICAL_PARTS
        : window.PRACTICAL_PARTS.filter((p) => p.id === state.activePartFilter);

    container.innerHTML = partsToRender
      .map((part) => {
        const stepsHtml = part.steps
          .map((step) => {
            const isChecked = state.completedSteps.has(step.num);
            const codeBlock = step.code
              ? `
              <div class="code-block-wrap">
                <div class="code-block-bar">
                  <span>${step.codeLang === "python" ? "Colab Python Cell" : "Notebook Filename"}</span>
                  <button type="button" class="copy-code-btn" data-step-num="${step.num}">Copy Code</button>
                </div>
                <pre><code>${escapeHtml(step.code)}</code></pre>
              </div>`
              : "";

            const expectedHtml = step.expectedOutput
              ? `<div class="expected-output"><strong>Expected output:</strong> ${escapeHtml(step.expectedOutput)}</div>`
              : "";

            const notesHtml =
              step.notes && step.notes.length
                ? `<ul class="step-notes">${step.notes.map((n) => `<li>${escapeHtml(n)}</li>`).join("")}</ul>`
                : "";

            const stageBtnHtml = step.stageLink
              ? `<div class="step-actions-row">
                  <button type="button" class="btn btn-ghost btn-sm jump-stage-btn" data-stage-id="${step.stageLink}">
                    View Effect in Workbench
                  </button>
                </div>`
              : "";

            return `
              <article class="step-card ${isChecked ? "is-completed" : ""}" id="step-${step.num}">
                <div class="step-top-row">
                  <div class="step-title-wrap">
                    <span class="step-number">Step ${step.num}</span>
                    <h3>${escapeHtml(step.title)}</h3>
                  </div>
                  <label class="step-check-label" for="check-step-${step.num}">
                    <input type="checkbox" id="check-step-${step.num}" class="step-checkbox" data-step-num="${step.num}" ${isChecked ? "checked" : ""}>
                    <span>${isChecked ? "Completed" : "Mark done"}</span>
                  </label>
                </div>
                <p class="step-body">${escapeHtml(step.body)}</p>
                ${codeBlock}
                ${expectedHtml}
                ${notesHtml}
                ${stageBtnHtml}
              </article>`;
          })
          .join("");

        return `
          <section class="part-block" id="${part.id}">
            <div class="part-header">
              <div class="part-header-top">
                <span class="part-code">${escapeHtml(part.code)}</span>
                <span class="phase-label">${escapeHtml(part.phase)}</span>
              </div>
              <h2>${escapeHtml(part.title)}</h2>
              <p>${escapeHtml(part.description)}</p>
            </div>
            ${stepsHtml}
          </section>`;
      })
      .join("");

    container.querySelectorAll(".step-checkbox").forEach((cb) => {
      cb.addEventListener("change", (e) => {
        const num = Number(e.target.getAttribute("data-step-num"));
        const card = document.getElementById(`step-${num}`);
        const labelText = e.target.parentElement.querySelector("span");
        if (e.target.checked) {
          state.completedSteps.add(num);
          card.classList.add("is-completed");
          labelText.textContent = "Completed";
        } else {
          state.completedSteps.delete(num);
          card.classList.remove("is-completed");
          labelText.textContent = "Mark done";
        }
        saveCompletedSteps();
        updateProgressUI();
      });
    });

    const stepLookup = new Map();
    window.PRACTICAL_PARTS.forEach((p) => p.steps.forEach((s) => stepLookup.set(s.num, s)));

    container.querySelectorAll(".copy-code-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const num = Number(btn.getAttribute("data-step-num"));
        const step = stepLookup.get(num);
        if (step && step.code) {
          copyTextWithFeedback(step.code, btn, "Copy Code");
        }
      });
    });

    container.querySelectorAll(".jump-stage-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const stageId = btn.getAttribute("data-stage-id");
        const idx = window.PIPELINE_STAGES.findIndex((s) => s.id === stageId);
        if (idx !== -1) {
          state.stageIndex = idx;
          renderWorkbench();
          document.getElementById("lab-workbench").scrollIntoView({ behavior: "smooth" });
        }
      });
    });
  }

  /* -------------------- Viva Review -------------------- */
  function renderViva() {
    const grid = document.getElementById("viva-list");
    grid.innerHTML = window.VIVA_QUESTIONS.map((item, idx) => {
      const open = state.allVivaExpanded;
      return `
        <article class="viva-card">
          <button type="button" class="viva-toggle-btn" aria-expanded="${open ? "true" : "false"}" aria-controls="viva-ans-${idx}">
            <span>${escapeHtml(item.q)}</span>
            <span class="viva-chevron" aria-hidden="true">${open ? "-" : "+"}</span>
          </button>
          <div id="viva-ans-${idx}" class="viva-answer" ${open ? "" : "hidden"}>
            ${escapeHtml(item.a)}
          </div>
        </article>`;
    }).join("");

    grid.querySelectorAll(".viva-toggle-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const ansId = btn.getAttribute("aria-controls");
        const ansEl = document.getElementById(ansId);
        const expanded = btn.getAttribute("aria-expanded") === "true";
        btn.setAttribute("aria-expanded", expanded ? "false" : "true");
        btn.querySelector(".viva-chevron").textContent = expanded ? "+" : "-";
        ansEl.hidden = expanded;
      });
    });
  }

  /* -------------------- Download Helpers -------------------- */
  function csvCell(val) {
    if (val === null || val === undefined) return "";
    const str = String(val);
    if (str.includes(",") || str.includes('"') || str.includes("\n")) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  function triggerDownload(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType || "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  function downloadRawSubsetCsv() {
    const lines = [TITANIC_HEADERS.join(",")];
    window.TITANIC_RECORDS.forEach((r) => {
      lines.push(TITANIC_HEADERS.map((h) => csvCell(r[h])).join(","));
    });
    triggerDownload("Titanic_Dataset_Subset30.csv", lines.join("\n"));
  }

  function downloadCleanedTrainCsv() {
    const datasetCtx = getActiveDataset();
    const pipelineResult = computePipeline(datasetCtx, state.columnRoles, state.options, state.leakageMode);
    const trainRows = pipelineResult.rows.filter((r) => r.split === "train");
    const numHeaders = pipelineResult.numericCols.map((c) => `num__${c}`);
    const featureHeaders = [...numHeaders, ...pipelineResult.encodedFeatureNames];
    const exportHeaders =
      state.options.includeTarget && pipelineResult.targetCol
        ? [...featureHeaders, pipelineResult.targetCol]
        : featureHeaders;

    const lines = [exportHeaders.map(csvCell).join(",")];
    trainRows.forEach((r) => {
      const rowVals = exportHeaders.map((col) => {
        if (col === pipelineResult.targetCol) return csvCell(r.targetVal);
        if (col.startsWith("num__")) return formatNum(r.scaled[col], 6);
        return r.encoded[col] ?? 0;
      });
      lines.push(rowVals.join(","));
    });
    const baseName = sanitizeBaseFilename(datasetCtx.filename);
    triggerDownload(`${baseName}_Cleaned_Dataset.csv`, lines.join("\n"));
  }

  /* -------------------- Theme & Settings Management -------------------- */
  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    const isDark = theme === "dark";
    const lightBtn = document.getElementById("theme-light-btn");
    const darkBtn = document.getElementById("theme-dark-btn");
    if (lightBtn) lightBtn.setAttribute("aria-pressed", isDark ? "false" : "true");
    if (darkBtn) darkBtn.setAttribute("aria-pressed", isDark ? "true" : "false");
    try {
      localStorage.setItem(STORAGE_THEME_KEY, theme);
    } catch (_) {
      /* Ignore storage error */
    }
  }

  function initTheme() {
    let saved = null;
    try {
      saved = localStorage.getItem(STORAGE_THEME_KEY);
    } catch (_) {
      saved = null;
    }
    if (saved === "dark" || saved === "light") {
      applyTheme(saved);
    } else if (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) {
      applyTheme("dark");
    } else {
      applyTheme("light");
    }
  }

  function loadSarvamSettings() {
    try {
      state.sarvam.apiKey = localStorage.getItem(STORAGE_SARVAM_KEY) || "";
      state.sarvam.model = localStorage.getItem(STORAGE_SARVAM_MODEL) || "sarvam-105b";
      state.sarvam.endpoint = localStorage.getItem(STORAGE_SARVAM_ENDPOINT) || "v2";
    } catch (_) {
      state.sarvam.apiKey = "";
      state.sarvam.model = "sarvam-105b";
      state.sarvam.endpoint = "v2";
    }
  }

  function syncSettingsFormUI() {
    const keyInput = document.getElementById("sarvam-api-key-input");
    const modelSel = document.getElementById("sarvam-model-select");
    const customWrap = document.getElementById("sarvam-custom-model-wrap");
    const customInput = document.getElementById("sarvam-custom-model-input");
    const endpointSel = document.getElementById("sarvam-endpoint-select");
    const statusEl = document.getElementById("settings-key-status");

    keyInput.value = state.sarvam.apiKey;
    endpointSel.value = state.sarvam.endpoint;
    if (state.sarvam.model === "sarvam-105b" || state.sarvam.model === "sarvam-105b-conversations") {
      modelSel.value = state.sarvam.model;
      customWrap.hidden = true;
      customInput.value = "";
    } else {
      modelSel.value = "custom";
      customWrap.hidden = false;
      customInput.value = state.sarvam.model;
    }

    statusEl.textContent = state.sarvam.apiKey
      ? `Sarvam API key saved in browser (${state.sarvam.model} via /${state.sarvam.endpoint}).`
      : "No Sarvam API key saved (standard deterministic generator active).";
  }

  let settingsReturnFocusEl = null;

  function openSettingsDialog(triggerEl) {
    settingsReturnFocusEl = triggerEl || document.getElementById("settings-btn");
    syncSettingsFormUI();
    const dialog = document.getElementById("settings-dialog");
    if (typeof dialog.showModal === "function") {
      dialog.showModal();
    } else {
      dialog.setAttribute("open", "");
    }
  }

  function closeSettingsDialog() {
    const dialog = document.getElementById("settings-dialog");
    if (typeof dialog.close === "function" && dialog.open) {
      dialog.close();
    } else {
      dialog.removeAttribute("open");
    }
    if (settingsReturnFocusEl && typeof settingsReturnFocusEl.focus === "function") {
      settingsReturnFocusEl.focus();
    }
  }

  function invalidateAiCode() {
    if (state.sarvam.aiScript) {
      state.sarvam.aiScript = null;
      state.sarvam.aiModelUsed = null;
      setColabStatus("Settings changed. Reverted to standard generator; click Generate with Sarvam AI to regenerate.", "info", false);
    }
  }

  /* -------------------- Initialization -------------------- */
  function init() {
    initTheme();
    loadSarvamSettings();
    loadCompletedSteps();
    updateProgressUI();
    renderLibraryDrawer();
    renderGuideSteps();
    renderViva();

    const initialCtx = getActiveDataset();
    state.columnRoles = inferColumnRoles(initialCtx.headers, initialCtx.rows, true);
    state.selectedRowIdx = 3; // Passenger ID 6 (Moran) in curated15
    renderWorkbench();

    // Settings dialog & Light/Dark controls
    const settingsDialog = document.getElementById("settings-dialog");
    document.getElementById("settings-btn").addEventListener("click", (e) => {
      openSettingsDialog(e.currentTarget);
    });
    document.getElementById("mobile-settings-btn").addEventListener("click", (e) => {
      document.getElementById("mobile-menu-btn").setAttribute("aria-expanded", "false");
      document.getElementById("mobile-drawer").hidden = true;
      openSettingsDialog(e.currentTarget);
    });
    document.getElementById("open-settings-from-colab-btn").addEventListener("click", (e) => {
      openSettingsDialog(e.currentTarget);
    });
    document.getElementById("close-settings-btn").addEventListener("click", closeSettingsDialog);

    settingsDialog.addEventListener("click", (e) => {
      if (e.target === settingsDialog) closeSettingsDialog();
    });
    settingsDialog.addEventListener("close", () => {
      if (settingsReturnFocusEl && typeof settingsReturnFocusEl.focus === "function") {
        settingsReturnFocusEl.focus();
      }
    });

    document.getElementById("theme-light-btn").addEventListener("click", () => applyTheme("light"));
    document.getElementById("theme-dark-btn").addEventListener("click", () => applyTheme("dark"));

    document.getElementById("toggle-sarvam-key-btn").addEventListener("click", (e) => {
      const keyInput = document.getElementById("sarvam-api-key-input");
      const show = keyInput.type === "password";
      keyInput.type = show ? "text" : "password";
      e.currentTarget.textContent = show ? "Hide" : "Show";
      e.currentTarget.setAttribute("aria-pressed", show ? "true" : "false");
    });

    document.getElementById("sarvam-model-select").addEventListener("change", (e) => {
      document.getElementById("sarvam-custom-model-wrap").hidden = e.target.value !== "custom";
    });

    document.getElementById("clear-sarvam-key-btn").addEventListener("click", () => {
      state.sarvam.apiKey = "";
      document.getElementById("sarvam-api-key-input").value = "";
      try {
        localStorage.removeItem(STORAGE_SARVAM_KEY);
      } catch (_) {
        /* Ignore storage error */
      }
      syncSettingsFormUI();
    });

    document.getElementById("settings-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const keyVal = document.getElementById("sarvam-api-key-input").value.trim();
      const selModel = document.getElementById("sarvam-model-select").value;
      const customModel = document.getElementById("sarvam-custom-model-input").value.trim();
      const chosenModel = selModel === "custom" ? (customModel || "sarvam-105b") : selModel;
      const chosenEndpoint = document.getElementById("sarvam-endpoint-select").value;

      state.sarvam.apiKey = keyVal;
      state.sarvam.model = chosenModel;
      state.sarvam.endpoint = chosenEndpoint;

      try {
        if (keyVal) localStorage.setItem(STORAGE_SARVAM_KEY, keyVal);
        else localStorage.removeItem(STORAGE_SARVAM_KEY);
        localStorage.setItem(STORAGE_SARVAM_MODEL, chosenModel);
        localStorage.setItem(STORAGE_SARVAM_ENDPOINT, chosenEndpoint);
      } catch (_) {
        /* Ignore storage error */
      }

      syncSettingsFormUI();
      setColabStatus(
        keyVal
          ? `Sarvam settings saved (${chosenModel}). Click Generate with Sarvam AI to create custom code.`
          : "Settings saved. No Sarvam API key stored.",
        "info",
        false
      );
      closeSettingsDialog();
    });

    // Mobile drawer
    const menuBtn = document.getElementById("mobile-menu-btn");
    const drawer = document.getElementById("mobile-drawer");
    menuBtn.addEventListener("click", () => {
      const isOpen = menuBtn.getAttribute("aria-expanded") === "true";
      menuBtn.setAttribute("aria-expanded", isOpen ? "false" : "true");
      drawer.hidden = isOpen;
    });
    drawer.querySelectorAll("a").forEach((link) => {
      link.addEventListener("click", () => {
        menuBtn.setAttribute("aria-expanded", "false");
        drawer.hidden = true;
      });
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !drawer.hidden) {
        menuBtn.setAttribute("aria-expanded", "false");
        drawer.hidden = true;
        menuBtn.focus();
      }
    });

    // Custom CSV upload (file input, drag-and-drop, and explicit form submit)
    const fileInput = document.getElementById("custom-csv-input");
    const uploadForm = document.getElementById("csv-upload-form");

    fileInput.addEventListener("change", (e) => {
      if (e.target.files && e.target.files[0]) {
        handleCsvFile(e.target.files[0]);
      }
    });

    uploadForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const selectedFile = (fileInput.files && fileInput.files[0]) || pendingUploadedFile;
      handleCsvFile(selectedFile);
    });

    // Prevent browser from opening dropped CSV outside dropzone
    window.addEventListener("dragover", (e) => {
      e.preventDefault();
    });
    window.addEventListener("drop", (e) => {
      e.preventDefault();
    });

    uploadForm.addEventListener("dragover", (e) => {
      e.preventDefault();
      uploadForm.classList.add("is-dragover");
    });
    uploadForm.addEventListener("dragleave", () => {
      uploadForm.classList.remove("is-dragover");
    });
    uploadForm.addEventListener("drop", (e) => {
      e.preventDefault();
      e.stopPropagation();
      uploadForm.classList.remove("is-dragover");
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
        const dropped = e.dataTransfer.files[0];
        pendingUploadedFile = dropped;
        try {
          const dt = new DataTransfer();
          dt.items.add(dropped);
          fileInput.files = dt.files;
        } catch (_) {
          /* Ignore read-only fileInput.files on older browsers */
        }
        handleCsvFile(dropped);
      }
    });

    document.getElementById("clear-custom-csv-btn").addEventListener("click", () => {
      state.customDataset = null;
      state.presetId = "curated15";
      pendingUploadedFile = null;
      fileInput.value = "";
      const subsetSel = document.getElementById("subset-select");
      const customOpt = subsetSel.querySelector('option[value="custom"]');
      if (customOpt) customOpt.remove();
      subsetSel.value = "curated15";
      document.getElementById("clear-custom-csv-btn").hidden = true;
      document.getElementById("custom-file-status").innerHTML =
        'Currently viewing built-in Titanic subset. Choose or drop a <code>.csv</code> file, then review auto-detected columns or click <strong>Submit &amp; Auto-Detect</strong>.';

      const ctx = getActiveDataset();
      state.columnRoles = inferColumnRoles(ctx.headers, ctx.rows, true);
      state.pageIndex = 0;
      state.selectedRowIdx = 3;
      invalidateAiCode();
      renderWorkbench();
    });

    // Schema config toggle & strategy controls
    document.getElementById("schema-config-toggle").addEventListener("click", (e) => {
      const panel = document.getElementById("schema-config-panel");
      const isOpen = e.currentTarget.getAttribute("aria-expanded") === "true";
      e.currentTarget.setAttribute("aria-expanded", isOpen ? "false" : "true");
      panel.hidden = isOpen;
    });

    document.getElementById("auto-detect-roles-btn").addEventListener("click", () => {
      const ctx = getActiveDataset();
      state.columnRoles = inferColumnRoles(ctx.headers, ctx.rows, !ctx.isCustom);
      state.pageIndex = 0;
      invalidateAiCode();
      renderWorkbench();
    });

    document.getElementById("opt-num-imputer").addEventListener("change", (e) => {
      state.options.numImputer = e.target.value;
      invalidateAiCode();
      renderWorkbench();
    });
    document.getElementById("opt-cat-imputer").addEventListener("change", (e) => {
      state.options.catImputer = e.target.value;
      invalidateAiCode();
      renderWorkbench();
    });
    document.getElementById("opt-scaler").addEventListener("change", (e) => {
      state.options.scaler = e.target.value;
      invalidateAiCode();
      renderWorkbench();
    });
    document.getElementById("opt-encoder").addEventListener("change", (e) => {
      state.options.encoder = e.target.value;
      invalidateAiCode();
      renderWorkbench();
    });
    document.getElementById("opt-test-size").addEventListener("change", (e) => {
      state.options.testSize = Number(e.target.value);
      state.pageIndex = 0;
      invalidateAiCode();
      renderWorkbench();
    });
    document.getElementById("opt-include-target").addEventListener("change", (e) => {
      state.options.includeTarget = e.target.checked;
      invalidateAiCode();
      renderWorkbench();
    });

    // Expanded Data Cleaning controls
    document.getElementById("opt-drop-duplicates").addEventListener("change", (e) => {
      state.options.dropDuplicates = e.target.checked;
      state.pageIndex = 0;
      invalidateAiCode();
      renderWorkbench();
    });
    document.getElementById("opt-trim-whitespace").addEventListener("change", (e) => {
      state.options.trimWhitespace = e.target.checked;
      invalidateAiCode();
      renderWorkbench();
    });
    document.getElementById("opt-lowercase-cats").addEventListener("change", (e) => {
      state.options.lowercaseCats = e.target.checked;
      invalidateAiCode();
      renderWorkbench();
    });
    document.getElementById("opt-drop-missing-target").addEventListener("change", (e) => {
      state.options.dropMissingTarget = e.target.checked;
      state.pageIndex = 0;
      invalidateAiCode();
      renderWorkbench();
    });
    document.getElementById("opt-drop-high-missing").addEventListener("change", (e) => {
      state.options.dropHighMissing = Number(e.target.value);
      invalidateAiCode();
      renderWorkbench();
    });
    document.getElementById("opt-outliers").addEventListener("change", (e) => {
      state.options.outliers = e.target.value;
      state.pageIndex = 0;
      invalidateAiCode();
      renderWorkbench();
    });
    document.getElementById("custom-cleaning-notes").addEventListener("input", (e) => {
      state.options.customCleaningNotes = e.target.value;
    });

    // Workbench controls
    document.getElementById("subset-select").addEventListener("change", (e) => {
      state.presetId = e.target.value;
      const ctx = getActiveDataset();
      state.columnRoles = inferColumnRoles(ctx.headers, ctx.rows, !ctx.isCustom);
      state.pageIndex = 0;
      state.selectedRowIdx = ctx.rows[0] ? ctx.rows[0]._rowIdx : null;
      invalidateAiCode();
      renderWorkbench();
    });

    document.getElementById("split-filter").addEventListener("change", (e) => {
      state.splitFilter = e.target.value;
      state.pageIndex = 0;
      renderWorkbench();
    });

    document.getElementById("row-search").addEventListener("input", (e) => {
      state.searchQuery = e.target.value;
      state.pageIndex = 0;
      renderWorkbench();
    });

    document.getElementById("leakage-toggle").addEventListener("click", (e) => {
      state.leakageMode = !state.leakageMode;
      e.currentTarget.setAttribute("aria-pressed", state.leakageMode ? "true" : "false");
      document.getElementById("leakage-toggle-label").textContent = state.leakageMode
        ? "Leakage Bug: Fit on ALL rows"
        : "Correct: Fit on X_train only";
      renderWorkbench();
    });

    document.getElementById("prev-stage-btn").addEventListener("click", () => {
      if (state.stageIndex > 0) {
        state.stageIndex--;
        renderWorkbench();
      }
    });
    document.getElementById("next-stage-btn").addEventListener("click", () => {
      if (state.stageIndex < window.PIPELINE_STAGES.length - 1) {
        state.stageIndex++;
        renderWorkbench();
      }
    });

    document.getElementById("prev-page-btn").addEventListener("click", () => {
      if (state.pageIndex > 0) {
        state.pageIndex--;
        renderWorkbench();
      }
    });
    document.getElementById("next-page-btn").addEventListener("click", () => {
      state.pageIndex++;
      renderWorkbench();
    });

    document.getElementById("reset-filters-btn").addEventListener("click", () => {
      state.splitFilter = "all";
      state.searchQuery = "";
      state.pageIndex = 0;
      document.getElementById("split-filter").value = "all";
      document.getElementById("row-search").value = "";
      renderWorkbench();
    });

    // Generated Colab Code actions
    document.getElementById("colab-load-mode").addEventListener("change", (e) => {
      state.options.colabLoadMode = e.target.value;
      invalidateAiCode();
      renderWorkbench();
    });

    document.getElementById("sarvam-generate-btn").addEventListener("click", generateWithSarvamAI);

    document.getElementById("standard-generate-btn").addEventListener("click", () => {
      state.sarvam.aiScript = null;
      state.sarvam.aiModelUsed = null;
      setColabStatus("Switched back to deterministic Practical 1 pipeline code.", "info", false);
      renderWorkbench();
    });

    document.getElementById("copy-generated-code-btn").addEventListener("click", (e) => {
      const ctx = getActiveDataset();
      const res = computePipeline(ctx, state.columnRoles, state.options, state.leakageMode);
      const colabOut = getActiveColabExport(ctx, res);
      copyTextWithFeedback(colabOut.fullScript, e.currentTarget, "Copy Python Code");
    });

    document.getElementById("download-generated-py-btn").addEventListener("click", () => {
      const ctx = getActiveDataset();
      const res = computePipeline(ctx, state.columnRoles, state.options, state.leakageMode);
      const colabOut = getActiveColabExport(ctx, res);
      const suffix = colabOut.isSarvam ? "sarvam_colab.py" : "colab.py";
      triggerDownload(`${colabOut.baseName}_${suffix}`, colabOut.fullScript, "text/x-python;charset=utf-8;");
    });

    document.getElementById("download-generated-ipynb-btn").addEventListener("click", () => {
      const ctx = getActiveDataset();
      const res = computePipeline(ctx, state.columnRoles, state.options, state.leakageMode);
      const colabOut = getActiveColabExport(ctx, res);
      const ipynbStr = buildIpynbString(colabOut, ctx);
      const suffix = colabOut.isSarvam ? "sarvam_colab.ipynb" : "colab.ipynb";
      triggerDownload(`${colabOut.baseName}_${suffix}`, ipynbStr, "application/x-ipynb+json;charset=utf-8;");
    });

    // CSV Downloads
    document.getElementById("download-raw-subset-btn").addEventListener("click", downloadRawSubsetCsv);
    document.getElementById("download-cleaned-btn").addEventListener("click", downloadCleanedTrainCsv);

    // Part filter navigation
    document.querySelectorAll(".part-nav-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".part-nav-btn").forEach((b) => b.classList.remove("is-active"));
        btn.classList.add("is-active");
        state.activePartFilter = btn.getAttribute("data-part");
        renderGuideSteps();
      });
    });

    document.getElementById("reset-progress-btn").addEventListener("click", () => {
      state.completedSteps.clear();
      saveCompletedSteps();
      updateProgressUI();
      renderGuideSteps();
    });

    document.getElementById("toggle-all-answers-btn").addEventListener("click", (e) => {
      state.allVivaExpanded = !state.allVivaExpanded;
      e.currentTarget.textContent = state.allVivaExpanded ? "Hide All Answers" : "Reveal All Answers";
      renderViva();
    });
  }

  document.addEventListener("DOMContentLoaded", init);
})();
