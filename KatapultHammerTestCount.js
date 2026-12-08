(async function KatapultHammerTestCounter() {
    "use strict";
    const VERSION = "Katapult Hammer Test Counter v1.1";
    const CONFIG = {
        oldAttributeNames: ["Pole Tag", "pole_tag", "pole tag"],
        newAttributeNames: ["Existing CE ID Tag", "existing_ce_id_tag", "existing ce id tag"],
        poleOwnerAttributeNames: ["Pole Owner", "pole_owner", "pole owner"],
        requiredPoleOwner: "Consumers Energy",
        nodeTypeNames: ["node_type", "Node Type", "node type"],
        scidAttributeNames: ["Scid", "SCID", "SCID #", "scid", "pole_number", "Pole Number", "pole number"],
        hammerTestAttributeNames: ["Hammer Test", "hammer_test", "hammer test"],
        maximumObjectSearchDepth: 5,
        maximumObjectsSearched: 25000,
        maximumObjectKeys: 5000
    };
    function normalizeText(value) {
        return value === null || value === undefined ? "" : String(value).trim();
    }

    function normalizeName(value) {
        return normalizeText(value).toLowerCase().replace(/[^a-z0-9]+/g, "");
    }

    function isNA(value) {
        const text = normalizeText(value)
            .toUpperCase()
            .replace(/[_-]+/g, " ")
            .replace(/\s+/g, " ")
            .trim();

        return (
            text === "N/A" ||
            text === "NA" ||
            text === "NOTAG" ||
            text === "NO TAG" ||
            /^NO TAG\s*#?\s*\d+$/.test(text)
        );
    }
    function isValidCeid(value) {
        const text = normalizeText(value);
        return text !== "" && !isNA(text);
    }

    function unwrapAttributeValue(value) {
        if (value === null || value === undefined) return "";
        if (typeof value === "string" || typeof value === "number") return normalizeText(value);
        if (Array.isArray(value)) {
            for (let i = value.length - 1; i >= 0; i--) {
                const unwrapped = unwrapAttributeValue(value[i]);
                if (unwrapped !== "") return unwrapped;
            }
            return "";
        }
        if (typeof value === "object") {
            const preferredKeys = ["value", "text", "display_value", "displayValue", "name", "label"];
            for (const key of preferredKeys) {
                if (Object.prototype.hasOwnProperty.call(value, key)) {
                    const unwrapped = unwrapAttributeValue(value[key]);
                    if (unwrapped !== "") return unwrapped;
                }
            }
            const keys = Object.keys(value).filter(key => !["_timestamp", "timestamp", "user", "editor"].includes(key));
            for (let i = keys.length - 1; i >= 0; i--) {
                const unwrapped = unwrapAttributeValue(value[keys[i]]);
                if (unwrapped !== "") return unwrapped;
            }
        }
        return "";
    }

    function findAttribute(attributes, names) {
        if (!attributes || typeof attributes !== "object") return "";
        const wanted = new Set(names.map(normalizeName));

        for (const [key, value] of Object.entries(attributes)) {
            if (wanted.has(normalizeName(key))) return unwrapAttributeValue(value);
        }

        for (const value of Object.values(attributes)) {
            if (!value || typeof value !== "object") continue;
            const label = value.attribute_name || value.attributeName || value.name || value.label || value.title;
            if (label && wanted.has(normalizeName(label))) {
                return unwrapAttributeValue(value.value !== undefined ? value.value : value);
            }
        }

        return "";
    }

    function looksLikeNodesCollection(value) {
        if (!value || typeof value !== "object" || Array.isArray(value)) return false;
        const entries = Object.entries(value);
        if (!entries.length || entries.length > CONFIG.maximumObjectKeys) return false;
        let nodeLike = 0;
        const sample = entries.slice(0, 30);
        for (const [, item] of sample) {
            if (!item || typeof item !== "object") continue;
            const lat = Number(item.latitude ?? item.lat);
            const lon = Number(item.longitude ?? item.lng ?? item.lon);
            if (Number.isFinite(lat) && Number.isFinite(lon) && item.attributes && typeof item.attributes === "object") nodeLike++;
        }
        return nodeLike >= Math.min(2, sample.length) || (sample.length === 1 && nodeLike === 1);
    }

    function scoreJobCandidate(value) {
        if (!value || typeof value !== "object") return 0;
        let score = 0;
        if (looksLikeNodesCollection(value.nodes)) score += 100;
        if (value.connections && typeof value.connections === "object") score += 10;
        if (value.photos && typeof value.photos === "object") score += 5;
        if (value.name || value.job_name) score += 2;
        return score;
    }

    function findLoadedJobData() {
        try {
            const preferred = window.katapultAuth && window.katapultAuth.__dataHost;
            if (preferred && looksLikeNodesCollection(preferred.nodes)) {
                console.log(`[${VERSION}] Using current Katapult source: window.katapultAuth.__dataHost`);
                return {
                    path: "window.katapultAuth.__dataHost",
                    value: preferred,
                    score: 10000
                };
            }
        } catch (error) {
            console.warn(`[${VERSION}] Preferred Katapult source could not be read.`, error);
        }

        const directCandidates = [
            ["window.job", window.job],
            ["window.jobData", window.jobData],
            ["window.currentJob", window.currentJob],
            ["window.current_job", window.current_job],
            ["window.$job", window.$job],
            ["window.data", window.data]
        ];

        const found = [];
        for (const [path, value] of directCandidates) {
            const score = scoreJobCandidate(value);
            if (score) found.push({ path, value, score });
        }

        const queue = [];
        const visited = new WeakSet();
        const safeWindowKeys = Object.keys(window).filter(key =>
            /job|data|map|node|firebase|katapult|model|state|store/i.test(key)
        );

        for (const key of safeWindowKeys) {
            try {
                const value = window[key];
                if (value && typeof value === "object") queue.push({ path: `window.${key}`, value, depth: 0 });
            } catch (_) {}
        }

        let searched = 0;
        while (queue.length && searched < CONFIG.maximumObjectsSearched) {
            const current = queue.shift();
            const value = current.value;
            if (!value || typeof value !== "object" || visited.has(value)) continue;
            visited.add(value);
            searched++;

            const score = scoreJobCandidate(value);
            if (score) found.push({ path: current.path, value, score });
            if (looksLikeNodesCollection(value)) found.push({ path: current.path, value: { nodes: value }, score: 90 });
            if (current.depth >= CONFIG.maximumObjectSearchDepth) continue;

            let keys;
            try { keys = Object.keys(value).slice(0, 300); } catch (_) { continue; }
            for (const key of keys) {
                if (/^(parent|ownerDocument|documentElement|body|children|childNodes|previous|next|window|self|top|frames)$/i.test(key)) continue;
                let child;
                try { child = value[key]; } catch (_) { continue; }
                if (child && typeof child === "object" && !visited.has(child)) {
                    queue.push({ path: `${current.path}.${key}`, value: child, depth: current.depth + 1 });
                }
            }
        }

        found.sort((a, b) => b.score - a.score);
        console.table(found.slice(0, 20).map(item => ({ path: item.path, score: item.score, nodeCount: item.value.nodes ? Object.keys(item.value.nodes).length : 0 })));
        return found.length ? found[0] : null;
    }

    function findRawAttributeObject(attributes, names) {
        if (!attributes || typeof attributes !== "object") return null;
        const wanted = new Set(names.map(normalizeName));
        for (const [key, value] of Object.entries(attributes)) {
            if (wanted.has(normalizeName(key))) return value;
        }
        for (const value of Object.values(attributes)) {
            if (!value || typeof value !== "object") continue;
            const label = value.attribute_name || value.attributeName || value.name || value.label || value.title;
            if (label && wanted.has(normalizeName(label))) return value;
        }
        return null;
    }

    function collectLeafValues(value, path = [], output = [], depth = 0) {
        if (depth > 8 || value === null || value === undefined) return output;

        if (typeof value === "string" || typeof value === "number") {
            const text = normalizeText(value);
            if (text) output.push({ path: path.map(normalizeName), text });
            return output;
        }

        if (Array.isArray(value)) {
            value.forEach((item, index) => collectLeafValues(item, [...path, String(index)], output, depth + 1));
            return output;
        }

        if (typeof value === "object") {
            for (const [key, child] of Object.entries(value)) {
                if (["_timestamp", "timestamp", "user", "editor", "created", "modified"].includes(key)) continue;
                collectLeafValues(child, [...path, key], output, depth + 1);
            }
        }

        return output;
    }

    function getCompoundPoleTag(node) {
        const rawPoleTag = findRawAttributeObject(node.attributes, CONFIG.oldAttributeNames);
        if (rawPoleTag === null || rawPoleTag === undefined) return "";
        if (typeof rawPoleTag === "string" || typeof rawPoleTag === "number") {
            return normalizeText(rawPoleTag);
        }

        const leaves = collectLeafValues(rawPoleTag);

        // Missing-tag markers must win over owner/company text in compound Pole Tag data.
        const missingTag = leaves.find(item => isNA(item.text));
        if (missingTag) return "N/A";

        // Prefer values located under tag/number/value paths, excluding owner paths.
        const pathTag = leaves.find(item => {
            const pathText = item.path.join(" ");
            return !/owner|company|utility/.test(pathText) &&
                /tag|number|value|text|display/.test(pathText) &&
                /^\d{6,10}$/.test(item.text);
        });
        if (pathTag) return pathTag.text;

        // Final fallback: a CEID-shaped numeric leaf that is not metadata.
        const numericTag = leaves.find(item =>
            /^\d{6,10}$/.test(item.text) &&
            !/timestamp|date|time|id$/.test(item.path.join(" "))
        );
        return numericTag ? numericTag.text : "";
    }

    function getPoleOwner(node) {
        const rawPoleTag = findRawAttributeObject(node.attributes, CONFIG.oldAttributeNames);
        if (rawPoleTag && typeof rawPoleTag === "object") {
            const leaves = collectLeafValues(rawPoleTag);

            const exactConsumersEnergy = leaves.find(item =>
                normalizeName(item.text) === normalizeName(CONFIG.requiredPoleOwner)
            );
            if (exactConsumersEnergy) return CONFIG.requiredPoleOwner;

            const ownerLeaf = leaves.find(item =>
                /poleowner|owner|company|utility/.test(item.path.join("")) &&
                normalizeText(item.text)
            );
            if (ownerLeaf) return ownerLeaf.text;
        }

        // Only use explicit Pole Owner fields. Generic object "owner" metadata is excluded.
        return findAttribute(node.attributes, CONFIG.poleOwnerAttributeNames);
    }
    function isRequiredPoleOwner(value) {
        return normalizeName(value) === normalizeName(CONFIG.requiredPoleOwner);
    }

    function getNodeType(node) {
        return findAttribute(node.attributes, CONFIG.nodeTypeNames).toLowerCase();
    }

    function isIgnoredPoleType(node) {
        const nodeType = normalizeText(getNodeType(node)).toLowerCase();

        // Ignore Katapult placeholder/non-production pole types. Depending on the
        // model, these can be stored as the short name or a value containing "pole".
        const isOtherPole = (
            nodeType === "other" ||
            nodeType === "other pole" ||
            (nodeType.includes("other") && nodeType.includes("pole"))
        );
        const isNewPole = (
            nodeType === "new" ||
            nodeType === "new pole" ||
            (nodeType.includes("new") && nodeType.includes("pole"))
        );
        return isOtherPole || isNewPole;
    }

    function isPoleNode(node) {
        const nodeType = getNodeType(node);
        if (nodeType) return nodeType.includes("pole") && !nodeType.includes("anchor");
        return Boolean(
            findAttribute(node.attributes, CONFIG.oldAttributeNames) ||
            findAttribute(node.attributes, CONFIG.newAttributeNames)
        );
    }

    function normalizeScid(value) {
        const text = normalizeText(value);
        if (!text) return "";

        // Katapult commonly displays values such as "Scid 023". Preserve nonnumeric
        // identifiers, but normalize purely numeric SCIDs by removing leading zeroes.
        const withoutLabel = text.replace(/^scid\s*#?\s*/i, "").trim();
        if (/^\d+$/.test(withoutLabel)) {
            return String(Number(withoutLabel));
        }

        return withoutLabel;
    }


    function getJobName(jobData) { return normalizeText(jobData?.name || jobData?.job_name || jobData?.jobName || jobData?.title || ""); }
    function hammerValue(node) {
        const raw = findRawAttributeObject(node.attributes, CONFIG.hammerTestAttributeNames);
        if (raw == null) return "";
        const leaves = collectLeafValues(raw);
        // The displayed Hammer Test choice is the last meaningful value in
        // timestamped attribute history, not the metadata of the editor.
        const choices = leaves.filter(entry =>
            !entry.path.some(part => /timestamp|user|editor|date|time|id/.test(part))
        );
        return normalizeText(choices.length ? choices[choices.length - 1].text : unwrapAttributeValue(raw));
    }

    function analyze(nodes) {
        const poles = [];
        for (const [nodeId, node] of Object.entries(nodes || {})) {
            if (!node || typeof node !== "object") continue;
            // Only actual Katapult node type "Pole" is in scope.
            // Exclude Other Pole, New Pole, and all other pole-like types.
            if (normalizeName(getNodeType(node)) !== "pole") continue;
            const hammer = hammerValue(node);
            const normalized = normalizeName(hammer);
            const status = normalized === "hammerfail" ? "fail"
                : normalized === "hammerpass" ? "pass"
                : (!normalized || normalized === "na" || normalized === "notapplicable") ? "missing" : "other";
            poles.push({ nodeId, status, hammer, scid: normalizeScid(findAttribute(node.attributes, CONFIG.scidAttributeNames)) });
        }
        const failed = poles.filter(p => p.status === "fail");
        const passed = poles.filter(p => p.status === "pass");
        const missing = poles.filter(p => p.status === "missing");
        const other = poles.filter(p => p.status === "other");
        return { total: poles.length, failed, passed, missing, other };
    }

    function show(result, jobName) {
        document.getElementById("katapult-hammer-counter")?.remove();
        const overlay = document.createElement("div");
        overlay.id = "katapult-hammer-counter";
        overlay.style.cssText = "position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;padding:16px;font-family:Segoe UI,Arial,sans-serif";
        const panel = document.createElement("section");
        panel.style.cssText = "box-sizing:border-box;width:420px;max-width:100%;max-height:90vh;overflow:auto;background:#fff;color:#242424;border-radius:12px;box-shadow:0 16px 48px rgba(0,0,0,.3);padding:22px";
        const title = document.createElement("h2");
        title.textContent = "Katapult Hammer Test Summary";
        title.style.cssText = "font-size:21px;margin:0 0 8px";
        const subtitle = document.createElement("p");
        subtitle.textContent = jobName || "Current Katapult job";
        subtitle.style.cssText = "color:#666;margin:0 0 16px;overflow-wrap:anywhere";
        const rows = [
            ["Total poles", result.total],
            ["Hammer Fail", result.failed.length],
            ["Hammer Pass", result.passed.length],
            ["N/A or missing Hammer Test", result.missing.length],
            ...(result.other.length ? [["Other Hammer Test values", result.other.length]] : []),
            ["Hammer Fail rate", result.total ? (result.failed.length / result.total * 100).toFixed(1) + "%" : "0.0%"]
        ];
        for (const [label, value] of rows) {
            const row = document.createElement("div");
            row.style.cssText = "display:flex;justify-content:space-between;gap:15px;padding:10px 0;border-bottom:1px solid #e5e5e5";
            const name = document.createElement("span"); name.textContent = label;
            const count = document.createElement("strong"); count.textContent = String(value);
            if (label === "Hammer Fail") count.style.color = "#b42318";
            row.append(name,count); panel.appendChild(row);
        }
        const note = document.createElement("p");
        note.textContent = "Counts only nodes whose Katapult Node Type is Pole. Other Pole and New Pole are excluded. The fail rate is Hammer Fail divided by total Pole nodes.";
        note.style.cssText = "font-size:12px;color:#666;line-height:1.5";
        const actions = document.createElement("div");
        actions.style.cssText = "display:flex;justify-content:flex-end;gap:8px";
        const copy = document.createElement("button"); copy.textContent = "Copy Summary"; copy.type = "button";
        const close = document.createElement("button"); close.textContent = "Close"; close.type = "button";
        for (const button of [copy,close]) button.style.cssText = "border:0;border-radius:6px;background:#0078d4;color:white;padding:9px 14px;cursor:pointer";
        copy.addEventListener("click", async () => {
            const text = [jobName, ...rows.map(([label,value]) => `${label}: ${value}`)].join("\n");
            try { await navigator.clipboard.writeText(text); copy.textContent = "Copied"; }
            catch { window.prompt("Copy summary:", text); }
        });
        close.addEventListener("click", () => overlay.remove());
        actions.append(copy,close); panel.prepend(title,subtitle); panel.append(note,actions);
        overlay.appendChild(panel); document.body.appendChild(overlay);
    }

    try {
        if (!/katapult/i.test(location.hostname)) throw new Error("Open a Katapult Pro job first.");
        const candidate = findLoadedJobData();
        if (!candidate?.value?.nodes) throw new Error("No loaded job nodes were found. Wait for the Katapult map to finish loading and try again.");
        const result = analyze(candidate.value.nodes);
        console.log(`[${VERSION}]`, { job: getJobName(candidate.value), source: candidate.path, ...result });
        show(result, getJobName(candidate.value));
    } catch (error) {
        console.error(`[${VERSION}]`, error);
        alert(`${VERSION} failed:\n\n${error.message}`);
    }
})();
