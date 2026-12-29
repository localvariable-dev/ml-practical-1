(function () {
  "use strict";

  const STORAGE_THEME_KEY = "ml_p1_theme";
  const STORAGE_PROGRESS_KEY = "ml_p1_completed_steps";

  const state = {
    presetId: "curated15",
    stageIndex: 0,
    splitFilter: "all",
    searchQuery: "",
    leakageMode: false,
    selectedPassengerId: null,
    activePartFilter: "all",
    allVivaExpanded: false,
    completedSteps: new Set()
  };

  const NUMERIC_COLS = ["age", "sibSp", "parch", "fare"];
  const CATEGORICAL_COLS = ["pclass", "sex", "embarked"];

  /* Deterministic seeded PRNG (Mulberry32) so stratified split is reproducible */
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

  function computeMedian(values) {
    const valid = values.filter((v) => v !== null && v !== undefined && !Number.isNaN(v)).slice().sort((a, b) => a - b);
    if (valid.length === 0) return 0;
    const mid = Math.floor(valid.length / 2);
    if (valid.length % 2 === 1) return valid[mid];
    return (valid[mid - 1] + valid[mid]) / 2;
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

  function computeMeanAndStd(values) {
    if (values.length === 0) return { mean: 0, std: 1 };
    const mean = values.reduce((acc, v) => acc + v, 0) / values.length;
    const variance = values.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) / values.length;
    const std = Math.sqrt(variance);
    return { mean, std: std === 0 ? 1 : std };
  }

  function formatNum(val, decimals) {
    if (val === null || val === undefined || Number.isNaN(val)) return "NaN";
    return Number(val).toFixed(decimals);
  }

  /* Core Scikit-learn Pipeline Simulation on Real Subset */
  function computePipeline(presetId, leakageMode) {
    const preset = window.SUBSET_PRESETS[presetId] || window.SUBSET_PRESETS.curated15;
    const idSet = new Set(preset.ids);
    const rawRows = window.TITANIC_RECORDS.filter((r) => idSet.has(r.passengerId));

    // Stratified 80/20 split (random_state=42, stratify=y)
    const rng = createRng(42);
    const class0 = shuffleWithRng(rawRows.filter((r) => r.survived === 0), rng);
    const class1 = shuffleWithRng(rawRows.filter((r) => r.survived === 1), rng);

    const totalTest = Math.round(rawRows.length * 0.2);
    const testCount0 = Math.round((class0.length / rawRows.length) * totalTest);
    const testCount1 = totalTest - testCount0;

    const testIds = new Set([
      ...class0.slice(0, testCount0).map((r) => r.passengerId),
      ...class1.slice(0, testCount1).map((r) => r.passengerId)
    ]);

    const rowsWithSplit = rawRows.map((row) => ({
      ...row,
      split: testIds.has(row.passengerId) ? "test" : "train"
    }));

    const trainRows = rowsWithSplit.filter((r) => r.split === "train");
    const testRows = rowsWithSplit.filter((r) => r.split === "test");
    const fitRows = leakageMode ? rowsWithSplit : trainRows;

    // Fit SimpleImputer (median for numeric, most_frequent for categorical)
    const numMedians = {};
    for (const col of NUMERIC_COLS) {
      numMedians[col] = computeMedian(fitRows.map((r) => r[col]));
    }
    const catModes = {};
    for (const col of CATEGORICAL_COLS) {
      catModes[col] = computeMode(fitRows.map((r) => r[col]));
    }

    // Impute all rows using learned medians/modes
    const imputedRows = rowsWithSplit.map((row) => {
      const imputed = { ...row, imputedCols: [] };
      for (const col of NUMERIC_COLS) {
        if (row[col] === null || row[col] === undefined) {
          imputed[col] = numMedians[col];
          imputed.imputedCols.push(col);
        }
      }
      for (const col of CATEGORICAL_COLS) {
        if (row[col] === null || row[col] === undefined || row[col] === "") {
          imputed[col] = col === "pclass" ? Number(catModes[col]) : catModes[col];
          imputed.imputedCols.push(col);
        }
      }
      return imputed;
    });

    // Fit OneHotEncoder categories on imputed fitRows
    const fitImputed = imputedRows.filter((r) => (leakageMode ? true : r.split === "train"));
    const encoderCategories = {};
    const encodedFeatureNames = [];
    for (const col of CATEGORICAL_COLS) {
      const uniqueVals = Array.from(new Set(fitImputed.map((r) => String(r[col])))).sort((a, b) => {
        if (col === "pclass") return Number(a) - Number(b);
        return a.localeCompare(b);
      });
      encoderCategories[col] = uniqueVals;
      for (const val of uniqueVals) {
        encodedFeatureNames.push(`cat__${col}_${val}`);
      }
    }

    // Fit StandardScaler (mean & pop std on imputed fitRows)
    const scalerStats = {};
    for (const col of NUMERIC_COLS) {
      scalerStats[col] = computeMeanAndStd(fitImputed.map((r) => r[col]));
    }

    // Build transformed rows
    const transformedRows = imputedRows.map((impRow, idx) => {
      const rawRow = rowsWithSplit[idx];
      const oneHot = {};
      for (const col of CATEGORICAL_COLS) {
        const valStr = String(impRow[col]);
        for (const cat of encoderCategories[col]) {
          oneHot[`cat__${col}_${cat}`] = valStr === cat ? 1 : 0;
        }
      }
      const scaled = {};
      for (const col of NUMERIC_COLS) {
        const { mean, std } = scalerStats[col];
        scaled[`num__${col}`] = (impRow[col] - mean) / std;
      }

      return {
        passengerId: rawRow.passengerId,
        name: rawRow.name,
        split: rawRow.split,
        survived: rawRow.survived,
        raw: rawRow,
        imputed: impRow,
        imputedCols: impRow.imputedCols,
        oneHot,
        scaled,
        hasAnyOriginalMissing: NUMERIC_COLS.concat(CATEGORICAL_COLS).some(
          (c) => rawRow[c] === null || rawRow[c] === undefined || rawRow[c] === ""
        )
      };
    });

    // Missing count on raw features (7 feature columns)
    const rawMissingCount = rowsWithSplit.reduce((sum, r) => {
      let c = 0;
      for (const col of [...NUMERIC_COLS, ...CATEGORICAL_COLS, "cabin"]) {
        if (r[col] === null || r[col] === undefined || r[col] === "") c++;
      }
      return sum + c;
    }, 0);

    const featureMissingCount = rowsWithSplit.reduce((sum, r) => {
      let c = 0;
      for (const col of [...NUMERIC_COLS, ...CATEGORICAL_COLS]) {
        if (r[col] === null || r[col] === undefined || r[col] === "") c++;
      }
      return sum + c;
    }, 0);

    return {
      preset,
      rows: transformedRows,
      trainCount: trainRows.length,
      testCount: testRows.length,
      numMedians,
      catModes,
      encoderCategories,
      encodedFeatureNames,
      scalerStats,
      rawMissingCount,
      featureMissingCount
    };
  }

  /* Filter rows based on split & search controls */
  function getFilteredRows(pipelineResult) {
    const query = state.searchQuery.trim().toLowerCase();
    return pipelineResult.rows.filter((item) => {
      if (state.splitFilter === "train" && item.split !== "train") return false;
      if (state.splitFilter === "test" && item.split !== "test") return false;
      if (state.splitFilter === "missing") {
        // In stages >= 3, show rows that were imputed; in earlier stages show rows that currently have NaN
        if (!item.hasAnyOriginalMissing) return false;
      }
      if (query) {
        const idMatch = String(item.passengerId).includes(query);
        const nameMatch = item.name.toLowerCase().includes(query);
        if (!idMatch && !nameMatch) return false;
      }
      return true;
    });
  }

  /* Build table columns and cells per stage */
  function getStageColumns(stageId, pipelineResult) {
    switch (stageId) {
      case "raw":
        return [
          { key: "passengerId", label: "passengerId", type: "id" },
          { key: "survived", label: "survived", type: "target" },
          { key: "pclass", label: "pclass", type: "cat" },
          { key: "name", label: "name", type: "text" },
          { key: "sex", label: "sex", type: "cat" },
          { key: "age", label: "age", type: "num" },
          { key: "sibSp", label: "sibSp", type: "num" },
          { key: "parch", label: "parch", type: "num" },
          { key: "ticket", label: "ticket", type: "text" },
          { key: "fare", label: "fare", type: "num" },
          { key: "cabin", label: "cabin", type: "text" },
          { key: "embarked", label: "embarked", type: "cat" }
        ];
      case "select":
        return [
          { key: "passengerId", label: "ID (index)", type: "id" },
          ...NUMERIC_COLS.map((c) => ({ key: c, label: `X: ${c}`, type: "num" })),
          ...CATEGORICAL_COLS.map((c) => ({ key: c, label: `X: ${c}`, type: "cat" })),
          { key: "survived", label: "y: survived", type: "target" }
        ];
      case "split":
      case "impute":
        return [
          { key: "split", label: "split", type: "split" },
          { key: "passengerId", label: "ID", type: "id" },
          ...NUMERIC_COLS.map((c) => ({ key: c, label: c, type: "num" })),
          ...CATEGORICAL_COLS.map((c) => ({ key: c, label: c, type: "cat" })),
          { key: "survived", label: "y: survived", type: "target" }
        ];
      case "encode":
        return [
          { key: "split", label: "split", type: "split" },
          { key: "passengerId", label: "ID", type: "id" },
          ...NUMERIC_COLS.map((c) => ({ key: c, label: c, type: "num" })),
          ...pipelineResult.encodedFeatureNames.map((fn) => ({ key: fn, label: fn, type: "encoded" })),
          { key: "survived", label: "y", type: "target" }
        ];
      case "scale":
        return [
          { key: "split", label: "split", type: "split" },
          { key: "passengerId", label: "ID", type: "id" },
          ...NUMERIC_COLS.map((c) => ({ key: `num__${c}`, label: `num__${c} (Z)`, type: "scaled", baseCol: c })),
          ...CATEGORICAL_COLS.map((c) => ({ key: c, label: c, type: "cat" }))
        ];
      case "final":
      default:
        return [
          { key: "split", label: "split", type: "split" },
          { key: "passengerId", label: "ID", type: "id" },
          ...NUMERIC_COLS.map((c) => ({ key: `num__${c}`, label: `num__${c}`, type: "scaled", baseCol: c })),
          ...pipelineResult.encodedFeatureNames.map((fn) => ({ key: fn, label: fn, type: "encoded" }))
        ];
    }
  }

  function renderHeroMetrics(pipelineResult) {
    const total = pipelineResult.rows.length;
    const catCount = pipelineResult.encodedFeatureNames.length;
    const finalColCount = NUMERIC_COLS.length + catCount;

    document.getElementById("hero-subset-name").textContent = `${total} passengers`;
    document.getElementById("hero-missing-metric").textContent = `${pipelineResult.featureMissingCount} NaNs -> 0 NaNs`;
    document.getElementById("hero-encode-metric").textContent = `3 cat -> ${catCount} binary cols`;
    document.getElementById("hero-scale-metric").textContent = `(${pipelineResult.trainCount}, ${finalColCount}) ready`;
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
    const isScaled = stageId === "scale" || stageId === "final";

    const rowsForPlot = pipelineResult.rows;
    const selectedItem = rowsForPlot.find((r) => r.passengerId === state.selectedPassengerId) || null;

    if (!isScaled) {
      titleEl.textContent = "Raw Feature Ranges Before StandardScaler";
      captionEl.textContent = "Notice how Fare spreads up to 263.00 while Age, sibSp, and parch sit on much smaller numerical scales.";

      const features = [
        { key: "fare", label: "fare", maxVal: Math.max(...rowsForPlot.map((r) => r.imputed.fare)) },
        { key: "age", label: "age", maxVal: Math.max(...rowsForPlot.map((r) => r.imputed.age)) },
        { key: "parch", label: "parch", maxVal: Math.max(...rowsForPlot.map((r) => r.imputed.parch)) },
        { key: "sibSp", label: "sibSp", maxVal: Math.max(...rowsForPlot.map((r) => r.imputed.sibSp)) }
      ];
      const globalMax = Math.max(...features.map((f) => f.maxVal), 1);

      const width = 400;
      const height = 196;
      const leftPad = 62;
      const rightPad = 56;
      const barAreaW = width - leftPad - rightPad;

      let svg = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Bar chart comparing raw feature maximum values">`;
      features.forEach((f, i) => {
        const y = 20 + i * 42;
        const vals = rowsForPlot.map((r) => r.imputed[f.key]);
        const minV = Math.min(...vals);
        const maxV = Math.max(...vals);
        const barX = leftPad + (minV / globalMax) * barAreaW;
        const barW = Math.max(4, ((maxV - minV) / globalMax) * barAreaW);

        svg += `<text x="6" y="${y + 15}" fill="currentColor" font-family="IBM Plex Mono, monospace" font-size="12" font-weight="600">${f.label}</text>`;
        svg += `<rect x="${leftPad}" y="${y + 3}" width="${barAreaW}" height="16" rx="3" fill="var(--bg-well)" stroke="var(--border-subtle)" stroke-width="1"/>`;
        svg += `<rect x="${barX.toFixed(1)}" y="${y + 3}" width="${barW.toFixed(1)}" height="16" rx="3" fill="var(--accent)"/>`;

        if (selectedItem) {
          const selVal = selectedItem.imputed[f.key];
          const selX = leftPad + (selVal / globalMax) * barAreaW;
          svg += `<circle cx="${selX.toFixed(1)}" cy="${y + 11}" r="5" fill="var(--navy)" stroke="var(--bg-surface)" stroke-width="1.5"/>`;
        }

        svg += `<text x="${leftPad + barAreaW + 8}" y="${y + 15}" fill="var(--ink-muted)" font-family="IBM Plex Mono, monospace" font-size="11">${formatNum(minV, 0)}..${formatNum(maxV, 1)}</text>`;
      });
      svg += `<text x="${leftPad}" y="188" fill="var(--ink-muted)" font-family="IBM Plex Sans, sans-serif" font-size="11">0</text>`;
      svg += `<text x="${leftPad + barAreaW}" y="188" text-anchor="end" fill="var(--ink-muted)" font-family="IBM Plex Sans, sans-serif" font-size="11">Max: ${formatNum(globalMax, 0)}</text>`;
      svg += `</svg>`;
      container.innerHTML = svg;
    } else {
      titleEl.textContent = "Standardized Z-Score Ranges After StandardScaler";
      captionEl.textContent = "Every numerical feature is now centered at training mean 0 with unit standard deviation (Z = (X - mu) / sigma).";

      const features = NUMERIC_COLS.map((col) => {
        const zVals = rowsForPlot.map((r) => r.scaled[`num__${col}`]);
        return {
          key: col,
          label: `num__${col}`,
          minZ: Math.min(...zVals),
          maxZ: Math.max(...zVals)
        };
      });
      const absMax = Math.max(2.5, ...features.map((f) => Math.max(Math.abs(f.minZ), Math.abs(f.maxZ))));
      const width = 400;
      const height = 196;
      const leftPad = 86;
      const rightPad = 48;
      const plotW = width - leftPad - rightPad;
      const toX = (z) => leftPad + ((z + absMax) / (2 * absMax)) * plotW;
      const zeroX = toX(0);

      let svg = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Z-score range plot after StandardScaler">`;
      // -1 to +1 std band
      const bandX1 = toX(-1);
      const bandX2 = toX(1);
      svg += `<rect x="${bandX1.toFixed(1)}" y="10" width="${(bandX2 - bandX1).toFixed(1)}" height="162" fill="var(--scale-bg)"/>`;
      svg += `<line x1="${zeroX.toFixed(1)}" y1="10" x2="${zeroX.toFixed(1)}" y2="172" stroke="var(--scale-ink)" stroke-width="1.5" stroke-dasharray="3 3"/>`;

      features.forEach((f, i) => {
        const y = 20 + i * 39;
        const x1 = toX(f.minZ);
        const x2 = toX(f.maxZ);
        svg += `<text x="4" y="${y + 13}" fill="currentColor" font-family="IBM Plex Mono, monospace" font-size="11" font-weight="600">${f.label}</text>`;
        svg += `<line x1="${x1.toFixed(1)}" y1="${y + 9}" x2="${x2.toFixed(1)}" y2="${y + 9}" stroke="var(--scale-ink)" stroke-width="4" stroke-linecap="round"/>`;
        svg += `<circle cx="${x1.toFixed(1)}" cy="${y + 9}" r="3.5" fill="var(--scale-ink)"/>`;
        svg += `<circle cx="${x2.toFixed(1)}" cy="${y + 9}" r="3.5" fill="var(--scale-ink)"/>`;

        if (selectedItem) {
          const selZ = selectedItem.scaled[`num__${f.key}`];
          const selX = toX(selZ);
          svg += `<circle cx="${selX.toFixed(1)}" cy="${y + 9}" r="5.5" fill="var(--accent)" stroke="var(--bg-surface)" stroke-width="1.5"/>`;
        }
        svg += `<text x="${leftPad + plotW + 6}" y="${y + 13}" fill="var(--ink-muted)" font-family="IBM Plex Mono, monospace" font-size="10">${formatNum(f.minZ, 1)}..${formatNum(f.maxZ, 1)}</text>`;
      });

      svg += `<text x="${zeroX.toFixed(1)}" y="188" text-anchor="middle" fill="var(--scale-ink)" font-family="IBM Plex Mono, monospace" font-size="11">Z = 0 (mean)</text>`;
      svg += `<text x="${bandX1.toFixed(1)}" y="188" text-anchor="middle" fill="var(--ink-muted)" font-family="IBM Plex Mono, monospace" font-size="10">-1s</text>`;
      svg += `<text x="${bandX2.toFixed(1)}" y="188" text-anchor="middle" fill="var(--ink-muted)" font-family="IBM Plex Mono, monospace" font-size="10">+1s</text>`;
      svg += `</svg>`;
      container.innerHTML = svg;
    }
  }

  function renderInspector(pipelineResult) {
    const emptyEl = document.getElementById("inspector-empty");
    const detailEl = document.getElementById("inspector-detail");
    const item = pipelineResult.rows.find((r) => r.passengerId === state.selectedPassengerId);

    if (!item) {
      emptyEl.hidden = false;
      detailEl.hidden = true;
      return;
    }

    emptyEl.hidden = true;
    detailEl.hidden = false;

    const ageRaw = item.raw.age === null ? "NaN" : item.raw.age;
    const embRaw = item.raw.embarked === null ? "NaN" : item.raw.embarked;
    const ageStat = pipelineResult.scalerStats.age;
    const fareStat = pipelineResult.scalerStats.fare;

    const oneHotActive = Object.entries(item.oneHot)
      .filter(([, v]) => v === 1)
      .map(([k]) => k.replace("cat__", ""))
      .join(", ");

    detailEl.innerHTML = `
      <div class="trace-header">
        <span class="trace-name">#${item.passengerId}: ${escapeHtml(item.name)}</span>
        <span class="split-badge ${item.split === "train" ? "split-train" : "split-test"}">${item.split.toUpperCase()}</span>
      </div>
      <ul class="trace-list">
        <li class="trace-row">
          <div class="trace-row-top">
            <span>1. Target (y = survived)</span>
            <span class="mono-num">${item.survived} (${item.survived === 1 ? "Survived" : "Did not survive"})</span>
          </div>
          <div class="trace-math">Dropped raw cols: passengerId, name, ticket, cabin</div>
        </li>
        <li class="trace-row">
          <div class="trace-row-top">
            <span>2. Imputation (Steps 13 to 14)</span>
            <span class="mono-num">${item.imputedCols.length > 0 ? "Filled: " + item.imputedCols.join(", ") : "No missing values"}</span>
          </div>
          <div class="trace-math">age: ${ageRaw} &rarr; ${item.imputed.age} | embarked: ${embRaw} &rarr; ${item.imputed.embarked}</div>
        </li>
        <li class="trace-row">
          <div class="trace-row-top">
            <span>3. One-Hot Encoding (Step 15)</span>
            <span class="mono-num">pclass=${item.imputed.pclass}, sex=${item.imputed.sex}, embarked=${item.imputed.embarked}</span>
          </div>
          <div class="trace-math">Active 1s: ${escapeHtml(oneHotActive || "none (unknown to train)")}</div>
        </li>
        <li class="trace-row">
          <div class="trace-row-top">
            <span>4. StandardScaler (Step 16)</span>
            <span class="mono-num">Z = (X - mu) / sigma</span>
          </div>
          <div class="trace-math">
            age: (${item.imputed.age} - ${formatNum(ageStat.mean, 2)}) / ${formatNum(ageStat.std, 2)} = ${formatNum(item.scaled.num__age, 3)}<br>
            fare: (${item.imputed.fare} - ${formatNum(fareStat.mean, 2)}) / ${formatNum(fareStat.std, 2)} = ${formatNum(item.scaled.num__fare, 3)}
          </div>
        </li>
      </ul>
    `;
  }

  function renderWorkbench() {
    const bannerEl = document.getElementById("table-state-banner");
    try {
      bannerEl.hidden = true;
      bannerEl.classList.remove("is-error");
      const pipelineResult = computePipeline(state.presetId, state.leakageMode);
      const stage = window.PIPELINE_STAGES[state.stageIndex];
      const filteredRows = getFilteredRows(pipelineResult);

    // Update hero summary metrics too
    renderHeroMetrics(pipelineResult);
    renderStageStepper();

    document.getElementById("subset-description").textContent = pipelineResult.preset.description;
    document.getElementById("stage-steps-ref").textContent = stage.stepsRef;
    document.getElementById("stage-title").textContent = stage.title;
    document.getElementById("stage-description").textContent = stage.summary;
    document.getElementById("leakage-badge").hidden = !state.leakageMode;

    // Live metrics per stage
    const cols = getStageColumns(stage.id, pipelineResult);
    let shapeText = "";
    let missingCount = 0;

    if (stage.id === "raw") {
      shapeText = `(${pipelineResult.rows.length}, 12)`;
      missingCount = pipelineResult.rawMissingCount;
    } else if (stage.id === "select") {
      shapeText = `X: (${pipelineResult.rows.length}, 7) | y: (${pipelineResult.rows.length},)`;
      missingCount = pipelineResult.featureMissingCount;
    } else if (stage.id === "split") {
      shapeText = `Train (${pipelineResult.trainCount}, 7) | Test (${pipelineResult.testCount}, 7)`;
      missingCount = pipelineResult.featureMissingCount;
    } else if (stage.id === "impute") {
      shapeText = `Train (${pipelineResult.trainCount}, 7) | Test (${pipelineResult.testCount}, 7)`;
      missingCount = 0;
    } else if (stage.id === "encode") {
      const nCols = NUMERIC_COLS.length + pipelineResult.encodedFeatureNames.length;
      shapeText = `Train (${pipelineResult.trainCount}, ${nCols}) | Test (${pipelineResult.testCount}, ${nCols})`;
      missingCount = 0;
    } else {
      const nCols = NUMERIC_COLS.length + pipelineResult.encodedFeatureNames.length;
      shapeText = `Train (${pipelineResult.trainCount}, ${nCols}) | Test (${pipelineResult.testCount}, ${nCols})`;
      missingCount = 0;
    }

    document.getElementById("stat-shape").textContent = shapeText;
    document.getElementById("stat-missing").textContent = String(missingCount);
    document.getElementById("stat-age-median").textContent = formatNum(pipelineResult.numMedians.age, 2);
    document.getElementById("stat-embarked-mode").textContent = pipelineResult.catModes.embarked || "N/A";

    // Render Table
    const thead = document.getElementById("dataset-thead");
    const tbody = document.getElementById("dataset-tbody");
    const emptyStateEl = document.getElementById("table-empty-state");
    const scrollEl = document.querySelector(".table-scroll-container");

    document.getElementById("visible-row-count").textContent = `Showing ${filteredRows.length} of ${pipelineResult.rows.length} rows`;

    if (filteredRows.length === 0) {
      scrollEl.hidden = true;
      emptyStateEl.hidden = false;
      document.getElementById("empty-state-title").textContent = "No passenger rows match this filter";
      document.getElementById("empty-state-desc").textContent =
        state.searchQuery.trim()
          ? `No passengers matched "${state.searchQuery.trim()}". Clear the search box or reset filters.`
          : "No rows match the selected split/missing filter. Reset filters to inspect the full subset.";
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
      tbody.innerHTML = filteredRows
        .map((item) => {
          const isSelected = item.passengerId === state.selectedPassengerId;
          const rowClasses = [
            item.split === "test" && state.stageIndex >= 2 ? "row-test" : "",
            isSelected ? "is-selected" : ""
          ]
            .filter(Boolean)
            .join(" ");

          const cells = cols
            .map((col) => {
              if (col.type === "split") {
                return `<td><span class="split-badge ${item.split === "train" ? "split-train" : "split-test"}">${item.split}</span></td>`;
              }
              if (col.type === "id") {
                return `<td class="mono-num">${item.passengerId}</td>`;
              }
              if (col.type === "target") {
                return `<td class="mono-num">${item.survived}</td>`;
              }
              if (col.type === "encoded") {
                const v = item.oneHot[col.key] ?? 0;
                return `<td class="${v === 1 ? "cell-encoded-1" : "cell-encoded-0"}">${v}</td>`;
              }
              if (col.type === "scaled") {
                const z = item.scaled[col.key];
                const wasImputed = item.imputedCols.includes(col.baseCol);
                const title = wasImputed ? `Imputed first, then scaled: ${formatNum(z, 3)}` : `Z-score: ${formatNum(z, 3)}`;
                return `<td class="cell-scaled" title="${title}">${formatNum(z, 3)}</td>`;
              }

              // Raw or imputed fields
              const sourceObj = useImputed ? item.imputed : item.raw;
              const val = sourceObj[col.key];
              if (val === null || val === undefined || val === "") {
                return `<td class="cell-nan">NaN</td>`;
              }
              const wasImputed = useImputed && item.imputedCols.includes(col.key);
              if (wasImputed) {
                return `<td class="cell-imputed" title="Imputed from training ${col.type === "num" ? "median" : "mode"}">${escapeHtml(String(val))}</td>`;
              }
              if (stage.id === "raw" && (col.key === "name" || col.key === "ticket" || col.key === "cabin")) {
                return `<td class="cell-dropped">${escapeHtml(String(val))}</td>`;
              }
              return `<td>${escapeHtml(String(val))}</td>`;
            })
            .join("");

          return `<tr data-passenger-id="${item.passengerId}" tabindex="0" class="${rowClasses}" aria-selected="${isSelected ? "true" : "false"}">${cells}</tr>`;
        })
        .join("");

      tbody.querySelectorAll("tr").forEach((tr) => {
        const selectRow = () => {
          const pid = Number(tr.getAttribute("data-passenger-id"));
          state.selectedPassengerId = pid;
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
    } catch (err) {
      bannerEl.textContent = "Unable to compute pipeline transformation for this subset. Reset filters or reload the page.";
      bannerEl.classList.add("is-error");
      bannerEl.hidden = false;
    }
  }

  /* Render Step-by-Step Colab Guide */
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

    // Bind step checkboxes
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

    // Bind copy buttons
    const stepLookup = new Map();
    window.PRACTICAL_PARTS.forEach((p) => p.steps.forEach((s) => stepLookup.set(s.num, s)));

    container.querySelectorAll(".copy-code-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const num = Number(btn.getAttribute("data-step-num"));
        const step = stepLookup.get(num);
        if (!step || !step.code) return;
        try {
          await navigator.clipboard.writeText(step.code);
          btn.textContent = "Copied";
          setTimeout(() => {
            btn.textContent = "Copy Code";
          }, 1600);
        } catch (_) {
          // Fallback for restricted clipboard contexts
          const ta = document.createElement("textarea");
          ta.value = step.code;
          ta.style.position = "fixed";
          ta.style.opacity = "0";
          document.body.appendChild(ta);
          ta.select();
          document.execCommand("copy");
          document.body.removeChild(ta);
          btn.textContent = "Copied";
          setTimeout(() => {
            btn.textContent = "Copy Code";
          }, 1600);
        }
      });
    });

    // Bind jump-to-workbench buttons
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

  /* Render Viva Review Cards */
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

  /* CSV Download Helpers */
  function csvCell(val) {
    if (val === null || val === undefined) return "";
    const str = String(val);
    if (str.includes(",") || str.includes('"') || str.includes("\n")) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  function triggerDownload(filename, csvContent) {
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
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
    const headers = ["passengerId", "survived", "pclass", "name", "sex", "age", "sibSp", "parch", "ticket", "fare", "cabin", "embarked"];
    const lines = [headers.join(",")];
    window.TITANIC_RECORDS.forEach((r) => {
      lines.push(headers.map((h) => csvCell(r[h])).join(","));
    });
    triggerDownload("Titanic_Dataset_Subset30.csv", lines.join("\n"));
  }

  function downloadCleanedTrainCsv() {
    const pipelineResult = computePipeline(state.presetId, state.leakageMode);
    const trainRows = pipelineResult.rows.filter((r) => r.split === "train");
    const featureHeaders = [
      ...NUMERIC_COLS.map((c) => `num__${c}`),
      ...pipelineResult.encodedFeatureNames
    ];
    const lines = [featureHeaders.join(",")];
    trainRows.forEach((r) => {
      const rowVals = featureHeaders.map((col) => {
        if (col.startsWith("num__")) return formatNum(r.scaled[col], 6);
        return r.oneHot[col] ?? 0;
      });
      lines.push(rowVals.join(","));
    });
    triggerDownload("Titanic_Cleaned_Dataset.csv", lines.join("\n"));
  }

  /* Theme Management */
  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    const btn = document.getElementById("theme-toggle");
    const label = document.getElementById("theme-label");
    const isDark = theme === "dark";
    btn.setAttribute("aria-pressed", isDark ? "true" : "false");
    btn.setAttribute("aria-label", isDark ? "Switch to light theme" : "Switch to dark theme");
    label.textContent = isDark ? "Light" : "Dark";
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

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  /* Initialize Application */
  function init() {
    initTheme();
    loadCompletedSteps();
    updateProgressUI();
    renderLibraryDrawer();
    renderGuideSteps();
    renderViva();

    // Select default passenger row (ID 6 Moran - shows missing age imputation clearly)
    state.selectedPassengerId = 6;
    renderWorkbench();

    // Theme toggle
    document.getElementById("theme-toggle").addEventListener("click", () => {
      const current = document.documentElement.getAttribute("data-theme");
      applyTheme(current === "dark" ? "light" : "dark");
    });

    // Mobile drawer toggle + Escape close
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

    // Workbench controls
    document.getElementById("subset-select").addEventListener("change", (e) => {
      state.presetId = e.target.value;
      const result = computePipeline(state.presetId, state.leakageMode);
      if (!result.rows.some((r) => r.passengerId === state.selectedPassengerId)) {
        state.selectedPassengerId = result.rows[0] ? result.rows[0].passengerId : null;
      }
      renderWorkbench();
    });

    document.getElementById("split-filter").addEventListener("change", (e) => {
      state.splitFilter = e.target.value;
      renderWorkbench();
    });

    document.getElementById("row-search").addEventListener("input", (e) => {
      state.searchQuery = e.target.value;
      renderWorkbench();
    });

    document.getElementById("leakage-toggle").addEventListener("click", (e) => {
      state.leakageMode = !state.leakageMode;
      const btn = e.currentTarget;
      btn.setAttribute("aria-pressed", state.leakageMode ? "true" : "false");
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

    document.getElementById("reset-filters-btn").addEventListener("click", () => {
      state.splitFilter = "all";
      state.searchQuery = "";
      document.getElementById("split-filter").value = "all";
      document.getElementById("row-search").value = "";
      renderWorkbench();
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

    // Reset progress
    document.getElementById("reset-progress-btn").addEventListener("click", () => {
      state.completedSteps.clear();
      saveCompletedSteps();
      updateProgressUI();
      renderGuideSteps();
    });

    // Toggle all viva answers
    document.getElementById("toggle-all-answers-btn").addEventListener("click", (e) => {
      state.allVivaExpanded = !state.allVivaExpanded;
      e.currentTarget.textContent = state.allVivaExpanded ? "Hide All Answers" : "Reveal All Answers";
      renderViva();
    });
  }

  document.addEventListener("DOMContentLoaded", init);
})();
