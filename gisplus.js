require([
  "dijit/registry",
  "esri/tasks/QueryTask",
  "esri/tasks/query",
  "esri/layers/GraphicsLayer",
  "esri/graphic",
  "esri/geometry/Polyline",
  "esri/symbols/SimpleLineSymbol",
  "esri/symbols/TextSymbol",
  "esri/symbols/Font",
  "esri/Color"
], function(
  registry,
  QueryTask,
  Query,
  GraphicsLayer,
  Graphic,
  Polyline,
  SimpleLineSymbol,
  TextSymbol,
  Font,
  Color
) {
  "use strict";

  // ============================================================
  // CEID LABELS - ALL IN ONE
  // Consumers Energy GIS / ArcGIS Web AppBuilder 3.x
  // ============================================================

  const map = registry.byId("jimu-layout-manager")?.map;

  if (!map) {
    console.error("CEID: GIS map not found.");
    return;
  }

  // Remove previous installations
  window.CEID_LAYER_TOGGLE?.stop?.();
  window.CEID_LABELS?.stop?.();

  document.getElementById("ceid-smart-overlay")?.remove();
  document.getElementById("ceid-layer-toggle")?.remove();

  const parent = map.layerIds
    .map(id => map.getLayer(id))
    .find(layer => layer.id === "Electric_DEV_PUB_1441");

  if (!parent?.url) {
    console.error("CEID: Electric pole service not found.");
    return;
  }

  const task = new QueryTask(parent.url + "/3");

  // ============================================================
  // CONFIGURATION
  // ============================================================

  const config = {
    fontSize: 12,
    headingSize: 8,
    poleRadius: 6,
    padding: 4,
    refreshDelay: 350,
    lineWidth: 1.2,
    maxDistance: 110
  };

  // ============================================================
  // GRAPHICS LAYER
  // ============================================================

  const layer = new GraphicsLayer({
    id: "CEID_CUSTOM_LABELS"
  });

  map.addLayer(layer);

  let enabled = true;
  let active = true;
  let requestVersion = 0;
  let refreshTimer = null;

  const handles = [];

  // ============================================================
  // COLLISION DETECTION
  // ============================================================

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");

  function rectangle(left, top, width, height) {
    return {
      left,
      top,
      right: left + width,
      bottom: top + height
    };
  }

  function intersects(a, b, padding = 0) {
    return (
      a.left < b.right + padding &&
      a.right > b.left - padding &&
      a.top < b.bottom + padding &&
      a.bottom > b.top - padding
    );
  }

  function measure(text) {
    const px = config.fontSize * 96 / 72;

    ctx.font = `bold ${px}px Arial`;

    return {
      width: ctx.measureText(text).width + 14,
      height: px + config.headingSize * 96 / 72 + 14
    };
  }

  function findPosition(pole, size, occupied) {
    const { x, y } = pole.screen;
    const { width: w, height: h } = size;

    for (const d of [14, 24, 36, 50, 70, 90, 110]) {
      const candidates = [
        rectangle(x + d, y - h / 2, w, h),
        rectangle(x - d - w, y - h / 2, w, h),
        rectangle(x - w / 2, y - d - h, w, h),
        rectangle(x - w / 2, y + d, w, h),
        rectangle(x + d, y - d - h, w, h),
        rectangle(x - d - w, y - d - h, w, h),
        rectangle(x + d, y + d, w, h),
        rectangle(x - d - w, y + d, w, h)
      ];

      for (const box of candidates) {
        if (
          box.left < 0 ||
          box.top < 0 ||
          box.right > map.width ||
          box.bottom > map.height
        ) {
          continue;
        }

        if (!occupied.some(other =>
          intersects(box, other, config.padding)
        )) {
          return box;
        }
      }
    }

    return null;
  }

  // ============================================================
  // LEADER LINES
  // ============================================================

  function nearestPoint(box, x, y) {
    return {
      x: Math.max(box.left, Math.min(x, box.right)),
      y: Math.max(box.top, Math.min(y, box.bottom))
    };
  }

  function addLeader(pole, box) {
    const start = pole.screen;
    const end = nearestPoint(box, start.x, start.y);

    const dx = end.x - start.x;
    const dy = end.y - start.y;

    const distance = Math.hypot(dx, dy);

    if (distance <= config.poleRadius) return;

    const ratio = config.poleRadius / distance;

    const p1 = map.toMap({
      x: start.x + dx * ratio,
      y: start.y + dy * ratio
    });

    const p2 = map.toMap({
      x: end.x,
      y: end.y
    });

    const line = new Polyline(map.spatialReference);

    line.addPath([
      [p1.x, p1.y],
      [p2.x, p2.y]
    ]);

    const casing = new SimpleLineSymbol(
      SimpleLineSymbol.STYLE_SOLID,
      new Color([255, 255, 255, 0.95]),
      config.lineWidth + 1.5
    );

    const foreground = new SimpleLineSymbol(
      SimpleLineSymbol.STYLE_SOLID,
      new Color([0, 0, 0, 1]),
      config.lineWidth
    );

    layer.add(new Graphic(line, casing));
    layer.add(new Graphic(line, foreground));
  }

  // ============================================================
  // TEXT LABELS
  // ============================================================

  function createText(
    text,
    size,
    color,
    offsetX,
    offsetY
  ) {
    const symbol = new TextSymbol();

    symbol.setText(text);
    symbol.setColor(new Color(color));

    symbol.setFont(
      new Font(
        `${size}pt`,
        Font.STYLE_NORMAL,
        Font.VARIANT_NORMAL,
        Font.WEIGHT_BOLD,
        "Arial"
      )
    );

    symbol.setAlign(TextSymbol.ALIGN_MIDDLE);
    symbol.setOffset(offsetX, offsetY);

    symbol.setHaloColor(
      new Color([0, 0, 0, 1])
    );

    symbol.setHaloSize(2);

    return symbol;
  }

  function addLabel(pole, box) {
    const centerX = (box.left + box.right) / 2;
    const centerY = (box.top + box.bottom) / 2;

    const dx = centerX - pole.screen.x;
    const dy = pole.screen.y - centerY;

    // Main CEID number
    const number = createText(
      pole.ceid,
      config.fontSize,
      [0, 255, 120, 1],
      dx,
      dy - 5
    );

    // Small heading
    const heading = createText(
      "CEID:",
      config.headingSize,
      [255, 230, 0, 1],
      dx,
      dy + 12
    );

    layer.add(
      new Graphic(
        pole.geometry,
        number,
        { CE_TAG: pole.ceid }
      )
    );

    layer.add(
      new Graphic(
        pole.geometry,
        heading,
        { CE_TAG: pole.ceid }
      )
    );
  }

  // ============================================================
  // QUERY AND DRAW
  // ============================================================

  function refresh() {
    if (!active || !enabled) return;

    const version = ++requestVersion;

    const query = new Query();

    query.geometry = map.extent;

    query.spatialRelationship =
      Query.SPATIAL_REL_INTERSECTS;

    query.outFields = [
      "OBJECTID",
      "CE_TAG"
    ];

    query.returnGeometry = true;

    task.execute(query, function(result) {
      if (
        !active ||
        !enabled ||
        version !== requestVersion
      ) {
        return;
      }

      layer.clear();

      const poles = result.features
        .filter(f => f.geometry?.type === "point")
        .map(feature => ({
          geometry: feature.geometry,
          ceid: String(
            feature.attributes?.CE_TAG ?? ""
          ).trim(),
          screen: map.toScreen(feature.geometry)
        }))
        .filter(p =>
          Number.isFinite(p.screen?.x) &&
          Number.isFinite(p.screen?.y)
        );

      const occupied = [];

      // Reserve space around all poles
      for (const pole of poles) {
        const { x, y } = pole.screen;
        const r = config.poleRadius;

        occupied.push(
          rectangle(
            x - r,
            y - r,
            r * 2,
            r * 2
          )
        );
      }

      poles.sort((a, b) =>
        a.screen.y - b.screen.y ||
        a.screen.x - b.screen.x
      );

      let placed = 0;
      let skipped = 0;

      for (const pole of poles) {
        if (!pole.ceid) continue;

        const box = findPosition(
          pole,
          measure(pole.ceid),
          occupied
        );

        if (!box) {
          skipped++;
          continue;
        }

        occupied.push(box);

        addLeader(pole, box);
        addLabel(pole, box);

        placed++;
      }

      console.log(
        `CEID: ${placed} labels placed, ${skipped} skipped.`
      );

    }, function(error) {
      if (version === requestVersion) {
        console.error("CEID query failed:", error);
      }
    });
  }

  function scheduleRefresh() {
    if (!enabled) return;

    clearTimeout(refreshTimer);

    refreshTimer = setTimeout(
      refresh,
      config.refreshDelay
    );
  }

  handles.push(
    map.on("extent-change", scheduleRefresh)
  );

  // ============================================================
  // ENABLE / DISABLE
  // ============================================================

  function setEnabled(value) {
    enabled = Boolean(value);

    clearTimeout(refreshTimer);

    requestVersion++;

    if (enabled) {
      layer.show();
      refresh();
    } else {
      layer.hide();
      layer.clear();
    }

    if (checkbox) {
      checkbox.checked = enabled;
    }

    console.log(
      `CEID labels ${enabled ? "enabled" : "disabled"}.`
    );
  }

  // ============================================================
  // LAYER LIST CHECKBOX
  // ============================================================

  let checkbox = null;
  let toggleRow = null;

  function findLayerList() {
    const elements = [
      ...document.querySelectorAll(
        '[id*="LayerList"], [class*="LayerList"]'
      )
    ];

    return elements.find(el =>
      el.offsetWidth > 0 &&
      el.offsetHeight > 0
    ) || null;
  }

  function createToggle() {
    if (!active) return;

    if (toggleRow?.isConnected) return;

    const layerList = findLayerList();

    if (!layerList) return;

    toggleRow = document.createElement("label");

    toggleRow.id = "ceid-layer-toggle";

    Object.assign(toggleRow.style, {
      display: "flex",
      alignItems: "center",
      gap: "8px",
      padding: "9px 12px",
      background: "#ffffff",
      color: "#222222",
      fontFamily: "Arial, sans-serif",
      fontSize: "13px",
      cursor: "pointer",
      borderBottom: "1px solid #dddddd"
    });

    checkbox = document.createElement("input");

    checkbox.type = "checkbox";
    checkbox.checked = enabled;

    Object.assign(checkbox.style, {
      width: "16px",
      height: "16px",
      margin: "0",
      cursor: "pointer"
    });

    checkbox.addEventListener("change", () => {
      setEnabled(checkbox.checked);
    });

    const text = document.createElement("span");
    text.textContent = "CEID Labels";

    toggleRow.append(checkbox, text);

    layerList.prepend(toggleRow);

    console.log("CEID checkbox added to Layer List.");
  }

  // Watch for Layer List opening or rebuilding
  const observer = new MutationObserver(() => {
    if (!toggleRow?.isConnected) {
      createToggle();
    }
  });

  observer.observe(document.body, {
    childList: true,
    subtree: true
  });

  // ============================================================
  // CLEANUP
  // ============================================================

  function stop() {
    if (!active) return;

    active = false;
    enabled = false;

    requestVersion++;

    clearTimeout(refreshTimer);

    handles.forEach(handle => handle.remove());

    observer.disconnect();

    toggleRow?.remove();

    layer.clear();
    map.removeLayer(layer);

    console.log("CEID labeling removed.");
  }

  // ============================================================
  // PUBLIC CONTROLS
  // ============================================================

  window.CEID_LABELS = {
    refresh,
    stop,
    setEnabled,
    layer,
    config
  };

  window.CEID_LAYER_TOGGLE = {
    stop: () => toggleRow?.remove(),
    setVisibility: setEnabled
  };

  // ============================================================
  // INITIALIZE
  // ============================================================

  createToggle();
  refresh();

  console.log("==================================");
  console.log("CEID LABELING SYSTEM ACTIVE");
  console.log("==================================");
  console.log("Toggle: Layer List > CEID Labels");
  console.log("Disable: CEID_LABELS.setEnabled(false)");
  console.log("Enable: CEID_LABELS.setEnabled(true)");
  console.log("Remove: CEID_LABELS.stop()");
});
