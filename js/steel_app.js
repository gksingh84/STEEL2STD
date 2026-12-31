/*
 * steel_app.js — UI Controller for STEEL2STD (100% Offline Steel Building STAAD Generator)
 */
(function () {
    'use strict';

    var LS_KEY = 'steel2std_project_v1';
    var state = {
        project: SteelModelGen.createSampleProject(),
        model: null,
        activeTab: 'setup',
        activeLoadSub: 'dl',
        undoStack: [],
        selectedPlanCols: {},
        planColPanelOpen: false,
        planVBraceMode: false,
        planPickOpening: null
    };

    function ensureOverrides() {
        if (!state.project.overrides) state.project.overrides = {};
        var ov = state.project.overrides;
        if (!ov.removedMembers) ov.removedMembers = {};
        if (!ov.removedPlates) ov.removedPlates = {};
        if (!ov.betaByKey) ov.betaByKey = {};
        if (!Array.isArray(ov.customMembers)) ov.customMembers = [];
        if (!Array.isArray(ov.customPlates)) ov.customPlates = [];
        if (!Array.isArray(ov.splitPoints)) ov.splitPoints = [];
        return ov;
    }

    function pushUndoSnapshot(label) {
        state.undoStack.push({
            label: label || '3D edit',
            overrides: JSON.parse(JSON.stringify(ensureOverrides()))
        });
        if (state.undoStack.length > 30) state.undoStack.shift();
        updateUndoButton();
    }

    function updateUndoButton() {
        var btn = $('btn-3d-undo');
        if (!btn) return;
        btn.disabled = state.undoStack.length === 0;
        btn.title = state.undoStack.length
            ? ('Undo: ' + state.undoStack[state.undoStack.length - 1].label + ' (Ctrl+Z)')
            : 'Nothing to undo (Ctrl+Z)';
    }

    function undoLastEdit() {
        if (!state.undoStack.length) return;
        var snap = state.undoStack.pop();
        state.project.overrides = snap.overrides;
        updateUndoButton();
        rebuild(true);
        toast('Undid: ' + snap.label);
    }

    function closeModal() {
        var m = $('app-modal');
        if (m) m.classList.remove('open');
        var mb = document.querySelector('#app-modal .modal-box');
        if (mb) mb.style.maxWidth = '';
    }
    function openModal(title, bodyHtml, buttons) {
        $('modal-title').textContent = title;
        $('modal-body').innerHTML = bodyHtml;
        var ft = $('modal-footer');
        ft.innerHTML = '';
        (buttons || []).forEach(function (cfg) {
            var b = document.createElement('button');
            b.className = 'btn ' + (cfg.cls || '');
            b.textContent = cfg.label;
            b.onclick = function () { if (cfg.onClick) cfg.onClick(); };
            ft.appendChild(b);
        });
        $('app-modal').classList.add('open');
    }

    function $(id) { return document.getElementById(id); }
    function esc(s) {
        return String(s === null || s === undefined ? '' : s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }
    function toast(msg) {
        var el = $('toast'); if (!el) return;
        el.textContent = msg;
        el.classList.add('show');
        clearTimeout(toast._t);
        toast._t = setTimeout(function () { el.classList.remove('show'); }, 2600);
    }
    function downloadText(filename, content, mime) {
        var blob = new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
        var a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 800);
    }
    function persist() {
        try { localStorage.setItem(LS_KEY, JSON.stringify(state.project)); } catch (e) {}
    }
    function renderHBraceSummary() {
        var box = $('fr-h-brace-summary');
        if (!box || !state.model) return;
        var list = state.model.bracingLevelsSummary || [];
        var angs = state.model.bracingAngleReport || [];
        var dis = (state.project.framing && state.project.framing.disabledHBraceKeys) || {};
        var disCount = Object.keys(dis).filter(function (k) { return dis[k]; }).length;
        var html = [];
        if (!list.length) {
            html.push('<div><strong>Planned Horizontal Bracing Levels:</strong> None (enable Main Frame / Floor Plan H-Bracing &amp; vertical bracing bays).</div>');
        } else {
            html.push('<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">' +
                '<strong>Planned Horizontal Bracing Levels — uncheck any level to remove (vertical bracings auto-adjust):</strong>' +
                (disCount ? '<button type="button" class="btn btn-sm" id="btn-restore-hbrace-levels" style="padding:2px 7px;font-size:11px;">Restore All (' + disCount + ')</button>' : '') +
                '</div>');
            html.push('<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;">' +
                list.map(function (it) {
                    var cls = it.removed ? 'tag-red' : (it.rule.indexOf('Rule 3') === 0 ? 'tag-amber' : (it.rule.indexOf('Rule 2') === 0 ? 'tag-green' : 'tag-blue'));
                    return '<label class="tag ' + cls + '" style="display:inline-flex;align-items:center;gap:4px;cursor:pointer;' + (it.removed ? 'opacity:0.75;text-decoration:line-through;' : '') + '">' +
                        '<input type="checkbox" class="chk-hbrace-lv" data-hkey="' + esc(it.key || '') + '"' + (it.removed ? '' : ' checked') + ' style="width:12px;height:12px;margin:0;cursor:pointer;">' +
                        '<span>EL ' + Number(it.elev).toFixed(3) + ' m · ' + esc(it.rule) + '</span></label>';
                }).join('') + '</div>');
        }
        if (angs.length) {
            html.push('<table class="data-table" style="margin-top:8px;background:#fff;"><thead><tr><th>Story</th><th class="num">H (m)</th><th class="num">Bay W (m)</th><th class="num">Tiers</th><th class="num">Orig Angle</th><th class="num">Final Angle</th><th>Status (30°–60° Rule)</th></tr></thead><tbody>' +
                angs.map(function (ar) {
                    var tagCls = ar.status === 'optimal' ? 'tag-green' : (ar.status === 'ok' ? 'tag-blue' : (ar.status === 'split' ? 'tag-amber' : 'tag-red'));
                    return '<tr><td>' + esc(ar.story) + '</td><td class="num">' + ar.heightM.toFixed(2) + '</td><td class="num">' + ar.bayWM.toFixed(2) + '</td><td class="num">' + ar.tiers + '</td><td class="num">' + ar.origAngleDeg.toFixed(1) + '°</td><td class="num"><b>' + ar.finalAngleDeg.toFixed(1) + '°</b></td><td><span class="tag ' + tagCls + '">' + esc(ar.note) + '</span></td></tr>';
                }).join('') + '</tbody></table>');
        }
        box.innerHTML = html.join('');
        box.querySelectorAll('.chk-hbrace-lv').forEach(function (chk) {
            chk.onchange = function () {
                var k = chk.getAttribute('data-hkey');
                if (!k) return;
                if (!state.project.framing.disabledHBraceKeys) state.project.framing.disabledHBraceKeys = {};
                if (chk.checked) delete state.project.framing.disabledHBraceKeys[k];
                else state.project.framing.disabledHBraceKeys[k] = true;
                rebuild(true);
            };
        });
        var rst = $('btn-restore-hbrace-levels');
        if (rst) rst.onclick = function () { state.project.framing.disabledHBraceKeys = {}; rebuild(true); };
    }

    function renderSupportCustomUI() {
        var fr = state.project.framing || {};
        var isCustom = (fr.supportType === 'FIXED BUT' || fr.supportType === 'ENFORCED BUT');
        var wrap = $('fr-sup-custom-wrap');
        if (wrap) wrap.style.display = isCustom ? 'block' : 'none';
        var rels = Array.isArray(fr.supportReleases) ? fr.supportReleases : ['MZ'];
        document.querySelectorAll('.chk-sup-dof').forEach(function (chk) {
            chk.checked = rels.indexOf(chk.value) !== -1;
        });
        var prev = $('fr-sup-preview');
        if (prev && state.model) prev.textContent = 'STAAD: ' + (state.model.supportCmd || fr.supportType);
    }

    function ensureBracingCellMap(m) {
        var fr = state.project.framing || (state.project.framing = {});
        if (fr.bracingCellMap && typeof fr.bracingCellMap === 'object') return fr.bracingCellMap;
        // Migrate legacy bracingBayIndices x bracingZRows into independent per-cell map once
        var map = {};
        if (m) {
            var bays = String(fr.bracingBayIndices || '').split(/[\s,;]+/).map(function (s) { return parseInt(s, 10); }).filter(function (v) { return isFinite(v) && v >= 1 && v < m.xCoords.length; });
            var rawZ = String(fr.bracingZRows || '').trim();
            var zNone = rawZ.toUpperCase() === 'NONE';
            var zAll = !rawZ;
            var zToks = (!rawZ || zNone) ? [] : rawZ.split(/[\s,;]+/).map(function (s) { return s.trim().toUpperCase(); }).filter(Boolean);
            if (!zNone) {
                m.zLabels.forEach(function (lbl) {
                    var u = String(lbl).trim().toUpperCase();
                    if (zAll || zToks.indexOf(u) !== -1) {
                        bays.forEach(function (b) { map[u + ':' + b] = true; });
                    }
                });
            }
        }
        fr.bracingCellMap = map;
        return map;
    }

    function syncBraceSummaryFromCellMap(m) {
        var fr = state.project.framing || {};
        var map = ensureBracingCellMap(m);
        var bays = {};
        var rows = {};
        Object.keys(map).forEach(function (k) {
            if (!map[k]) return;
            var idx = k.lastIndexOf(':');
            if (idx === -1) return;
            var rKey = k.slice(0, idx);
            var bNum = parseInt(k.slice(idx + 1), 10);
            if (isFinite(bNum) && bNum >= 1 && bNum < m.xCoords.length) {
                bays[bNum] = true;
                rows[rKey] = true;
            }
        });
        var bayList = Object.keys(bays).map(Number).sort(function (a, b) { return a - b; });
        fr.bracingBayIndices = bayList.join(', ');
        var rowList = m.zLabels.filter(function (lbl) { return rows[String(lbl).trim().toUpperCase()]; });
        fr.bracingZRows = rowList.length === 0 ? 'NONE' : (rowList.length === m.zLabels.length ? '' : rowList.join(', '));
        if ($('fr-br-bays')) $('fr-br-bays').value = fr.bracingBayIndices;
    }

    function renderBraceGridPicker() {
        var box = $('fr-brace-grid-picker');
        if (!box || !state.model) return;
        var m = state.model;
        var fr = state.project.framing || {};
        var cellMap = ensureBracingCellMap(m);
        var activeVRowMap = Object.create(null);
        var totalCells = 0;

        // Build independent Z-Row × X-Bay matrix
        var nBays = Math.max(0, m.xCoords.length - 1);
        var thCells = '';
        for (var hb = 0; hb < nBays; hb++) {
            thCells += '<th style="text-align:center;font-size:10.5px;padding:3px 4px;white-space:nowrap;">' + esc(m.xLabels[hb]) + '–' + esc(m.xLabels[hb + 1]) + '<br><span style="font-weight:400;color:#64748b;">B' + (hb + 1) + '</span></th>';
        }
        var rowHtml = m.zLabels.map(function (lbl) {
            var keyU = String(lbl).trim().toUpperCase();
            var cells = '';
            var rowCnt = 0;
            for (var bi = 0; bi < nBays; bi++) {
                var bNum = bi + 1;
                var cKey = keyU + ':' + bNum;
                var chk = Boolean(cellMap[cKey]);
                if (chk) { rowCnt++; totalCells++; activeVRowMap[keyU] = true; }
                cells += '<td style="text-align:center;padding:3px;background:' + (chk ? '#f3e8ff' : '') + ';">' +
                    '<input type="checkbox" class="chk-br-cell" data-ckey="' + esc(cKey) + '"' + (chk ? ' checked' : '') + ' style="width:13px;height:13px;margin:0;cursor:pointer;" title="Row ' + esc(lbl) + ' · Bay ' + bNum + ' (' + esc(m.xLabels[bi]) + '–' + esc(m.xLabels[bi + 1]) + ')">' +
                '</td>';
            }
            return '<tr>' +
                '<td style="white-space:nowrap;padding:3px 6px;"><strong style="color:' + (rowCnt ? '#6d28d9' : '#475569') + ';">Row ' + esc(lbl) + '</strong>' +
                    ' <button type="button" class="btn btn-sm btn-br-row-all" data-zrow="' + esc(keyU) + '" style="padding:0 4px;font-size:9.5px;" title="Brace all bays on Row ' + esc(lbl) + '">All</button>' +
                    ' <button type="button" class="btn btn-sm btn-br-row-clr" data-zrow="' + esc(keyU) + '" style="padding:0 4px;font-size:9.5px;" title="Clear all bays on Row ' + esc(lbl) + '">Clr</button>' +
                '</td>' + cells + '</tr>';
        }).join('');

        box.innerHTML =
            '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:5px;">' +
                '<strong>Vertical Bracing Locations (Independent per Grid Row × Bay) — <span style="color:#6d28d9;">' + totalCells + ' bay(s)</span></strong>' +
                '<button type="button" class="btn btn-sm" id="btn-br-clear-all" style="padding:1px 8px;font-size:11px;">Clear All</button>' +
            '</div>' +
            '<div style="overflow-x:auto;">' +
                '<table class="data-table" style="background:#fff;font-size:11px;margin:0;">' +
                    '<thead><tr><th style="width:120px;">Z-Row</th>' + thCells + '</tr></thead>' +
                    '<tbody>' + rowHtml + '</tbody>' +
                '</table>' +
            '</div>';

        box.querySelectorAll('.chk-br-cell').forEach(function (chk) {
            chk.onchange = function () {
                var ck = chk.getAttribute('data-ckey');
                if (chk.checked) cellMap[ck] = true;
                else delete cellMap[ck];
                syncBraceSummaryFromCellMap(m);
                rebuild(true);
            };
        });
        box.querySelectorAll('.btn-br-row-all').forEach(function (btn) {
            btn.onclick = function () {
                var zu = btn.getAttribute('data-zrow');
                for (var bi = 1; bi <= nBays; bi++) cellMap[zu + ':' + bi] = true;
                syncBraceSummaryFromCellMap(m);
                rebuild(true);
            };
        });
        box.querySelectorAll('.btn-br-row-clr').forEach(function (btn) {
            btn.onclick = function () {
                var zu = btn.getAttribute('data-zrow');
                for (var bi = 1; bi <= nBays; bi++) delete cellMap[zu + ':' + bi];
                syncBraceSummaryFromCellMap(m);
                rebuild(true);
            };
        });
        if ($('btn-br-clear-all')) $('btn-br-clear-all').onclick = function () {
            state.project.framing.bracingCellMap = {};
            syncBraceSummaryFromCellMap(m);
            rebuild(true);
        };

        // Matching Horizontal Bracing Grid Picker Card (longitudinal X only — no transverse Z struts;
        // Z-rows automatically follow Vertical Bracing Z-rows and cannot be enabled if V-bracing is OFF)
        var hBox = $('fr-hbrace-grid-picker');
        if (!hBox) return;
        var rawHBStr = String(fr.hBraceBayIndices || '').trim();
        var hBaysNone = (rawHBStr.toUpperCase() === 'NONE');
        var rawHB = (!rawHBStr || hBaysNone) ? [] : rawHBStr.split(/[\s,;]+/).map(function (s) { return parseInt(s, 10); }).filter(function (v) { return isFinite(v); });
        var allHBSelected = !rawHBStr;

        var rawHZStr = String(fr.hBraceZRows || '').trim();
        var hZNone = (rawHZStr.toUpperCase() === 'NONE');
        var rawHZ = (!rawHZStr || hZNone) ? [] : rawHZStr.split(/[\s,;]+/).map(function (s) { return s.trim().toUpperCase(); }).filter(Boolean);
        var allHZSelected = !rawHZStr;

        var hxHtml = [];
        for (var hbi = 0; hbi < m.xCoords.length - 1; hbi++) {
            var hBayNum = hbi + 1;
            var hChecked = !hBaysNone && (allHBSelected || rawHB.indexOf(hBayNum) !== -1);
            hxHtml.push('<label class="tag ' + (hChecked ? 'tag-blue' : 'tag-slate') + '" style="display:inline-flex;align-items:center;gap:4px;cursor:pointer;">' +
                '<input type="checkbox" class="chk-hbr-xbay" value="' + hBayNum + '"' + (hChecked ? ' checked' : '') + ' style="width:12px;height:12px;margin:0;cursor:pointer;">' +
                '<span>' + esc(m.xLabels[hbi]) + '–' + esc(m.xLabels[hbi + 1]) + '</span></label>');
        }
        var hzHtml = m.zLabels.map(function (lbl) {
            var keyU = String(lbl).trim().toUpperCase();
            var vRowOn = Boolean(activeVRowMap[keyU]);
            var hRowChecked = vRowOn && !hZNone && (allHZSelected || rawHZ.indexOf(keyU) !== -1);
            return '<label class="tag ' + (hRowChecked ? 'tag-green' : 'tag-slate') + '" style="display:inline-flex;align-items:center;gap:4px;cursor:' + (vRowOn ? 'pointer' : 'not-allowed') + ';opacity:' + (vRowOn ? '1' : '0.5') + ';" title="' + (vRowOn ? 'Toggle longitudinal horizontal bracing along Row ' + esc(lbl) : 'Disabled because Vertical Bracing on Row ' + esc(lbl) + ' is OFF') + '">' +
                '<input type="checkbox" class="chk-hbr-zrow" value="' + esc(lbl) + '"' + (hRowChecked ? ' checked' : '') + (vRowOn ? '' : ' disabled') + ' style="width:12px;height:12px;margin:0;cursor:' + (vRowOn ? 'pointer' : 'not-allowed') + ';">' +
                '<span>Row ' + esc(lbl) + (vRowOn ? '' : ' (V-off)') + '</span></label>';
        }).join('');

        hBox.innerHTML =
            '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:5px;">' +
                '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">' +
                    '<strong>Horizontal Bracing X-Grid Bays:</strong>' + hxHtml.join('') +
                '</div>' +
                '<span style="display:flex;gap:4px;">' +
                    '<button type="button" class="btn btn-sm" id="btn-hbr-all" style="padding:1px 7px;font-size:11px;">All Active</button>' +
                    '<button type="button" class="btn btn-sm" id="btn-hbr-clear" style="padding:1px 7px;font-size:11px;">Clear</button>' +
                '</span>' +
            '</div>' +
            '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">' +
                '<strong>Horizontal Bracing Z-Grid Rows:</strong>' + hzHtml +
            '</div>';

        hBox.querySelectorAll('.chk-hbr-xbay').forEach(function (chk) {
            chk.onchange = function () {
                var picked = [];
                hBox.querySelectorAll('.chk-hbr-xbay:checked').forEach(function (c) { picked.push(c.value); });
                var totalBays = Math.max(0, m.xCoords.length - 1);
                if (picked.length === 0) state.project.framing.hBraceBayIndices = 'NONE';
                else if (picked.length === totalBays) state.project.framing.hBraceBayIndices = '';
                else state.project.framing.hBraceBayIndices = picked.join(', ');
                rebuild(true);
            };
        });
        hBox.querySelectorAll('.chk-hbr-zrow').forEach(function (chk) {
            chk.onchange = function () {
                var enabledV = hBox.querySelectorAll('.chk-hbr-zrow:not(:disabled)');
                var picked = [];
                hBox.querySelectorAll('.chk-hbr-zrow:checked:not(:disabled)').forEach(function (c) { picked.push(c.value); });
                if (picked.length === 0) state.project.framing.hBraceZRows = 'NONE';
                else if (picked.length === enabledV.length) state.project.framing.hBraceZRows = '';
                else state.project.framing.hBraceZRows = picked.join(', ');
                rebuild(true);
            };
        });
        if ($('btn-hbr-all')) $('btn-hbr-all').onclick = function () {
            state.project.framing.hBraceBayIndices = '';
            state.project.framing.hBraceZRows = '';
            rebuild(true);
        };
        if ($('btn-hbr-clear')) $('btn-hbr-clear').onclick = function () {
            state.project.framing.hBraceBayIndices = 'NONE';
            state.project.framing.hBraceZRows = 'NONE';
            rebuild(true);
        };

        // Floor / Roof Plan H-Bracing X-Bay Picker (choose subset of V-braced bays for floor/roof plan diagonals)
        var pBox = $('fr-planbrace-grid-picker');
        if (!pBox) return;
        var vBraceBaySetUI = Object.create(null);
        (m.braceBays || []).forEach(function (bi0) { vBraceBaySetUI[bi0] = true; });
        var rawPBStr = String(fr.planBraceBayIndices || '').trim();
        var pBaysNone = (rawPBStr.toUpperCase() === 'NONE');
        var rawPB = (!rawPBStr || pBaysNone) ? [] : rawPBStr.split(/[\s,;]+/).map(function (s) { return parseInt(s, 10); }).filter(function (v) { return isFinite(v); });
        var allPBSelected = !rawPBStr;
        var pxHtml = [];
        for (var pbi = 0; pbi < m.xCoords.length - 1; pbi++) {
            var pBayNum = pbi + 1;
            var hasVB = Boolean(vBraceBaySetUI[pbi]);
            var pChecked = hasVB && !pBaysNone && (allPBSelected || rawPB.indexOf(pBayNum) !== -1);
            pxHtml.push('<label class="tag ' + (pChecked ? 'tag-blue' : 'tag-slate') + '" style="display:inline-flex;align-items:center;gap:4px;cursor:' + (hasVB ? 'pointer' : 'not-allowed') + ';opacity:' + (hasVB ? '1' : '0.5') + ';" title="' + (hasVB ? 'Toggle Floor / Roof Plan H-Bracing in Bay ' + pBayNum + ' (' + esc(m.xLabels[pbi]) + '–' + esc(m.xLabels[pbi + 1]) + ')' : 'No Vertical Bracing in Bay ' + pBayNum) + '">' +
                '<input type="checkbox" class="chk-pbr-xbay" value="' + pBayNum + '"' + (pChecked ? ' checked' : '') + (hasVB ? '' : ' disabled') + ' style="width:12px;height:12px;margin:0;cursor:' + (hasVB ? 'pointer' : 'not-allowed') + ';">' +
                '<span>' + esc(m.xLabels[pbi]) + '–' + esc(m.xLabels[pbi + 1]) + (hasVB ? '' : ' (no V)') + '</span></label>');
        }
        pBox.innerHTML =
            '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">' +
                '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">' +
                    '<strong style="color:#5b21b6;">Floor / Roof Plan Bracing Bays:</strong>' + pxHtml.join('') +
                '</div>' +
                '<span style="display:flex;gap:4px;">' +
                    '<button type="button" class="btn btn-sm" id="btn-pbr-all" style="padding:1px 7px;font-size:11px;">All V-Braced</button>' +
                    '<button type="button" class="btn btn-sm" id="btn-pbr-clear" style="padding:1px 7px;font-size:11px;">Clear</button>' +
                '</span>' +
            '</div>';
        pBox.querySelectorAll('.chk-pbr-xbay').forEach(function (chk) {
            chk.onchange = function () {
                var enabledV = pBox.querySelectorAll('.chk-pbr-xbay:not(:disabled)');
                var picked = [];
                pBox.querySelectorAll('.chk-pbr-xbay:checked:not(:disabled)').forEach(function (c) { picked.push(c.value); });
                if (picked.length === 0) state.project.framing.planBraceBayIndices = 'NONE';
                else if (picked.length === enabledV.length) state.project.framing.planBraceBayIndices = '';
                else state.project.framing.planBraceBayIndices = picked.join(', ');
                rebuild(true);
            };
        });
        if ($('btn-pbr-all')) $('btn-pbr-all').onclick = function () {
            state.project.framing.planBraceBayIndices = '';
            rebuild(true);
        };
        if ($('btn-pbr-clear')) $('btn-pbr-clear').onclick = function () {
            state.project.framing.planBraceBayIndices = 'NONE';
            rebuild(true);
        };
    }

    function ensureAddGrids() {
        if (!state.project.geometry) state.project.geometry = {};
        if (!Array.isArray(state.project.geometry.addXGrids)) state.project.geometry.addXGrids = [];
        if (!Array.isArray(state.project.geometry.addZGrids)) state.project.geometry.addZGrids = [];
        if (!Array.isArray(state.project.additionalColumns)) state.project.additionalColumns = [];
        return {
            addX: state.project.geometry.addXGrids,
            addZ: state.project.geometry.addZGrids,
            cols: state.project.additionalColumns
        };
    }

    function renderAddGridsUI() {
        var badge = $('add-grid-badge');
        var xTbl = $('add-xgrids-table');
        var zTbl = $('add-zgrids-table');
        var cTbl = $('add-cols-table');
        if (!xTbl || !zTbl || !cTbl) return;
        var g = ensureAddGrids();
        var m = state.model;
        if (badge) {
            var activeX = g.addX.filter(function (x) { return x && x.enabled !== false; }).length;
            var activeZ = g.addZ.filter(function (z) { return z && z.enabled !== false; }).length;
            var activeC = (m && m.addColumnsMeta) ? m.addColumnsMeta.length : g.cols.filter(function (c) { return c && c.enabled !== false; }).length;
            badge.textContent = activeX + ' X · ' + activeZ + ' Z · ' + activeC + ' Cols';
            badge.className = 'tag ' + ((activeX || activeZ || activeC) ? 'tag-green' : 'tag-slate');
        }

        function renderAxisTable(tbl, emptyEl, list, axis) {
            var tb = tbl.querySelector('tbody');
            if (!tb) return;
            if (emptyEl) emptyEl.style.display = list.length ? 'none' : 'block';
            tb.innerHTML = list.map(function (item, idx) {
                return '<tr data-idx="' + idx + '">' +
                    '<td style="text-align:center;"><input type="checkbox" class="ag-en"' + (item.enabled !== false ? ' checked' : '') + '></td>' +
                    '<td><input type="text" class="ag-lbl" value="' + esc(item.label || '') + '" style="width:100%;min-width:60px;"></td>' +
                    '<td><input type="number" step="any" placeholder="e.g. 50.50" class="ag-coord" value="' + esc(item.coordM !== undefined ? item.coordM : 0) + '" style="width:100%;"></td>' +
                    '<td style="text-align:center;"><button type="button" class="btn btn-sm btn-danger ag-del" style="padding:1px 6px;">×</button></td>' +
                '</tr>';
            }).join('');
            tb.querySelectorAll('tr').forEach(function (tr) {
                var i = parseInt(tr.getAttribute('data-idx'), 10);
                var it = list[i];
                if (!it) return;
                tr.querySelector('.ag-en').onchange = function (e) { it.enabled = e.target.checked; rebuild(true); };
                var lblInp = tr.querySelector('.ag-lbl');
                lblInp.oninput = function (e) { it.label = e.target.value; rebuild(true, true); };
                lblInp.onchange = function (e) { it.label = e.target.value; rebuild(true); };
                var coordInp = tr.querySelector('.ag-coord');
                coordInp.oninput = function (e) {
                    var raw = String(e.target.value).trim();
                    if (raw === '' || raw === '-' || raw === '.' || raw === '-.') return;
                    var num = Number(raw);
                    if (isFinite(num)) { it.coordM = num; rebuild(true, true); }
                };
                coordInp.onchange = function (e) {
                    var num = Number(e.target.value);
                    it.coordM = isFinite(num) ? num : 0;
                    rebuild(true);
                };
                tr.querySelector('.ag-del').onclick = function () {
                    var delId = it.id;
                    list.splice(i, 1);
                    // Remove additional columns referencing the deleted grid line
                    if (axis === 'X') state.project.additionalColumns = g.cols.filter(function (c) { return c.xRef !== delId; });
                    else state.project.additionalColumns = g.cols.filter(function (c) { return c.zRef !== delId; });
                    rebuild(true);
                };
            });
        }
        renderAxisTable(xTbl, $('add-xgrids-empty'), g.addX, 'X');
        renderAxisTable(zTbl, $('add-zgrids-empty'), g.addZ, 'Z');

        var cBody = cTbl.querySelector('tbody');
        var cEmpty = $('add-cols-empty');
        if (cEmpty) cEmpty.style.display = g.cols.length ? 'none' : 'block';
        if (!cBody) return;
        var mainXOpts = m ? m.xLabels.map(function (lbl, i) { return { ref: 'main:' + i, text: lbl + ' (Main · ' + m.xCoords[i] + 'm)' }; }) : [];
        var addXOpts = g.addX.filter(function (x) { return x && x.enabled !== false; }).map(function (x) { return { ref: x.id, text: (x.label || x.id) + ' (Add · ' + (x.coordM || 0) + 'm)' }; });
        var allXOpts = addXOpts.concat(mainXOpts);

        var mainZOpts = m ? m.zLabels.map(function (lbl, i) { return { ref: 'main:' + i, text: lbl + ' (Main · ' + m.zCoords[i] + 'm)' }; }) : [];
        var addZOpts = g.addZ.filter(function (z) { return z && z.enabled !== false; }).map(function (z) { return { ref: z.id, text: (z.label || z.id) + ' (Add · ' + (z.coordM || 0) + 'm)' }; });
        var allZOpts = addZOpts.concat(mainZOpts);

        var defBase = (m && m.activeLevels && m.activeLevels.length) ? m.activeLevels[0].elevation : 0;
        var defTop = (m && m.activeLevels && m.activeLevels.length) ? m.activeLevels[m.activeLevels.length - 1].elevation : 10;

        cBody.innerHTML = g.cols.map(function (col, idx) {
            var xSel = allXOpts.map(function (o) { return '<option value="' + esc(o.ref) + '"' + (col.xRef === o.ref ? ' selected' : '') + '>' + esc(o.text) + '</option>'; }).join('');
            var zSel = allZOpts.map(function (o) { return '<option value="' + esc(o.ref) + '"' + (col.zRef === o.ref ? ' selected' : '') + '>' + esc(o.text) + '</option>'; }).join('');
            return '<tr data-idx="' + idx + '">' +
                '<td style="text-align:center;"><input type="checkbox" class="ac-en"' + (col.enabled !== false ? ' checked' : '') + '></td>' +
                '<td><select class="ac-xref" style="width:100%;min-width:125px;">' + xSel + '</select></td>' +
                '<td><select class="ac-zref" style="width:100%;min-width:125px;">' + zSel + '</select></td>' +
                '<td><input type="number" step="any" class="ac-base" placeholder="' + defBase + '" value="' + (col.baseElev !== '' && col.baseElev !== undefined && col.baseElev !== null ? esc(col.baseElev) : '') + '" style="width:100%;"></td>' +
                '<td><input type="number" step="any" class="ac-top" placeholder="' + defTop + '" value="' + (col.topElev !== '' && col.topElev !== undefined && col.topElev !== null ? esc(col.topElev) : '') + '" style="width:100%;"></td>' +
                '<td style="text-align:center;"><input type="checkbox" class="ac-tie"' + (col.connectBeams ? ' checked' : '') + ' title="Connect column to enclosing main beams at every level it reaches"></td>' +
                '<td style="text-align:center;"><button type="button" class="btn btn-sm btn-danger ac-del" style="padding:1px 6px;">×</button></td>' +
            '</tr>';
        }).join('');

        cBody.querySelectorAll('tr').forEach(function (tr) {
            var i = parseInt(tr.getAttribute('data-idx'), 10);
            var col = g.cols[i];
            if (!col) return;
            tr.querySelector('.ac-en').onchange = function (e) { col.enabled = e.target.checked; rebuild(true); };
            tr.querySelector('.ac-xref').onchange = function (e) { col.xRef = e.target.value; rebuild(true); };
            tr.querySelector('.ac-zref').onchange = function (e) { col.zRef = e.target.value; rebuild(true); };
            tr.querySelector('.ac-base').oninput = function (e) {
                var raw = String(e.target.value).trim();
                if (raw === '' || raw === '-' || raw === '.' || raw === '-.') return;
                var num = Number(raw);
                if (isFinite(num)) { col.baseElev = num; rebuild(true, true); }
            };
            tr.querySelector('.ac-base').onchange = function (e) { col.baseElev = e.target.value === '' ? '' : (isFinite(Number(e.target.value)) ? Number(e.target.value) : ''); rebuild(true); };
            tr.querySelector('.ac-top').oninput = function (e) {
                var raw = String(e.target.value).trim();
                if (raw === '' || raw === '-' || raw === '.' || raw === '-.') return;
                var num = Number(raw);
                if (isFinite(num)) { col.topElev = num; rebuild(true, true); }
            };
            tr.querySelector('.ac-top').onchange = function (e) { col.topElev = e.target.value === '' ? '' : (isFinite(Number(e.target.value)) ? Number(e.target.value) : ''); rebuild(true); };
            tr.querySelector('.ac-tie').onchange = function (e) { col.connectBeams = e.target.checked; rebuild(true); };
            tr.querySelector('.ac-del').onclick = function () { g.cols.splice(i, 1); rebuild(true); };
        });
    }

    function renderCustomBraceTables() {
        var m = state.model;
        if (!m) return;
        var fr = state.project.framing || (state.project.framing = {});
        if (!Array.isArray(fr.customHBraces)) fr.customHBraces = [];
        if (!Array.isArray(fr.vertBraceShifts)) fr.vertBraceShifts = [];

        // 1. Custom Horizontal Bracings table
        var chTbl = $('cust-hbr-table');
        var chEmpty = $('cust-hbr-empty');
        if (chTbl) {
            var chBody = chTbl.querySelector('tbody');
            if (chEmpty) chEmpty.style.display = fr.customHBraces.length ? 'none' : 'block';
            var zOpts = m.zLabels.map(function (l) { return '<option value="' + esc(l) + '">' + esc(l) + '</option>'; }).join('');
            var xOpts = m.xLabels.map(function (l) { return '<option value="' + esc(l) + '">' + esc(l) + '</option>'; }).join('');
            chBody.innerHTML = fr.customHBraces.map(function (ch, idx) {
                return '<tr data-idx="' + idx + '">' +
                    '<td style="text-align:center;"><input type="checkbox" class="chb-en"' + (ch.enabled !== false ? ' checked' : '') + '></td>' +
                    '<td><select class="chb-z">' + zOpts + '</select></td>' +
                    '<td><select class="chb-x1">' + xOpts + '</select></td>' +
                    '<td><select class="chb-x2">' + xOpts + '</select></td>' +
                    '<td><input type="number" step="any" class="chb-el" value="' + esc(ch.elevM !== undefined ? ch.elevM : 9) + '" style="width:100%;"></td>' +
                    '<td style="text-align:center;"><button type="button" class="btn btn-sm btn-danger chb-del" style="padding:1px 6px;">×</button></td>' +
                '</tr>';
            }).join('');
            chBody.querySelectorAll('tr').forEach(function (tr) {
                var i = parseInt(tr.getAttribute('data-idx'), 10);
                var ch = fr.customHBraces[i];
                if (!ch) return;
                tr.querySelector('.chb-z').value = ch.zRow || m.zLabels[0] || '';
                tr.querySelector('.chb-x1').value = ch.xFrom || m.xLabels[0] || '';
                tr.querySelector('.chb-x2').value = ch.xTo || m.xLabels[Math.min(1, m.xLabels.length - 1)] || '';
                tr.querySelector('.chb-en').onchange = function (e) { ch.enabled = e.target.checked; rebuild(true); };
                tr.querySelector('.chb-z').onchange = function (e) { ch.zRow = e.target.value; rebuild(true); };
                tr.querySelector('.chb-x1').onchange = function (e) { ch.xFrom = e.target.value; rebuild(true); };
                tr.querySelector('.chb-x2').onchange = function (e) { ch.xTo = e.target.value; rebuild(true); };
                var elInp = tr.querySelector('.chb-el');
                elInp.oninput = function (e) {
                    var raw = String(e.target.value).trim();
                    if (raw === '' || raw === '-' || raw === '.' || raw === '-.') return;
                    var num = Number(raw);
                    if (isFinite(num)) { ch.elevM = num; rebuild(true, true); }
                };
                elInp.onchange = function (e) { ch.elevM = Number(e.target.value) || 0; rebuild(true); };
                tr.querySelector('.chb-del').onclick = function () { fr.customHBraces.splice(i, 1); rebuild(true); };
            });
        }

        // 2. Vertical Bracing Shift / Override table
        var vsTbl = $('vbr-shift-table');
        var vsEmpty = $('vbr-shift-empty');
        if (vsTbl) {
            var vsBody = vsTbl.querySelector('tbody');
            if (vsEmpty) vsEmpty.style.display = fr.vertBraceShifts.length ? 'none' : 'block';
            var zOptsV = m.zLabels.map(function (l) { return '<option value="' + esc(l) + '">' + esc(l) + '</option>'; }).join('');
            var bayOpts = [];
            for (var bi = 0; bi < m.xCoords.length - 1; bi++) {
                bayOpts.push('<option value="' + (bi + 1) + '">B' + (bi + 1) + ' (' + esc(m.xLabels[bi]) + '–' + esc(m.xLabels[bi + 1]) + ')</option>');
            }
            var bayOptsHtml = bayOpts.join('');
            vsBody.innerHTML = fr.vertBraceShifts.map(function (sh, idx) {
                return '<tr data-idx="' + idx + '">' +
                    '<td style="text-align:center;"><input type="checkbox" class="vbs-en"' + (sh.enabled !== false ? ' checked' : '') + '></td>' +
                    '<td><select class="vbs-mode"><option value="shift">Shift (Move)</option><option value="add">Add Only</option><option value="off">Turn Off</option></select></td>' +
                    '<td><select class="vbs-z">' + zOptsV + '</select></td>' +
                    '<td><select class="vbs-fb">' + bayOptsHtml + '</select></td>' +
                    '<td><select class="vbs-tb">' + bayOptsHtml + '</select></td>' +
                    '<td><input type="number" step="any" class="vbs-emin" value="' + esc(sh.elevMin !== undefined ? sh.elevMin : 0) + '" style="width:100%;"></td>' +
                    '<td><input type="number" step="any" class="vbs-emax" value="' + esc(sh.elevMax !== undefined ? sh.elevMax : 10) + '" style="width:100%;"></td>' +
                    '<td style="text-align:center;"><button type="button" class="btn btn-sm btn-danger vbs-del" style="padding:1px 6px;">×</button></td>' +
                '</tr>';
            }).join('');
            vsBody.querySelectorAll('tr').forEach(function (tr) {
                var i = parseInt(tr.getAttribute('data-idx'), 10);
                var sh = fr.vertBraceShifts[i];
                if (!sh) return;
                tr.querySelector('.vbs-mode').value = sh.mode || 'shift';
                tr.querySelector('.vbs-z').value = sh.zRow || m.zLabels[0] || '';
                tr.querySelector('.vbs-fb').value = String(sh.fromBay || 1);
                tr.querySelector('.vbs-tb').value = String(sh.toBay || Math.min(2, m.xCoords.length - 1));
                tr.querySelector('.vbs-fb').disabled = (sh.mode === 'add');
                tr.querySelector('.vbs-tb').disabled = (sh.mode === 'off');
                tr.querySelector('.vbs-en').onchange = function (e) { sh.enabled = e.target.checked; rebuild(true); };
                tr.querySelector('.vbs-mode').onchange = function (e) { sh.mode = e.target.value; rebuild(true); };
                tr.querySelector('.vbs-z').onchange = function (e) { sh.zRow = e.target.value; rebuild(true); };
                tr.querySelector('.vbs-fb').onchange = function (e) { sh.fromBay = parseInt(e.target.value, 10) || 1; rebuild(true); };
                tr.querySelector('.vbs-tb').onchange = function (e) { sh.toBay = parseInt(e.target.value, 10) || 1; rebuild(true); };
                var eMinInp = tr.querySelector('.vbs-emin');
                eMinInp.oninput = function (e) {
                    var raw = String(e.target.value).trim();
                    if (raw === '' || raw === '-' || raw === '.' || raw === '-.') return;
                    var num = Number(raw);
                    if (isFinite(num)) { sh.elevMin = num; rebuild(true, true); }
                };
                eMinInp.onchange = function (e) { sh.elevMin = Number(e.target.value) || 0; rebuild(true); };
                var eMaxInp = tr.querySelector('.vbs-emax');
                eMaxInp.oninput = function (e) {
                    var raw = String(e.target.value).trim();
                    if (raw === '' || raw === '-' || raw === '.' || raw === '-.') return;
                    var num = Number(raw);
                    if (isFinite(num)) { sh.elevMax = num; rebuild(true, true); }
                };
                eMaxInp.onchange = function (e) { sh.elevMax = Number(e.target.value) || 0; rebuild(true); };
                tr.querySelector('.vbs-del').onclick = function () { fr.vertBraceShifts.splice(i, 1); rebuild(true); };
            });
        }
    }

    function rebuild(refresh3D, skipAddGridTable) {
        state.model = SteelModelGen.build(state.project);
        persist();
        renderKPIs();
        renderSchematics();
        if (!skipAddGridTable) renderAddGridsUI();
        renderOpeningsTable();
        renderBraceGridPicker();
        if (!skipAddGridTable) renderCustomBraceTables();
        renderSupportCustomUI();
        renderHBraceSummary();
        renderTrussUI();
        renderSteppedColUI();
        renderLevelsRangeSummary();
        renderExport();
        update3DSideLists();
        if (refresh3D !== false && Steel3D.initialized && state.activeTab === 'preview3d') {
            Steel3D.updateModel(state.model, true);
            syncClipLevelOptions();
        }
    }

    function switchTab(tabId) {
        state.activeTab = tabId;
        document.querySelectorAll('#main-tabs .tab-btn').forEach(function (b) {
            b.classList.toggle('active', b.getAttribute('data-tab') === tabId);
        });
        document.querySelectorAll('.tab-panel').forEach(function (p) {
            p.classList.toggle('active', p.id === 'tab-' + tabId);
        });
        var ws = document.querySelector('.workspace');
        if (ws) ws.classList.toggle('full-width', tabId === 'preview3d');
        if (tabId === 'loads') renderLoadPanes();
        if (tabId === 'export') renderExport();
        if (tabId === 'preview3d') {
            if (!state.model) state.model = SteelModelGen.build(state.project);
            init3DViewer();
            Steel3D.resize();
            Steel3D.updateModel(state.model, false);
            syncClipLevelOptions();
            update3DSideLists();
        }
    }

    function init3DViewer() {
        Steel3D.onClipBoundsChange = syncClipUiFromState;
        Steel3D.init($('steel-3d-container'), {
            onSelect: renderInspector,
            onMultiSelect: updateSelectionPanel,
            onDeleteMember: function (ent) { removeEntities([ent]); },
            onDeletePlate: function (ent) { removeEntities([ent]); },
            onPickBeamNodes: updatePickedBeamNodesUI,
            onPickBeamOrtho: handleOrthoBeamSnap,
            onPickNodes: updatePickedDeckNodesUI,
            onMeasure: renderMeasureReadout,
            onDoubleClick: function (ent) { renderInspector(ent); openMemberDetailModal(ent); }
        });
    }

    function update3DSideLists() {
        var m = state.model;
        if (!m) return;
        var pill = $('viewer-counts-pill');
        if (pill) {
            pill.textContent = m.stats.nodes + ' Nodes · ' + m.members.length + ' Members · ' + m.plates.length + ' Plates';
        }
        var ov = ensureOverrides();
        var cbList = $('custom-beams-list');
        var cbCnt = $('custom-beams-count');
        var cbClr = $('btn-3d-clear-custom-beams');
        if (cbCnt) cbCnt.textContent = ov.customMembers.length;
        if (cbClr) cbClr.disabled = ov.customMembers.length === 0;
        if (cbList) {
            if (!ov.customMembers.length) cbList.textContent = 'None added.';
            else cbList.innerHTML = ov.customMembers.map(function (cm, i) {
                return '<div class="removed-mem-item"><span><b>' + esc(cm.kind.replace('_', ' ')) + '</b> ' + esc(cm.label || '') + '</span><button class="btn btn-sm btn-danger" style="padding:1px 5px;" data-del-cm="' + i + '">✕</button></div>';
            }).join('');
            cbList.querySelectorAll('[data-del-cm]').forEach(function (b) {
                b.onclick = function () {
                    pushUndoSnapshot('remove custom member');
                    ov.customMembers.splice(parseInt(b.getAttribute('data-del-cm'), 10), 1);
                    rebuild(true);
                };
            });
        }
        var cpList = $('custom-plates-list');
        var cpCnt = $('custom-plates-count');
        var cpClr = $('btn-3d-clear-custom-plates');
        if (cpCnt) cpCnt.textContent = ov.customPlates.length;
        if (cpClr) cpClr.disabled = ov.customPlates.length === 0;
        if (cpList) {
            if (!ov.customPlates.length) cpList.textContent = 'None added.';
            else cpList.innerHTML = ov.customPlates.map(function (cp, i) {
                return '<div class="removed-mem-item"><span><b>' + (cp.thicknessMm || 150) + 'mm</b> ' + esc(cp.levelName || '') + '</span><button class="btn btn-sm btn-danger" style="padding:1px 5px;" data-del-cp="' + i + '">✕</button></div>';
            }).join('');
            cpList.querySelectorAll('[data-del-cp]').forEach(function (b) {
                b.onclick = function () {
                    pushUndoSnapshot('remove custom plate');
                    ov.customPlates.splice(parseInt(b.getAttribute('data-del-cp'), 10), 1);
                    rebuild(true);
                };
            });
        }
        var remMemCnt = Object.keys(ov.removedMembers).length;
        var remPlCnt = Object.keys(ov.removedPlates).length;
        var betaCnt = Object.keys(ov.betaByKey).length;
        var remPanel = $('removed-overrides-panel');
        if (remPanel) {
            var hasAny = (remMemCnt + remPlCnt + betaCnt) > 0;
            remPanel.style.display = hasAny ? 'block' : 'none';
            if (hasAny) {
                $('removed-overrides-summary').textContent = remMemCnt + ' removed member(s) · ' + remPlCnt + ' removed plate(s) · ' + betaCnt + ' BETA override(s)';
            }
        }
    }

    function syncClipLevelOptions() {
        var sel = $('clip-level-preset');
        if (!sel || !state.model) return;
        var prev = sel.value;
        sel.innerHTML = '<option value="">Quick Level Plan Slice...</option>' +
            state.model.activeLevels.map(function (lv, i) {
                return '<option value="' + i + '">' + esc(lv.name) + ' (' + lv.elevation + ' m)</option>';
            }).join('');
        sel.value = prev;
    }

    function syncClipUiFromState(c) {
        if (!c || !$('clip-x-min')) return;
        $('v-clip-en').checked = Boolean(c.enabled);
        $('clip-show-box').checked = Boolean(c.showBox);
        [['x', c.baseMinX, c.baseMaxX, c.xMin, c.xMax], ['y', c.baseMinY, c.baseMaxY, c.yMin, c.yMax], ['z', c.baseMinZ, c.baseMaxZ, c.zMin, c.zMax]].forEach(function (ax) {
            var k = ax[0], lo = ax[1], hi = ax[2], v1 = ax[3], v2 = ax[4];
            var n1 = $('clip-' + k + '-min'), n2 = $('clip-' + k + '-max');
            var r1 = $('clip-' + k + '-min-r'), r2 = $('clip-' + k + '-max-r');
            n1.value = v1.toFixed(2); n2.value = v2.toFixed(2);
            r1.min = lo.toFixed(2); r1.max = hi.toFixed(2); r1.value = v1.toFixed(2);
            r2.min = lo.toFixed(2); r2.max = hi.toFixed(2); r2.value = v2.toFixed(2);
        });
    }

    function setClipActiveBtn(id) {
        ['clip-btn-full', 'clip-btn-plan', 'clip-btn-elev', 'clip-btn-sec'].forEach(function (bid) {
            var el = $(bid);
            if (el) el.classList.toggle('active', bid === id);
        });
    }

    function setToolMode(mode) {
        Steel3D.setInteractionMode(mode);
        var map = {
            inspect: 'tool-inspect', multi: 'tool-multi', select_node: 'tool-sel-node',
            delete: 'tool-delete', delete_slab: 'tool-delete-slab',
            pick_beam: 'tool-pick-beam', pick_nodes: 'tool-pick-nodes', measure: 'tool-measure'
        };
        Object.keys(map).forEach(function (k) {
            var b = $(map[k]);
            if (!b) return;
            b.classList.remove('active', 'multi-active', 'danger-active');
            if (k === mode) {
                b.classList.add((k === 'delete' || k === 'delete_slab') ? 'danger-active' : (k === 'multi' || k === 'select_node' || k === 'pick_beam' || k === 'pick_nodes' || k === 'measure' ? 'multi-active' : 'active'));
            }
        });
        if ($('measure-panel')) $('measure-panel').style.display = (mode === 'measure' || Steel3D.measureNodes.length > 0) ? 'block' : 'none';
        if ($('selection-panel') && mode === 'multi') $('selection-panel').style.display = 'block';
    }

    function updateSelectionPanel(items) {
        var panel = $('selection-panel');
        var list = items || [];
        var cnt = list.length;
        var mems = list.filter(function (x) { return x.type === 'Member'; });
        var pls = list.filter(function (x) { return x.type === 'Plate'; });
        if (panel) panel.style.display = (cnt > 0 || Steel3D.state.interactionMode === 'multi') ? 'block' : 'none';
        if ($('selected-members-count')) $('selected-members-count').textContent = cnt;
        if ($('btn-remove-sel-cnt')) $('btn-remove-sel-cnt').textContent = cnt;
        if ($('multi-select-summary')) {
            $('multi-select-summary').innerHTML = cnt
                ? ('Selected <b>' + mems.length + '</b> member(s) &amp; <b>' + pls.length + '</b> plate(s).')
                : 'Click or drag box (L→R Window, R→L Crossing) to multi-select.';
        }
        var hasMem = mems.length > 0;
        var hasAny = cnt > 0;
        $('btn-sel-clear').disabled = !hasAny;
        $('btn-remove-selected').disabled = !hasAny;
        $('input-custom-beta').disabled = !hasMem;
        $('btn-apply-custom-beta').disabled = !hasMem;
        $('btn-reset-sel-beta').disabled = !hasMem;
        document.querySelectorAll('.beta-quick').forEach(function (b) { b.disabled = !hasMem; });
    }

    function removeEntities(items) {
        if (!items || !items.length) return;
        var ov = ensureOverrides();
        var stackCols = Boolean($('opt-delete-col-stack') && $('opt-delete-col-stack').checked);
        pushUndoSnapshot('remove ' + items.length + ' item(s)');
        var removedCount = 0;
        items.forEach(function (ent) {
            if (ent.type === 'Plate' && ent.geomKey) {
                if (ent.isCustom && ent.customPlateId) {
                    ov.customPlates = ov.customPlates.filter(function (cp) { return cp.id !== ent.customPlateId; });
                } else {
                    ov.removedPlates[ent.geomKey] = true;
                }
                removedCount++;
            } else if (ent.type === 'Member' && ent.geomKey) {
                if (stackCols && ent.kind === 'column' && ent.gridInfo && state.model) {
                    state.model.members.forEach(function (cm) {
                        if (cm.kind === 'column' && cm.gridInfo === ent.gridInfo) {
                            ov.removedMembers[cm.geomKey] = true;
                            removedCount++;
                        }
                    });
                } else if (ent.isCustom && ent.customMemberId) {
                    ov.customMembers = ov.customMembers.filter(function (cm) { return cm.id !== ent.customMemberId; });
                    removedCount++;
                } else {
                    ov.removedMembers[ent.geomKey] = true;
                    removedCount++;
                }
            }
        });
        Steel3D.clearSelection();
        rebuild(true);
        toast('Removed ' + removedCount + ' item(s) from 3D & .STD.');
    }

    function applyBetaToSelected(angleDeg) {
        var mems = Steel3D.getSelectedItems().filter(function (x) { return x.type === 'Member' && x.geomKey; });
        if (!mems.length) return;
        var ov = ensureOverrides();
        pushUndoSnapshot('set BETA=' + (angleDeg === null ? 'default' : angleDeg + '°'));
        mems.forEach(function (m) {
            if (angleDeg === null) delete ov.betaByKey[m.geomKey];
            else ov.betaByKey[m.geomKey] = Number(angleDeg) || 0;
        });
        rebuild(true);
        toast(angleDeg === null ? ('Reset BETA on ' + mems.length + ' member(s).') : ('Applied BETA ' + angleDeg + '° to ' + mems.length + ' member(s).'));
    }

    function selectDuplicates() {
        var m = state.model;
        if (!m) return;
        var keys = {}, seenM = {}, seenP = {}, dupCnt = 0;
        m.members.forEach(function (mem) {
            var a = m.nodeById[mem.n1], b = m.nodeById[mem.n2];
            if (!a || !b) return;
            var ka = a.x.toFixed(2) + ',' + a.y.toFixed(2) + ',' + a.z.toFixed(2);
            var kb = b.x.toFixed(2) + ',' + b.y.toFixed(2) + ',' + b.z.toFixed(2);
            var sig = ka < kb ? (ka + '|' + kb) : (kb + '|' + ka);
            if (seenM[sig]) { keys[seenM[sig]] = true; keys[mem.geomKey] = true; dupCnt++; }
            else seenM[sig] = mem.geomKey;
        });
        m.plates.forEach(function (pl) {
            var sig = pl.nodes.slice().sort().join('-');
            if (seenP[sig]) { keys[seenP[sig]] = true; keys[pl.geomKey] = true; dupCnt++; }
            else seenP[sig] = pl.geomKey;
        });
        Steel3D.selectEntitiesByKeys(keys);
        toast(dupCnt ? ('Selected ' + Object.keys(keys).length + ' duplicate item(s).') : 'No duplicate members or deck plates found.');
    }

    function renderMeasureReadout(data) {
        var box = $('measure-readout'), clr = $('btn-clear-measure'), panel = $('measure-panel');
        if (!box) return;
        if (!data) {
            box.innerHTML = 'Click <strong>Measure</strong>, then click 2 nodes in 3D.';
            if (clr) clr.disabled = true;
            if (panel && Steel3D.state.interactionMode !== 'measure') panel.style.display = 'none';
            return;
        }
        if (panel) panel.style.display = 'block';
        if (clr) clr.disabled = false;
        if (data.pendingNode) {
            box.innerHTML = 'Start: <b>N' + data.pendingNode.id + '</b> (' + esc(data.pendingNode.coords) + ')<br>Click 2nd node to measure...';
            return;
        }
        box.innerHTML =
            '<b>N' + data.n1.id + ' → N' + data.n2.id + '</b><br>' +
            '3D Dist: <b style="color:#0f766e;">' + data.dist.toFixed(3) + ' m</b><br>' +
            'Plan (XZ): <b>' + data.plan.toFixed(3) + ' m</b><br>' +
            'ΔX: ' + data.dx.toFixed(3) + ' · ΔY: ' + data.dy.toFixed(3) + ' · ΔZ: ' + data.dz.toFixed(3) + ' m';
    }

    function updatePickedBeamNodesUI(nodes) {
        var el = $('picked-beam-nodes-summary'), clr = $('btn-clear-beam-nodes');
        if (!el) return;
        if (!nodes.length) { el.innerHTML = 'Use <strong>Pick 2 Nodes</strong> or enter Node IDs manually.'; if (clr) clr.disabled = true; return; }
        if (clr) clr.disabled = false;
        el.innerHTML = 'Picked: <b>' + nodes.map(function (n) { return 'N' + n.id; }).join(' → ') + '</b>' + (nodes.length === 1 ? ' (pick 2nd node or click a beam to ortho-snap!)' : '');
        if (nodes.length === 2) openAddMemberModal(nodes[0].id, nodes[1].id);
    }

    function handleOrthoBeamSnap(n1Ent, snap) {
        var ov = ensureOverrides();
        var n1 = state.model.nodeById[n1Ent.id];
        if (!n1) return;
        pushUndoSnapshot('add ortho-snapped beam');
        ov.splitPoints.push({ memberGeomKey: snap.beamEnt.geomKey, coord: [snap.snap.x, snap.snap.y, snap.snap.z] });
        ov.customMembers.push({
            id: 'cm_' + Date.now(),
            n1Coord: [n1.x, n1.y, n1.z],
            n2Coord: [snap.snap.x, snap.snap.y, snap.snap.z],
            kind: 'additional_beam',
            releasePinned: true,
            label: 'T-Snap N' + n1.id
        });
        Steel3D.clearBeamNodes();
        rebuild(true);
        toast('Added orthogonal beam & split Beam #' + snap.beamMem.id + ' at T-junction.');
    }

    function openAddMemberModal(defaultN1, defaultN2) {
        openModal('Add Custom Member (2 Nodes)',
            '<div class="grid-2">' +
                '<div class="field"><label>Start Node ID</label><input type="number" id="m-mem-n1" value="' + (defaultN1 || '') + '"></div>' +
                '<div class="field"><label>End Node ID</label><input type="number" id="m-mem-n2" value="' + (defaultN2 || '') + '"></div>' +
            '</div>' +
            '<div class="field" style="margin-top:8px;"><label>Member Type</label>' +
                '<select id="m-mem-kind">' +
                    '<option value="additional_beam">Additional / Secondary Beam (Pinned)</option>' +
                    '<option value="main_beam">Main Beam (Moment)</option>' +
                    '<option value="bracing_vert">Vertical Bracing (MEMBER TRUSS)</option>' +
                    '<option value="bracing_horiz">Horizontal Bracing (MEMBER TRUSS)</option>' +
                '</select>' +
            '</div>' +
            '<div class="field" style="margin-top:8px;"><label>Label (optional)</label><input type="text" id="m-mem-lbl" placeholder="e.g. Tie-1"></div>',
            [
                { label: 'Cancel', onClick: function () { closeModal(); } },
                { label: 'Add Member', cls: 'btn-primary', onClick: function () {
                    var id1 = parseInt($('m-mem-n1').value, 10), id2 = parseInt($('m-mem-n2').value, 10);
                    var n1 = state.model.nodeById[id1], n2 = state.model.nodeById[id2];
                    if (!n1 || !n2 || id1 === id2) { toast('Enter two valid distinct Node IDs.'); return; }
                    var kind = $('m-mem-kind').value;
                    var ov = ensureOverrides();
                    pushUndoSnapshot('add custom ' + kind);
                    ov.customMembers.push({
                        id: 'cm_' + Date.now(),
                        n1Coord: [n1.x, n1.y, n1.z],
                        n2Coord: [n2.x, n2.y, n2.z],
                        kind: kind,
                        label: $('m-mem-lbl').value.trim() || ('N' + id1 + '-N' + id2)
                    });
                    closeModal();
                    Steel3D.clearBeamNodes();
                    rebuild(true);
                    toast('Added custom ' + kind.replace('_', ' ') + ' (N' + id1 + '→N' + id2 + ').');
                }}
            ]
        );
    }

    function updatePickedDeckNodesUI(nodes) {
        var el = $('picked-nodes-summary'), clr = $('btn-clear-picked-nodes');
        if (!el) return;
        if (!nodes.length) { el.innerHTML = 'Use <strong>Pick 4 Nodes</strong> or enter Node IDs manually.'; if (clr) clr.disabled = true; return; }
        if (clr) clr.disabled = false;
        el.innerHTML = 'Picked (' + nodes.length + '/4): <b>' + nodes.map(function (n) { return 'N' + n.id; }).join(', ') + '</b>';
        if (nodes.length === 4) openAddDeckModal(nodes.map(function (n) { return n.id; }));
    }

    function openAddDeckModal(ids) {
        var def = ids || [];
        openModal('Add Custom Deck Plate (4 Nodes)',
            '<div class="grid-4">' +
                '<div class="field"><label>N1</label><input type="number" id="m-pl-n1" value="' + (def[0] || '') + '"></div>' +
                '<div class="field"><label>N2</label><input type="number" id="m-pl-n2" value="' + (def[1] || '') + '"></div>' +
                '<div class="field"><label>N3</label><input type="number" id="m-pl-n3" value="' + (def[2] || '') + '"></div>' +
                '<div class="field"><label>N4</label><input type="number" id="m-pl-n4" value="' + (def[3] || '') + '"></div>' +
            '</div>' +
            '<div class="grid-2" style="margin-top:8px;">' +
                '<div class="field"><label>Thickness (mm)</label><input type="number" id="m-pl-thk" value="150" min="25" step="5"></div>' +
                '<div class="field"><label>Level Name</label><input type="text" id="m-pl-lvl" value="Custom Deck"></div>' +
            '</div>',
            [
                { label: 'Cancel', onClick: function () { closeModal(); } },
                { label: 'Add Deck Plate', cls: 'btn-primary', onClick: function () {
                    var nids = [1, 2, 3, 4].map(function (k) { return parseInt($('m-pl-n' + k).value, 10); });
                    var nodes = nids.map(function (id) { return state.model.nodeById[id]; });
                    if (nodes.some(function (n) { return !n; }) || new Set(nids).size !== 4) {
                        toast('Enter 4 valid distinct Node IDs.'); return;
                    }
                    var ov = ensureOverrides();
                    pushUndoSnapshot('add custom deck plate');
                    ov.customPlates.push({
                        id: 'cp_' + Date.now(),
                        coords: nodes.map(function (n) { return [n.x, n.y, n.z]; }),
                        thicknessMm: Number($('m-pl-thk').value) || 150,
                        levelName: $('m-pl-lvl').value.trim() || 'Custom Deck'
                    });
                    closeModal();
                    Steel3D.clearPickedNodes();
                    rebuild(true);
                    toast('Added custom deck plate.');
                }}
            ]
        );
    }

    function parseStaadIdListHas(listStr, targetId) {
        var toks = String(listStr || '').trim().split(/\s+/).filter(Boolean);
        for (var i = 0; i < toks.length; i++) {
            if (toks[i + 1] && toks[i + 1].toUpperCase() === 'TO' && toks[i + 2]) {
                var a = parseInt(toks[i], 10), b = parseInt(toks[i + 2], 10);
                if (isFinite(a) && isFinite(b) && targetId >= Math.min(a, b) && targetId <= Math.max(a, b)) return true;
                i += 2;
            } else {
                var n = parseInt(toks[i], 10);
                if (isFinite(n) && n === targetId) return true;
            }
        }
        return false;
    }

    function collectMemberAppliedLoads(model, mem) {
        var results = [];
        if (!model || !model.stdText || !mem) return results;
        var rawLines = String(model.stdText).split(/\r?\n/);
        // Join STAAD continuation lines ending with '-'
        var lines = [];
        for (var i = 0; i < rawLines.length; i++) {
            var ln = rawLines[i].trim();
            while (ln.endsWith('-') && i + 1 < rawLines.length) {
                ln = ln.slice(0, -1).trim() + ' ' + rawLines[++i].trim();
            }
            lines.push(ln);
        }

        var na = model.nodeById[mem.n1], nb = model.nodeById[mem.n2];
        var isCol = (mem.kind === 'column');
        var isHorizBeam = (mem.kind === 'main_beam' || mem.kind === 'secondary_beam' || mem.kind === 'additional_beam');
        var tol = 0.05;
        var curLoad = null, curBlock = '', lastComment = '';

        for (var li = 0; li < lines.length; li++) {
            var line = lines[li];
            if (!line) continue;
            if (line.charAt(0) === '*') {
                lastComment = line.replace(/^\*+\s*/, '').trim();
                continue;
            }
            var lm = line.match(/^LOAD\s+(\d+)\s+(?:LOADTYPE\s+(\S+)\s+)?(?:TITLE\s+(.*))?$/i);
            if (lm) {
                curLoad = { num: lm[1], type: lm[2] || 'Load', title: (lm[3] || '').trim() };
                curBlock = '';
                lastComment = '';
                continue;
            }
            if (/^LOAD\s+COMB\b|^PERFORM\s+ANALYSIS\b|^FINISH\b|^PARAMETER\b/i.test(line)) {
                curLoad = null; curBlock = ''; continue;
            }
            if (!curLoad) continue;
            if (/^MEMBER\s+LOAD\b/i.test(line)) { curBlock = 'MEMBER'; continue; }
            if (/^FLOOR\s+LOAD\b/i.test(line)) { curBlock = 'FLOOR'; continue; }
            if (/^TEMPERATURE\s+LOAD\b/i.test(line)) { curBlock = 'TEMP'; continue; }

            if (/^SELFWEIGHT\b/i.test(line)) {
                results.push({ loadNum: curLoad.num, loadType: curLoad.type, title: curLoad.title, label: /seismic/i.test(curLoad.type) ? 'Seismic Mass Self-Weight' : 'Member Self-Weight', detail: line });
                continue;
            }
            if (curBlock === 'MEMBER') {
                var mm = line.match(/^(.*?)\s+(UNI|CON|UMOM|LIN|TRAP)\s+(.*)$/i);
                if (mm && parseStaadIdListHas(mm[1], mem.id)) {
                    results.push({ loadNum: curLoad.num, loadType: curLoad.type, title: curLoad.title, label: lastComment || ('Member ' + mm[2].toUpperCase()), detail: mm[2].toUpperCase() + ' ' + mm[3] });
                }
            } else if (curBlock === 'TEMP') {
                var tm = line.match(/^(.*?)\s+TEMP\s+([-\d.]+)/i);
                if (tm && parseStaadIdListHas(tm[1], mem.id)) {
                    results.push({ loadNum: curLoad.num, loadType: curLoad.type, title: curLoad.title, label: 'Temperature Change (ΔT)', detail: 'TEMP ' + tm[2] + ' °C' });
                }
            } else if (!isCol && isHorizBeam && na && nb && curBlock === 'FLOOR') {
                var fm = line.match(/^YRANGE\s+([-\d.]+)\s+([-\d.]+)\s+FLOAD\s+([-\d.]+)(?:\s+(\S+))?/i);
                if (fm) {
                    var y1 = Number(fm[1]), y2 = Number(fm[2]);
                    var by = (na.y + nb.y) * 0.5;
                    if (by >= y1 - tol && by <= y2 + tol && Math.abs(na.y - nb.y) <= tol) {
                        var isRoofLv = state.model.activeLevels.some(function (lv) { return lv.category === 'roof' && Math.abs(lv.elevation - by) < 0.15; });
                        results.push({
                            loadNum: curLoad.num, loadType: curLoad.type, title: curLoad.title,
                            label: isRoofLv ? 'Roof Area Load (FLOAD)' : 'Floor Area Load (FLOAD)',
                            detail: 'FLOAD ' + fm[3] + (fm[4] ? (' ' + fm[4]) : '')
                        });
                    }
                }
            }
        }
        return results;
    }

    function openMemberDetailModal(entity) {
        if (!entity || entity.type !== 'Member' || !state.model) return;
        var m = state.model;
        var mem = m.members.find(function (x) { return x.id === entity.id; });
        if (!mem) return;
        var na = m.nodeById[mem.n1], nb = m.nodeById[mem.n2];
        if (!na || !nb) return;

        var kindNames = {
            column: 'Column', main_beam: 'Main Beam', secondary_beam: 'Secondary Beam',
            additional_beam: 'Additional Beam', bracing_vert: 'Vertical Bracing',
            bracing_horiz: 'Floor / Roof Plan H-Bracing', bracing_horiz_frame: 'Main Frame H-Bracing'
        };
        var kindTitle = kindNames[mem.kind] || mem.kind;
        var isCol = (mem.kind === 'column');
        var sec = mem.section || {};
        var secName = sec.name || sec.staad || '—';
        var dimStr = (sec.dMm || mem.dMm || 0) + ' × ' + (sec.bfMm || mem.bfMm || 0) +
            (sec.tfMm ? (' × ' + sec.tfMm) : '') + (sec.twMm ? (' × ' + sec.twMm) : '') + ' mm';
        var relStr = mem.isTruss ? 'MEMBER TRUSS (Axial only)'
            : (mem.releasePinned ? 'Pinned (START & END MY MZ)'
            : (mem.releaseStart ? ('START ' + mem.releaseStart + ' (Continuous End)')
            : (mem.releaseEnd ? ('END ' + mem.releaseEnd + ' (Continuous Start)') : 'Moment (Fixed)')));
        var offStr = mem.offsetZ ? ('Z = ' + (mem.offsetZ > 0 ? '+' : '') + mem.offsetZ + ' m') : 'None';
        var botY = Math.min(na.y, nb.y), topY = Math.max(na.y, nb.y);
        var elevRow = isCol
            ? ('<tr><th>Start / End Elev</th><td><strong>' + botY.toFixed(3) + ' m</strong> → <strong>' + topY.toFixed(3) + ' m</strong></td></tr>')
            : ('<tr><th>Elevation</th><td><strong>' + ((na.y + nb.y) * 0.5).toFixed(3) + ' m</strong>' + (mem.tosOffsetMm ? (' <span class="tag tag-amber">' + mem.tosOffsetMm + ' mm from TOS</span>') : '') + '</td></tr>');

        var loads = collectMemberAppliedLoads(m, mem);
        var fUnit = state.project.forceUnit || 'MTON';
        var loadsHtml;
        if (!loads.length) {
            loadsHtml = '<div style="font-size:12px;color:#64748b;padding:8px 0;">No loads currently applied on Member #' + mem.id + '.</div>';
        } else {
            var rows = loads.map(function (ld) {
                var badgeCls = /dead/i.test(ld.loadType) ? 'tag-blue'
                    : (/live/i.test(ld.loadType) ? 'tag-green'
                    : (/wind/i.test(ld.loadType) ? 'tag-amber'
                    : (/seismic/i.test(ld.loadType) ? 'tag-red' : 'tag-slate')));
                return '<tr>' +
                    '<td style="white-space:nowrap;"><span class="tag ' + badgeCls + '">LOAD ' + esc(ld.loadNum) + '</span></td>' +
                    '<td style="font-size:11.5px;">' + esc(ld.title || ld.loadType) + '</td>' +
                    '<td style="font-size:11.5px;">' + esc(ld.label) + '</td>' +
                    '<td style="font-family:Consolas,monospace;font-size:11.5px;white-space:nowrap;"><strong>' + esc(ld.detail) + '</strong></td>' +
                '</tr>';
            }).join('');
            loadsHtml = '<div style="max-height:240px;overflow:auto;border:1px solid var(--border);border-radius:6px;">' +
                '<table class="data-table" style="font-size:12px;margin:0;">' +
                    '<thead><tr><th>Case</th><th>Load Title</th><th>Description</th><th>Value (' + esc(fUnit) + ', m)</th></tr></thead>' +
                    '<tbody>' + rows + '</tbody>' +
                '</table></div>';
        }

        openModal(
            kindTitle + ' #' + mem.id + ' — Details & Applied Loads',
            '<table class="data-table" style="font-size:12px;margin-bottom:10px;">' +
                '<tr><th style="width:155px;">Member / Type</th><td><strong>#' + mem.id + '</strong> · ' + esc(kindTitle) + (mem.gridInfo ? (' · ' + esc(mem.gridInfo)) : '') + (mem.isCustom ? ' <span class="tag tag-green">Custom</span>' : '') + '</td></tr>' +
                '<tr><th>Section / Profile</th><td><strong>' + esc(secName) + '</strong>' + (entity.profileShape ? (' <span class="tag tag-slate">' + esc(entity.profileShape) + '</span>') : '') + '<br><span style="color:#64748b;font-size:11px;">' + esc(dimStr) + ' · ' + esc(sec.staad || '') + '</span></td></tr>' +
                '<tr><th>Material / Yield</th><td>ISOTROPIC STEEL · <strong>FYLD = ' + esc(sec.fyld || 25000) + ' T/m²</strong></td></tr>' +
                '<tr><th>Orientation (BETA)</th><td><div style="display:flex;gap:5px;align-items:center;flex-wrap:wrap;">' +
                    '<input type="number" id="md-beta-inp" step="1" value="' + (mem.beta || 0) + '" style="width:72px;padding:3px 6px;font-size:12px;">' +
                    '<button type="button" class="btn btn-sm btn-primary" id="md-beta-save">Update BETA</button>' +
                    (mem.hasBetaOverride ? '<span class="tag tag-amber">Override</span>' : '') +
                '</div></td></tr>' +
                '<tr><th>' + (isCol ? 'Column Height' : 'Member Length') + '</th><td><strong>' + mem.length.toFixed(3) + ' m</strong> · Nodes <strong>N' + mem.n1 + ' → N' + mem.n2 + '</strong><br><span style="color:#64748b;font-size:11px;">(' + na.x.toFixed(2) + ', ' + na.y.toFixed(2) + ', ' + na.z.toFixed(2) + ') → (' + nb.x.toFixed(2) + ', ' + nb.y.toFixed(2) + ', ' + nb.z.toFixed(2) + ') m</span></td></tr>' +
                elevRow +
                '<tr><th>Level</th><td>' + esc(mem.levelName || '—') + '</td></tr>' +
                '<tr><th>Releases / Offset</th><td>' + esc(relStr) + ' · Offset: ' + esc(offStr) + '</td></tr>' +
                (mem.designLz !== undefined ? ('<tr><th>Design Params (IS 800)</th><td><strong>LZ = ' + mem.designLz.toFixed(3) + ' m</strong>' +
                    ' · <strong>DJ1 = N' + mem.designDj1 + '</strong> · <strong>DJ2 = N' + mem.designDj2 + '</strong>' +
                    (mem.isSplitChain ? (' <span class="tag tag-amber">Split beam (' + mem.chainMembers.length + ' pcs: #' + mem.chainMembers.join(', #') + ')</span>') : ' <span class="tag tag-slate">Single span</span>') +
                    '</td></tr>') : '') +
            '</table>' +
            '<div style="font-size:12px;font-weight:700;margin:8px 0 5px;color:#0f172a;">Applied Loads (Dead, Live, Temperature &amp; Seismic) — ' + loads.length + ' entry/entries</div>' +
            loadsHtml,
            [
                { label: 'Remove Member', cls: 'btn-danger', onClick: function () { closeModal(); removeEntities([entity]); } },
                { label: 'Close', cls: 'btn-primary', onClick: closeModal }
            ]
        );
        // Widen modal slightly for readability of loads table
        var mb = document.querySelector('#app-modal .modal-box');
        if (mb) mb.style.maxWidth = '640px';
        $('md-beta-save').onclick = function () {
            var v = Number($('md-beta-inp').value);
            if (!isFinite(v)) { toast('Enter a valid BETA angle.'); return; }
            var ov = ensureOverrides();
            pushUndoSnapshot('set BETA=' + v + '° on #' + mem.id);
            ov.betaByKey[mem.geomKey] = v;
            rebuild(true);
            var upd = state.model.members.find(function (x) { return x.geomKey === mem.geomKey; });
            if (upd) openMemberDetailModal(Object.assign({}, entity, { id: upd.id, beta: upd.beta, hasBetaOverride: true }));
            toast('Updated BETA to ' + v + '°.');
        };
    }

    function renderInspector(ent) {
        var box = $('steel-inspector');
        if (!box) return;
        if (!ent) { box.textContent = 'Click any column, beam, bracing, plate, or node in 3D to inspect.'; return; }
        if (ent.type === 'Node' || ent.type === 'Support Node') {
            box.innerHTML = '<div><strong>' + esc(ent.type) + ' #' + ent.id + '</strong></div>' +
                '<div style="margin-top:4px;">Coords: <b>' + esc(ent.coords) + '</b><br>' +
                (ent.supportCmd ? ('Support: <span class="tag tag-amber">' + esc(ent.supportCmd) + '</span><br>') : '') +
                'Grid: <b>' + esc(ent.grid || '—') + '</b><br>Level: <b>' + esc(ent.level || '—') + '</b></div>';
            return;
        }
        if (ent.type === 'Plate') {
            box.innerHTML = '<div><strong>Plate #' + ent.id + '</strong> <span class="tag tag-blue">Deck</span></div>' +
                '<div style="margin-top:4px;">Nodes: <b>' + esc(ent.nodes) + '</b><br>' +
                'Thickness: <b>' + esc(ent.thickness) + '</b><br>Level: <b>' + esc(ent.level) + '</b></div>';
            return;
        }
        box.innerHTML =
            '<div><strong>Member #' + ent.id + '</strong> <span class="tag tag-blue">' + esc(ent.kind) + '</span>' + (ent.isCustom ? ' <span class="tag tag-green">Custom</span>' : '') + '</div>' +
            '<div style="margin-top:5px;">Nodes: <b>N' + ent.n1 + ' → N' + ent.n2 + '</b><br>' +
            'Grid / Label: <b>' + esc(ent.gridInfo) + '</b><br>' +
            'Level: <b>' + esc(ent.level) + '</b><br>' +
            'Section: <b>' + esc(ent.section) + '</b>' + (ent.profileShape ? (' <span class="tag tag-slate">' + esc(ent.profileShape) + '</span>') : '') + '<br>' +
            'Length: <b>' + esc(ent.length) + '</b><br>' +
            'BETA Angle: <b>' + esc(ent.beta) + '°</b>' + (ent.hasBetaOverride ? ' <span class="tag tag-amber">Override</span>' : '') + '<br>' +
            'FYLD: <b>' + esc(ent.fyld) + '</b> T/m²<br>' +
            (ent.tosOffsetMm ? ('TOS Offset: <b>' + esc(ent.tosOffsetMm) + ' mm</b><br>') : '') +
            (ent.isTruss ? '<span class="tag tag-red">MEMBER TRUSS</span>' : (ent.released ? '<span class="tag tag-amber">RELEASED (MY MZ)</span>' : '<span class="tag tag-green">MOMENT</span>')) +
            '</div>';
    }

    function renderKPIs() {
        var st = state.model ? state.model.stats : {};
        var items = [
            [st.nodes || 0, 'Joint Nodes'],
            [st.columns || 0, 'Steel Columns'],
            [(st.mainBeams || 0) + (st.secBeams || 0), 'Beams (Main+Sec)'],
            [st.bracings || 0, 'Bracings (' + (st.vertBracings || 0) + 'V+' + (st.frameHorizBracings || 0) + 'M+' + (st.horizBracings || 0) + 'P)'],
            [st.plates || 0, 'Deck Plates'],
            [st.combos || 0, 'Load Combos']
        ];
        $('kpi-overview').innerHTML = items.map(function (it) {
            return '<div class="kpi"><div class="val">' + it[0] + '</div><div class="lbl">' + it[1] + '</div></div>';
        }).join('');
        if ($('grid-dim-badge') && state.model) {
            $('grid-dim-badge').textContent = state.model.totalX.toFixed(2) + ' m × ' + state.model.totalZ.toFixed(2) + ' m · H = ' + state.model.totalH.toFixed(2) + ' m';
        }
    }

    function syncSecBeamInputs() {
        var frC = state.project.framing || {};
        var dirC = frC.secBeamDir || 'Z';
        var onC = (frC.secBeamsEnabled !== undefined) ? Boolean(frC.secBeamsEnabled) : (dirC !== 'none');
        var disZ = !onC || !(dirC === 'Z' || dirC === 'both');
        var disX = !onC || !(dirC === 'X' || dirC === 'both');
        if ($('fr-sec-dir')) $('fr-sec-dir').disabled = !onC;
        if ($('fr-sec-cnt-z')) { $('fr-sec-cnt-z').disabled = disZ; $('fr-sec-cnt-z').style.opacity = disZ ? '0.5' : '1'; }
        if ($('fr-sec-cnt-x')) { $('fr-sec-cnt-x').disabled = disX; $('fr-sec-cnt-x').style.opacity = disX ? '0.5' : '1'; }
        if ($('fr-sec-rel')) $('fr-sec-rel').disabled = !onC || dirC === 'none';
    }

    function populateForm() {
        var p = state.project;
        $('p-name').value = p.projectName || '';
        $('p-client').value = p.clientName || '';
        $('p-docno').value = p.docNo || '';
        $('p-outfile').value = p.outputFileName || 'steel_building.std';
        $('p-force-unit').value = p.forceUnit || 'MTON';
        $('m-steel-e').value = (p.materials && p.materials.steelE) || 2.1e7;

        $('g-x-sp').value = p.geometry.xSpacings;
        $('g-x-lbl').value = p.geometry.xLabels;
        $('g-z-sp').value = p.geometry.zSpacings;
        $('g-z-lbl').value = p.geometry.zLabels;

        var fr = p.framing;
        var secOnInit = (fr.secBeamsEnabled !== undefined) ? Boolean(fr.secBeamsEnabled) : (fr.secBeamDir !== 'none');
        var secFb = (fr.secBeamsPerBay !== undefined) ? fr.secBeamsPerBay : 1;
        $('fr-sec-on').value = String(secOnInit);
        $('fr-sec-dir').value = fr.secBeamDir || 'Z';
        $('fr-sec-cnt-z').value = (fr.secBeamsCountZ !== undefined) ? fr.secBeamsCountZ : secFb;
        $('fr-sec-cnt-x').value = (fr.secBeamsCountX !== undefined) ? fr.secBeamsCountX : secFb;
        $('fr-sec-rel').value = String(Boolean(fr.releaseSecBeams));
        syncSecBeamInputs();
        $('fr-sup-type').value = fr.supportType;
        $('fr-br-type').value = fr.verticalBracing;
        $('fr-br-bays').value = fr.bracingBayIndices;
        $('fr-br-offz').value = fr.bracingOffsetZ;
        if ($('fr-br-dbl-flange')) $('fr-br-dbl-flange').value = String(Boolean(fr.doubleFlangeBracing));
        $('fr-mf-h-brace').value = String(fr.mainFrameHorizBracing !== undefined ? Boolean(fr.mainFrameHorizBracing) : true);
        $('fr-br-angle-max').value = String(fr.braceAngleMaxDeg !== undefined ? fr.braceAngleMaxDeg : 60);
        $('fr-h-brace').value = String(Boolean(fr.horizontalPlanBracing));
        $('fr-h-levels').value = fr.horizontalBracingLevels || 'all';
        $('fr-h-drop').value = (fr.horizBraceFloorDropMm !== undefined && fr.horizBraceFloorDropMm !== '') ? fr.horizBraceFloorDropMm : 250;
        $('fr-deck-on').value = String(Boolean(fr.deckPlateEnabled));
        $('fr-dff-beam').value = fr.dffBeams;
        $('fr-cmz').value = fr.cmz;
        $('fr-track').value = String(fr.track);

        var tr = p.truss || {};
        if ($('tr-enabled')) $('tr-enabled').value = String(Boolean(tr.enabled));
        if ($('tr-type')) $('tr-type').value = (tr.type && ['howe', 'pratt', 'warren', 'fink', 'subdivided_warren'].indexOf(tr.type) !== -1) ? tr.type : 'howe';
        if ($('tr-rise')) $('tr-rise').value = tr.riseM !== undefined ? tr.riseM : 2.5;
        if ($('tr-panels')) $('tr-panels').value = tr.panels !== undefined ? tr.panels : 8;
        if ($('tr-purlins')) $('tr-purlins').value = String(tr.includePurlins !== false);
        if ($('tr-purlin-spacing')) $('tr-purlin-spacing').value = tr.purlinSpacingM !== undefined ? tr.purlinSpacingM : 1.5;
        if ($('tr-member-spacing')) $('tr-member-spacing').value = tr.memberSpacingM !== undefined ? tr.memberSpacingM : '';
        if ($('tr-custom-spacings')) $('tr-custom-spacings').value = tr.customPanelSpacings || '';
        var legPM = tr.planBracing || 'top';
        if ($('tr-xbrace-top')) $('tr-xbrace-top').value = String(tr.xBraceTop !== undefined ? Boolean(tr.xBraceTop) : (legPM === 'top' || legPM === 'both'));
        if ($('tr-xbrace-bot')) $('tr-xbrace-bot').value = String(tr.xBraceBot !== undefined ? Boolean(tr.xBraceBot) : (legPM === 'bottom' || legPM === 'both'));
        if ($('tr-tie-top')) $('tr-tie-top').value = String(tr.tieTop !== undefined ? Boolean(tr.tieTop) : (legPM === 'top' || legPM === 'both'));
        if ($('tr-tie-bot')) $('tr-tie-bot').value = String(tr.tieBot !== undefined ? Boolean(tr.tieBot) : (legPM === 'bottom' || legPM === 'both'));
        if ($('tr-plan-brace-bays')) $('tr-plan-brace-bays').value = tr.planBracingBays || 'braced';

        var scCfg = p.steppedColumn || {};
        if ($('sc-enabled')) $('sc-enabled').value = String(Boolean(scCfg.enabled));
        if ($('sc-elev')) $('sc-elev').value = scCfg.stepElevM !== undefined ? scCfg.stepElevM : 12.0;
        if ($('sc-hbrace-drop')) $('sc-hbrace-drop').value = scCfg.hBraceDropMm !== undefined ? scCfg.hBraceDropMm : 300;
        if ($('sc-side')) $('sc-side').value = scCfg.stepSide || 'outer';
        if ($('sc-apply')) $('sc-apply').value = scCfg.applyGrids || 'outer_z';
        if ($('sc-custom-cols')) $('sc-custom-cols').value = scCfg.customCols || '';
        renderSteppedColUI();

        renderLevelsTable();
        renderAddGridsUI();
        renderCustomBraceTables();
        renderOpeningsTable();
        renderSectionAssignTable();
        renderRolledCatalog();
        updateUptCalc();
        renderLoadPanes();
        renderTrussUI();
    }

    function renderLevelsRangeSummary() {
        var box = $('levels-range-summary');
        if (!box || !state.model) return;
        var m = state.model;
        var fr = state.project.framing || {};
        var xl = m.xLabels || [], zl = m.zLabels || [];
        var parts = ['<div style="margin-bottom:4px;"><strong>Active X Grids:</strong> ' + esc(xl.join(', ')) + ' &nbsp;|&nbsp; <strong>Active Z Grids:</strong> ' + esc(zl.join(', ')) + '</div>'];
        if (!fr.deckPlateEnabled) {
            parts.push('<div style="color:#b91c1c;font-weight:600;">⚠ Deck Plate generation is turned OFF in Tab 3 (Framing &amp; Bracing).</div>');
        }
        var badges = [];
        (m.activeLevels || []).forEach(function (lv) {
            if (lv.category === 'base') return;
            var rx = SteelModelGen.parseRangeIndices(lv.xRange, xl);
            var rz = SteelModelGen.parseRangeIndices(lv.zRange, zl);
            var plCnt = (m.plates || []).filter(function (pl) { return pl.levelName === lv.name; }).length;
            var bmCnt = (m.members || []).filter(function (mem) { return mem.levelName === lv.name && mem.kind === 'main_beam'; }).length;
            var tsNow = m.trussSummary;
            if (tsNow && tsNow.enabled && tsNow.isMainRoof && tsNow.levelName === lv.name) {
                badges.push('<span class="tag tag-green" style="margin-right:6px;margin-top:3px;">' + esc(lv.name) + ': Roof Truss (' + tsNow.count + ' trusses, ' + tsNow.purlins + ' purlins @ ' + tsNow.purlinSpacingM + 'm — roof beams/slab omitted)</span>');
                return;
            }
            var rngTxt = (rx.valid ? (xl[rx.min] + '–' + xl[rx.max]) : 'INVALID X') + ' / ' + (rz.valid ? (zl[rz.min] + '–' + zl[rz.max]) : 'INVALID Z');
            var lvOps = (m.openings || []).filter(function (op) {
                var opLv = String(op.levelId || '').trim();
                if (!opLv) {
                    var ff = (m.activeLevels || []).find(function (l) { return l.category === 'floor'; }) || m.activeLevels[1];
                    return Boolean(ff && ff.id && lv.id === ff.id);
                }
                if (opLv === 'all' || opLv === 'all_floors_roofs') return lv.category === 'floor' || lv.category === 'roof';
                if (opLv === 'all_floors') return lv.category === 'floor';
                if (opLv === 'all_roofs') return lv.category === 'roof';
                return Boolean(lv.id && opLv === lv.id);
            });
            var remMemMap = (state.project.overrides && state.project.overrides.removedMembers) || {};
            var lvElevStr = ',' + (Math.round(Number(lv.elevation) * 1000) / 1000).toFixed(3) + ',';
            var remOnLv = Object.keys(remMemMap).filter(function (k) { return remMemMap[k] && k.indexOf('main_beam:') === 0 && k.indexOf(lvElevStr) !== -1; }).length;
            var warn = (!rx.valid || !rz.valid || (lv.hasDeck && Number(lv.deckThkMm) > 0 && plCnt === 0));
            var why = '';
            if (!rx.valid) why = ' (bad X: ' + rx.badTokens.join(', ') + ')';
            else if (!rz.valid) why = ' (bad Z: ' + rz.badTokens.join(', ') + ')';
            else if (lv.hasDeck && plCnt === 0 && !lv.hasBeams) why = ' (check Beams?)';
            else if (lv.hasDeck && plCnt === 0 && Number(lv.deckThkMm) > 0) why = ' (0 plates!)';
            if (lvOps.length > 0) why += ' · ' + lvOps.length + ' opening(s): ' + lvOps.map(function (o) { return o.label; }).join(', ');
            if (remOnLv > 0) why += ' · ' + remOnLv + ' deleted in 3D';
            badges.push('<span class="tag ' + (warn ? 'tag-amber' : 'tag-blue') + '" style="margin-right:6px;margin-top:3px;">' + esc(lv.name) + ': ' + plCnt + ' plates, ' + bmCnt + ' main beams [' + esc(rngTxt) + ']' + esc(why) + '</span>');
        });
        if (badges.length) parts.push('<div style="display:flex;flex-wrap:wrap;align-items:center;">' + badges.join('') + '</div>');
        box.innerHTML = parts.join('');
    }

    function renderLevelsTable() {
        var tb = document.querySelector('#levels-table tbody');
        tb.innerHTML = '';
        var xLblsNow = (state.model && state.model.xLabels) || [];
        var zLblsNow = (state.model && state.model.zLabels) || [];
        function applyRangeStyle(inp, val, lbls, ex) {
            if (!inp) return;
            var res = (!String(val || '').trim() || !lbls.length || !SteelModelGen.parseRangeIndices)
                ? { valid: true, badTokens: [] }
                : SteelModelGen.parseRangeIndices(val, lbls);
            inp.style.borderColor = res.valid ? '' : '#dc2626';
            inp.style.background = res.valid ? '' : '#fef2f2';
            inp.title = res.valid ? '' : ('Unrecognized or single-grid range' + (res.badTokens && res.badTokens.length ? ' (' + res.badTokens.join(', ') + ')' : '') + ' — expected e.g. ' + ex + ' from: ' + lbls.join(', '));
        }
        (state.project.levels || []).forEach(function (lv, idx) {
            var tr = document.createElement('tr');
            tr.innerHTML =
                '<td style="text-align:center;"><input type="checkbox" data-k="enabled" data-i="' + idx + '"' + (lv.enabled ? ' checked' : '') + '></td>' +
                '<td><input type="text" data-k="name" data-i="' + idx + '" value="' + esc(lv.name) + '"></td>' +
                '<td><select data-k="category" data-i="' + idx + '">' +
                    ['base', 'floor', 'roof'].map(function (c) { return '<option value="' + c + '"' + (lv.category === c ? ' selected' : '') + '>' + c + '</option>'; }).join('') +
                '</select></td>' +
                '<td>' + (lv.category === 'roof'
                    ? '<label style="margin-right:6px;font-size:11px;"><input type="checkbox" data-k="roofType" data-v="main" data-i="' + idx + '"' + (lv.roofType !== 'other' ? ' checked' : '') + '> Main</label>' +
                      '<label style="font-size:11px;"><input type="checkbox" data-k="roofType" data-v="other" data-i="' + idx + '"' + (lv.roofType === 'other' ? ' checked' : '') + '> Other</label>'
                    : '—') + '</td>' +
                '<td><input type="number" step="0.05" data-k="elevation" data-i="' + idx + '" value="' + lv.elevation + '"></td>' +
                '<td style="text-align:center;"><input type="checkbox" data-k="hasBeams" data-i="' + idx + '"' + (lv.hasBeams ? ' checked' : '') + '></td>' +
                '<td style="text-align:center;"><input type="checkbox" data-k="hasDeck" data-i="' + idx + '"' + (lv.hasDeck ? ' checked' : '') + '></td>' +
                '<td><input type="number" step="5" data-k="deckThkMm" data-i="' + idx + '" value="' + (lv.deckThkMm || 0) + '"></td>' +
                '<td><input type="text" data-k="xRange" data-i="' + idx + '" value="' + esc(lv.xRange || '') + '" placeholder="All"></td>' +
                '<td><input type="text" data-k="zRange" data-i="' + idx + '" value="' + esc(lv.zRange || '') + '" placeholder="All"></td>' +
                '<td><button class="btn btn-sm btn-danger" data-del="' + idx + '">✕</button></td>';
            tb.appendChild(tr);
            applyRangeStyle(tr.querySelector('[data-k="xRange"]'), lv.xRange, xLblsNow, xLblsNow.length >= 2 ? (xLblsNow[0] + '-' + xLblsNow[Math.min(4, xLblsNow.length - 1)]) : '1-5');
            applyRangeStyle(tr.querySelector('[data-k="zRange"]'), lv.zRange, zLblsNow, zLblsNow.length >= 2 ? (zLblsNow[0] + '-' + zLblsNow[Math.min(1, zLblsNow.length - 1)]) : 'A-B');
        });
        tb.querySelectorAll('input,select').forEach(function (el) {
            var idx = parseInt(el.getAttribute('data-i'), 10);
            var k = el.getAttribute('data-k');
            var evt = (el.type === 'checkbox' || el.tagName === 'SELECT') ? 'change' : 'input';
            el.addEventListener(evt, function () {
                var lv = state.project.levels[idx];
                if (k === 'roofType') { lv.roofType = el.getAttribute('data-v'); renderLevelsTable(); }
                else if (k === 'enabled' || k === 'hasBeams' || k === 'hasDeck') lv[k] = el.checked;
                else if (k === 'elevation') {
                    var newElev = Number(el.value);
                    if (!isFinite(newElev)) newElev = 0;
                    lv.elevation = newElev;
                    var curName = String(lv.name || '');
                    var elRe = /(\bEL\s*)([+-]?\d+(?:\.(\d+))?)/i;
                    var em = curName.match(elRe);
                    if (em) {
                        var dec = em[3] ? Math.min(3, Math.max(2, em[3].length)) : 2;
                        var signStr = newElev >= 0 ? '+' : '';
                        lv.name = curName.replace(elRe, em[1] + signStr + newElev.toFixed(dec));
                        var nameInp = tb.querySelector('input[data-k="name"][data-i="' + idx + '"]');
                        if (nameInp) nameInp.value = lv.name;
                    }
                }
                else if (k === 'deckThkMm') lv.deckThkMm = Number(el.value) || 0;
                else if (k === 'category') { lv.category = el.value; if (lv.category === 'roof' && !lv.roofType) lv.roofType = 'main'; renderLevelsTable(); }
                else lv[k] = el.value;
                rebuild();
                if (k === 'xRange') {
                    var xl = (state.model && state.model.xLabels) || [];
                    applyRangeStyle(el, lv.xRange, xl, xl.length >= 2 ? (xl[0] + '-' + xl[Math.min(4, xl.length - 1)]) : '1-5');
                } else if (k === 'zRange') {
                    var zl = (state.model && state.model.zLabels) || [];
                    applyRangeStyle(el, lv.zRange, zl, zl.length >= 2 ? (zl[0] + '-' + zl[Math.min(1, zl.length - 1)]) : 'A-B');
                }
            });
        });
        tb.querySelectorAll('[data-del]').forEach(function (b) {
            b.onclick = function () {
                state.project.levels.splice(parseInt(b.getAttribute('data-del'), 10), 1);
                renderLevelsTable();
                rebuild();
            };
        });
    }

    function startPickOpeningOnGrid(targetIdx, shapeMode) {
        if (!state.model) state.model = SteelModelGen.build(state.project);
        var validIdx = (typeof targetIdx === 'number' && state.project.openings && state.project.openings[targetIdx]) ? targetIdx : null;
        var mode = shapeMode;
        if (!mode) {
            if (validIdx !== null && Array.isArray(state.project.openings[validIdx].points) && state.project.openings[validIdx].points.length >= 3) mode = 'poly';
            else mode = 'rect';
        }
        state.planPickOpening = { targetIdx: validIdx, corners: [], shapeMode: mode };
        renderOpeningsTable();
        renderSchematics();
        var card = $('card-plan-schematic');
        if (card && card.scrollIntoView) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
        toast(mode === 'poly'
            ? 'Multi-Point mode: click 3+ grid intersections in any shape, then click C1 or Finish.'
            : 'Click grid intersections (2 opposite corners, or switch to Multi-Point for any shape).');
    }

    function cancelPickOpeningOnGrid() {
        if (!state.planPickOpening) return;
        state.planPickOpening = null;
        renderOpeningsTable();
        renderSchematics();
    }

    function finalizePickedOpening() {
        var pick = state.planPickOpening;
        if (!pick || !state.model) return;
        var m = state.model;
        var cs = Array.isArray(pick.corners) ? pick.corners : [];
        if (!cs.length) { toast('Pick grid or additional column intersections first.'); return; }
        var x1 = Math.min.apply(null, cs.map(function (c) { return c.x; }));
        var x2 = Math.max.apply(null, cs.map(function (c) { return c.x; }));
        var z1 = Math.min.apply(null, cs.map(function (c) { return c.z; }));
        var z2 = Math.max.apply(null, cs.map(function (c) { return c.z; }));
        var isPoly = (pick.shapeMode === 'poly');
        if (isPoly) {
            if (cs.length < 3) { toast('Pick at least 3 points to finish the shape.'); return; }
            var area = 0;
            for (var i = 0; i < cs.length; i++) {
                var a = cs[i], b = cs[(i + 1) % cs.length];
                area += (a.x * b.z - b.x * a.z);
            }
            if (Math.abs(area) * 0.5 < 0.01) { toast('Points are collinear — pick at least one point off the line to form a shape.'); return; }
        } else if (x2 - x1 < 0.02 || z2 - z1 < 0.02) {
            toast('Pick points spanning both X and Z directions.');
            return;
        }
        var minXPt = cs.find(function (c) { return Math.abs(c.x - x1) < 1e-4; }) || cs[0];
        var maxXPt = cs.find(function (c) { return Math.abs(c.x - x2) < 1e-4; }) || cs[cs.length - 1];
        var minZPt = cs.find(function (c) { return Math.abs(c.z - z1) < 1e-4; }) || cs[0];
        var maxZPt = cs.find(function (c) { return Math.abs(c.z - z2) < 1e-4; }) || cs[cs.length - 1];
        var spanTag = minXPt.xLabel + '–' + maxXPt.xLabel + ' / ' + minZPt.zLabel + '–' + maxZPt.zLabel;
        var polyPts = isPoly ? cs.map(function (c) { return { x: c.x, z: c.z, label: c.xLabel + '–' + c.zLabel }; }) : null;
        if (!Array.isArray(state.project.openings)) state.project.openings = [];
        var tgt = pick.targetIdx;
        if (tgt !== null && state.project.openings[tgt]) {
            var op = state.project.openings[tgt];
            op.x1 = x1; op.x2 = x2; op.z1 = z1; op.z2 = z2;
            if (isPoly) op.points = polyPts; else delete op.points;
            state.planPickOpening = null;
            rebuild(true);
            toast('Updated "' + (op.label || 'Opening') + '" (' + (isPoly ? (polyPts.length + '-pt polygon') : (spanTag + ' · ' + (x2 - x1).toFixed(2) + ' × ' + (z2 - z1).toFixed(2) + ' m')) + ').');
        } else {
            var defLv = m.activeLevels.find(function (l) { return l.category === 'floor'; }) || m.activeLevels[1];
            var newOp = {
                id: 'op_' + Date.now(),
                label: 'Opening ' + (state.project.openings.length + 1) + (isPoly ? (' (⬠ ' + polyPts.length + ' pts)') : (' (' + spanTag + ')')),
                levelId: defLv ? defLv.id : 'all_floors_roofs',
                x1: x1, x2: x2, z1: z1, z2: z2,
                trimBeams: true, enabled: true
            };
            if (isPoly) newOp.points = polyPts;
            state.project.openings.push(newOp);
            state.planPickOpening = null;
            rebuild(true);
            toast('Opening added (' + (isPoly ? (polyPts.length + '-point shape inside ' + spanTag) : ('Grid ' + spanTag + ' · ' + (x2 - x1).toFixed(2) + ' × ' + (z2 - z1).toFixed(2) + ' m')) + ').');
        }
    }

    function renderPickOpeningBanner() {
        var banner = $('plan-pick-opening-banner');
        var title = $('plan-schematic-title');
        var topBtn = $('btn-pick-opening-grid');
        var pick = state.planPickOpening;
        if (topBtn) {
            if (pick) {
                topBtn.textContent = '✕ Cancel Pick';
                topBtn.classList.add('btn-danger');
            } else {
                topBtn.textContent = '⌖ Pick On Grid';
                topBtn.classList.remove('btn-danger');
            }
        }
        if (title) {
            title.textContent = pick
                ? 'Plan Grid Schematic (X–Z) — Click Grid Intersections for Opening'
                : 'Plan Grid Schematic (X–Z) — Click Columns to Edit Height';
        }
        if (!banner) return;
        if (!pick) {
            banner.style.display = 'none';
            banner.innerHTML = '';
            return;
        }
        banner.style.display = 'flex';
        banner.style.alignItems = 'center';
        banner.style.justifyContent = 'space-between';
        banner.style.flexWrap = 'wrap';
        banner.style.gap = '10px';
        var tgtLabel = '';
        if (pick.targetIdx !== null && state.project.openings && state.project.openings[pick.targetIdx]) {
            tgtLabel = ' for <strong>' + esc(state.project.openings[pick.targetIdx].label || ('Opening ' + (pick.targetIdx + 1))) + '</strong>';
        }
        var cs = Array.isArray(pick.corners) ? pick.corners : [];
        var isPoly = (pick.shapeMode === 'poly');
        var msg;
        if (isPoly) {
            if (cs.length === 0) msg = '⌖ <strong>Multi-Point / Any Shape' + tgtLabel + ':</strong> Click <strong>3 or more</strong> grid intersections in order.';
            else if (cs.length < 3) msg = '⌖ <strong>Multi-Point' + tgtLabel + ' (' + cs.length + ' pts):</strong> ' + cs.map(function (c) { return esc(c.xLabel + '–' + c.zLabel); }).join(' → ') + '. Keep clicking corner points.';
            else msg = '⌖ <strong>Multi-Point' + tgtLabel + ' (' + cs.length + ' pts):</strong> ' + cs.map(function (c) { return esc(c.xLabel + '–' + c.zLabel); }).join(' → ') + '. Click <strong>more points</strong>, click <strong>C1</strong>, or press <strong>Finish / Enter</strong>.';
        } else {
            if (cs.length === 0) msg = '⌖ <strong>Rectangle Mode' + tgtLabel + ':</strong> Click the <strong>1st grid intersection</strong> (or switch to <strong>Multi-Point</strong> for L/T/U/any shape).';
            else if (cs.length === 1) msg = '⌖ <strong>Rectangle Mode' + tgtLabel + ':</strong> Corner 1 at <strong>' + esc(cs[0].xLabel) + '–' + esc(cs[0].zLabel) + '</strong>. Click opposite corner (2 clicks) or adjacent edge corner.';
            else msg = '⌖ <strong>Rectangle Mode' + tgtLabel + ':</strong> Edge set (<strong>' + cs.map(function (c) { return esc(c.xLabel + '–' + c.zLabel); }).join(', ') + '</strong>). Click a point on the other side to complete.';
        }
        var modeToggle =
            '<span style="display:inline-flex;gap:3px;background:#fff;border:1px solid #fca5a5;border-radius:4px;padding:2px;">' +
                '<button type="button" class="btn btn-sm' + (!isPoly ? ' btn-primary' : '') + '" id="btn-pick-mode-rect" style="padding:1px 7px;font-size:11px;">▭ Rectangle</button>' +
                '<button type="button" class="btn btn-sm' + (isPoly ? ' btn-primary' : '') + '" id="btn-pick-mode-poly" style="padding:1px 7px;font-size:11px;">⬠ Multi-Point / Any Shape</button>' +
            '</span>';
        var actions = modeToggle +
            ((isPoly && cs.length >= 3) ? '<button type="button" class="btn btn-sm btn-primary" id="btn-pick-op-finish">✓ Finish Opening (' + cs.length + ' pts)</button>' : '') +
            (cs.length ? '<button type="button" class="btn btn-sm" id="btn-pick-op-undo">↩ Undo</button>' : '') +
            (cs.length ? '<button type="button" class="btn btn-sm" id="btn-pick-op-reset">↺ Reset</button>' : '') +
            '<button type="button" class="btn btn-sm btn-danger" id="btn-pick-op-cancel">Cancel (Esc)</button>';
        banner.innerHTML = '<span>' + msg + '</span><span style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;flex-shrink:0;">' + actions + '</span>';
        if ($('btn-pick-mode-rect')) $('btn-pick-mode-rect').onclick = function () { if (state.planPickOpening) { state.planPickOpening.shapeMode = 'rect'; renderSchematics(); } };
        if ($('btn-pick-mode-poly')) $('btn-pick-mode-poly').onclick = function () { if (state.planPickOpening) { state.planPickOpening.shapeMode = 'poly'; renderSchematics(); } };
        if ($('btn-pick-op-finish')) $('btn-pick-op-finish').onclick = finalizePickedOpening;
        if ($('btn-pick-op-undo')) $('btn-pick-op-undo').onclick = function () { if (state.planPickOpening && state.planPickOpening.corners.length) { state.planPickOpening.corners.pop(); renderSchematics(); } };
        var rst = $('btn-pick-op-reset');
        if (rst) rst.onclick = function () { if (state.planPickOpening) { state.planPickOpening.corners = []; renderSchematics(); } };
        var can = $('btn-pick-op-cancel');
        if (can) can.onclick = cancelPickOpeningOnGrid;
    }

    function renderOpeningsTable() {
        var tb = document.querySelector('#openings-table tbody');
        var note = $('openings-empty-note');
        if (!tb) return;
        var ops = Array.isArray(state.project.openings) ? state.project.openings : [];
        if (note) note.style.display = ops.length === 0 ? 'block' : 'none';
        var lvList = (state.model && state.model.activeLevels) ? state.model.activeLevels.filter(function (l) { return l.category !== 'base'; }) : [];
        function levelOpts(sel) {
            var base = [
                ['all_floors_roofs', 'ALL Floors & Roofs'],
                ['all_floors', 'ALL Floors'],
                ['all_roofs', 'ALL Roofs']
            ];
            return base.map(function (b) { return '<option value="' + b[0] + '"' + (sel === b[0] ? ' selected' : '') + '>' + b[1] + '</option>'; }).join('') +
                lvList.map(function (lv) { return '<option value="' + esc(lv.id) + '"' + (sel === lv.id ? ' selected' : '') + '>' + esc(lv.name) + '</option>'; }).join('');
        }
        tb.innerHTML = '';
        ops.forEach(function (op, idx) {
            var isPickingThis = Boolean(state.planPickOpening && state.planPickOpening.targetIdx === idx);
            var polyBadge = (Array.isArray(op.points) && op.points.length >= 3) ? (' <span class="tag tag-amber" style="font-size:10px;padding:1px 5px;" title="Custom multi-point polygon opening">⬠ ' + op.points.length + ' pts</span>') : '';
            var tr = document.createElement('tr');
            tr.innerHTML =
                '<td style="text-align:center;"><input type="checkbox" data-ok="enabled" data-i="' + idx + '"' + (op.enabled !== false ? ' checked' : '') + '></td>' +
                '<td><div style="display:flex;align-items:center;gap:4px;"><input type="text" data-ok="label" data-i="' + idx + '" value="' + esc(op.label || 'Opening') + '" style="flex:1;min-width:90px;">' + polyBadge + '</div></td>' +
                '<td><select data-ok="levelId" data-i="' + idx + '">' + levelOpts(op.levelId || (lvList[0] ? lvList[0].id : 'all_floors_roofs')) + '</select></td>' +
                '<td><input type="number" step="0.1" data-ok="x1" data-i="' + idx + '" value="' + (op.x1 !== undefined ? op.x1 : 0) + '"></td>' +
                '<td><input type="number" step="0.1" data-ok="x2" data-i="' + idx + '" value="' + (op.x2 !== undefined ? op.x2 : 0) + '"></td>' +
                '<td><input type="number" step="0.1" data-ok="z1" data-i="' + idx + '" value="' + (op.z1 !== undefined ? op.z1 : 0) + '"></td>' +
                '<td><input type="number" step="0.1" data-ok="z2" data-i="' + idx + '" value="' + (op.z2 !== undefined ? op.z2 : 0) + '"></td>' +
                '<td style="text-align:center;"><input type="checkbox" data-ok="trimBeams" data-i="' + idx + '"' + (op.trimBeams !== false ? ' checked' : '') + '></td>' +
                '<td style="text-align:center;"><button type="button" class="btn btn-sm' + (isPickingThis ? ' btn-danger' : '') + '" data-opick="' + idx + '" title="Pick grid intersections on the plan below">' + (isPickingThis ? 'Cancel' : '⌖ Pick') + '</button></td>' +
                '<td style="text-align:center;"><button type="button" class="btn btn-sm" data-ocopy="' + idx + '" title="Copy this opening to other floor/roof levels">⧉ Copy</button></td>' +
                '<td><button class="btn btn-sm btn-danger" data-odel="' + idx + '">✕</button></td>';
            tb.appendChild(tr);
        });
        tb.querySelectorAll('input,select').forEach(function (el) {
            var idx = parseInt(el.getAttribute('data-i'), 10);
            var k = el.getAttribute('data-ok');
            var evt = (el.type === 'checkbox' || el.tagName === 'SELECT') ? 'change' : 'input';
            el.addEventListener(evt, function () {
                var op = state.project.openings[idx];
                if (!op) return;
                if (k === 'enabled' || k === 'trimBeams') op[k] = el.checked;
                else if (['x1', 'x2', 'z1', 'z2'].indexOf(k) !== -1) { op[k] = Number(el.value) || 0; delete op.points; }
                else op[k] = el.value;
                state.model = SteelModelGen.build(state.project);
                persist();
                renderKPIs();
                renderSchematics();
                renderExport();
                if (Steel3D.initialized && state.activeTab === 'preview3d') Steel3D.updateModel(state.model, true);
            });
        });
        tb.querySelectorAll('[data-opick]').forEach(function (b) {
            b.onclick = function () {
                var idx = parseInt(b.getAttribute('data-opick'), 10);
                if (state.planPickOpening && state.planPickOpening.targetIdx === idx) cancelPickOpeningOnGrid();
                else startPickOpeningOnGrid(idx);
            };
        });
        tb.querySelectorAll('[data-ocopy]').forEach(function (b) {
            b.onclick = function () {
                openCopyOpeningModal(parseInt(b.getAttribute('data-ocopy'), 10));
            };
        });
        tb.querySelectorAll('[data-odel]').forEach(function (b) {
            b.onclick = function () {
                var delIdx = parseInt(b.getAttribute('data-odel'), 10);
                if (state.planPickOpening) {
                    if (state.planPickOpening.targetIdx === delIdx) state.planPickOpening = null;
                    else if (state.planPickOpening.targetIdx !== null && state.planPickOpening.targetIdx > delIdx) state.planPickOpening.targetIdx--;
                }
                state.project.openings.splice(delIdx, 1);
                rebuild(true);
            };
        });
    }

    function openCopyOpeningModal(idx) {
        var op = state.project.openings && state.project.openings[idx];
        if (!op || !state.model) return;
        var lvList = (state.model.activeLevels || []).filter(function (l) { return l.category !== 'base'; });
        if (!lvList.length) { toast('No floor or roof levels available.'); return; }
        var old = $('copy-opening-modal');
        if (old && old.parentNode) old.parentNode.removeChild(old);
        var ov = document.createElement('div');
        ov.id = 'copy-opening-modal';
        ov.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,0.52);display:flex;align-items:center;justify-content:center;z-index:9999;padding:16px;';
        var isPoly = Array.isArray(op.points) && op.points.length >= 3;
        var shapeInfo = isPoly ? ('⬠ ' + op.points.length + '-point shape') : (Math.abs(op.x2 - op.x1).toFixed(2) + ' × ' + Math.abs(op.z2 - op.z1).toFixed(2) + ' m rect');
        var rowsHtml = lvList.map(function (lv) {
            var isSame = (op.levelId === lv.id);
            return '<label style="display:flex;align-items:center;gap:8px;padding:6px 8px;border:1px solid #e2e8f0;border-radius:5px;background:' + (isSame ? '#f8fafc' : '#fff') + ';cursor:' + (isSame ? 'default' : 'pointer') + ';opacity:' + (isSame ? '0.6' : '1') + ';">' +
                '<input type="checkbox" class="chk-copy-op-lv" value="' + esc(lv.id) + '"' + (isSame ? ' disabled' : '') + '>' +
                '<span style="flex:1;"><strong>' + esc(lv.name) + '</strong> <span class="tag ' + (lv.category === 'roof' ? 'tag-amber' : 'tag-blue') + '" style="font-size:10px;">' + esc(lv.category) + '</span></span>' +
                (isSame ? '<span style="font-size:10.5px;color:#64748b;">(current)</span>' : '<span style="font-size:11px;color:#475569;">EL ' + lv.elevation + ' m</span>') +
            '</label>';
        }).join('');
        ov.innerHTML =
            '<div style="background:#fff;border-radius:8px;max-width:460px;width:100%;box-shadow:0 20px 50px rgba(15,23,42,0.28);overflow:hidden;font-family:inherit;">' +
                '<div style="padding:12px 16px;background:#0f172a;color:#fff;display:flex;justify-content:space-between;align-items:center;">' +
                    '<strong>Copy Opening to Other Level(s)</strong>' +
                    '<button type="button" id="btn-cop-close" style="background:none;border:none;color:#cbd5e1;font-size:18px;cursor:pointer;">✕</button>' +
                '</div>' +
                '<div style="padding:14px 16px;">' +
                    '<div style="font-size:12px;color:#334155;margin-bottom:10px;">Source: <strong>' + esc(op.label || 'Opening') + '</strong> <span class="tag tag-blue">' + esc(shapeInfo) + '</span></div>' +
                    '<div style="display:flex;gap:6px;margin-bottom:8px;flex-wrap:wrap;">' +
                        '<button type="button" class="btn btn-sm" id="btn-cop-all">Select All Other</button>' +
                        '<button type="button" class="btn btn-sm" id="btn-cop-floors">All Floors</button>' +
                        '<button type="button" class="btn btn-sm" id="btn-cop-roofs">All Roofs</button>' +
                        '<button type="button" class="btn btn-sm" id="btn-cop-none">Clear</button>' +
                    '</div>' +
                    '<div style="display:flex;flex-direction:column;gap:5px;max-height:240px;overflow-y:auto;">' + rowsHtml + '</div>' +
                    '<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;">' +
                        '<button type="button" class="btn btn-sm" id="btn-cop-cancel">Cancel</button>' +
                        '<button type="button" class="btn btn-sm btn-primary" id="btn-cop-apply">⧉ Copy Opening</button>' +
                    '</div>' +
                '</div>' +
            '</div>';
        document.body.appendChild(ov);
        function closeM() { if (ov.parentNode) ov.parentNode.removeChild(ov); }
        $('btn-cop-close').onclick = closeM;
        $('btn-cop-cancel').onclick = closeM;
        ov.onclick = function (e) { if (e.target === ov) closeM(); };
        $('btn-cop-all').onclick = function () { ov.querySelectorAll('.chk-copy-op-lv:not(:disabled)').forEach(function (c) { c.checked = true; }); };
        $('btn-cop-none').onclick = function () { ov.querySelectorAll('.chk-copy-op-lv').forEach(function (c) { c.checked = false; }); };
        $('btn-cop-floors').onclick = function () {
            ov.querySelectorAll('.chk-copy-op-lv:not(:disabled)').forEach(function (c) {
                var lv = lvList.find(function (l) { return l.id === c.value; });
                c.checked = Boolean(lv && lv.category === 'floor');
            });
        };
        $('btn-cop-roofs').onclick = function () {
            ov.querySelectorAll('.chk-copy-op-lv:not(:disabled)').forEach(function (c) {
                var lv = lvList.find(function (l) { return l.id === c.value; });
                c.checked = Boolean(lv && lv.category === 'roof');
            });
        };
        $('btn-cop-apply').onclick = function () {
            var targets = [];
            ov.querySelectorAll('.chk-copy-op-lv:checked:not(:disabled)').forEach(function (c) { targets.push(c.value); });
            if (!targets.length) { toast('Select at least one target level.'); return; }
            var ts = Date.now();
            targets.forEach(function (lvId, k) {
                var lv = lvList.find(function (l) { return l.id === lvId; });
                var clone = {
                    id: 'op_' + ts + '_' + k,
                    label: (op.label || 'Opening') + (lv ? (' — ' + lv.name) : ''),
                    levelId: lvId,
                    x1: op.x1, x2: op.x2, z1: op.z1, z2: op.z2,
                    trimBeams: op.trimBeams !== false,
                    enabled: op.enabled !== false
                };
                if (isPoly) clone.points = op.points.map(function (pt) { return Object.assign({}, pt); });
                state.project.openings.push(clone);
            });
            closeM();
            rebuild(true);
            toast('Copied opening to ' + targets.length + ' level(s).');
        };
    }

    function renderTrussUI() {
        var tr = state.project.truss || {};
        var m = state.model;
        var sumTag = $('tr-summary-tag');
        var lvSel = $('tr-level');
        var panelsEl = $('tr-panels');
        if (panelsEl) {
            var isFixedP = (tr.type === 'fink');
            panelsEl.disabled = isFixedP;
            panelsEl.style.opacity = isFixedP ? '0.5' : '1';
        }
        if (lvSel && m && m.activeLevels) {
            var opts = m.activeLevels.filter(function (l) { return l.category !== 'base'; });
            var curVal = tr.targetLevelId || '';
            lvSel.innerHTML = '<option value="">Highest Roof (Auto)</option>' +
                opts.map(function (l) { return '<option value="' + esc(l.id) + '"' + (curVal === l.id ? ' selected' : '') + '>' + esc(l.name) + ' (' + esc(l.category) + ')</option>'; }).join('');
        }
        var sumTag = $('tr-summary-tag');
        if (sumTag && m && m.trussSummary) {
            var ts = m.trussSummary;
            if (!ts.enabled) { sumTag.textContent = 'Disabled'; sumTag.className = 'tag tag-slate'; }
            else { sumTag.textContent = ts.count + ' trusses' + (ts.zRangeLabel ? ' (Z: ' + ts.zRangeLabel + ', ' + ts.spanM + 'm)' : '') + ' · ' + ts.members + ' mems (' + ts.purlins + ' purlins @ ' + ts.purlinSpacingM + 'm' + (ts.planXBraces ? ', ' + ts.planXBraces + ' X-braces' : '') + (ts.planTies ? ', ' + ts.planTies + ' ties' : '') + ')' + (ts.isMainRoof ? ' · Main Roof beams/slab omitted' : ''); sumTag.className = 'tag tag-green'; }
        }
        var zFromSel = $('tr-z-from'), zToSel = $('tr-z-to');
        if (zFromSel && zToSel && m && Array.isArray(m.zLabels)) {
            var zOpts = m.zLabels.map(function (lbl) {
                return '<option value="' + esc(lbl) + '">Grid ' + esc(lbl) + '</option>';
            }).join('');
            zFromSel.innerHTML = '<option value="">Auto (Level Start)</option>' + zOpts;
            zToSel.innerHTML = '<option value="">Auto (Level End)</option>' + zOpts;
            zFromSel.value = (tr.zFrom && m.zLabels.indexOf(tr.zFrom) !== -1) ? tr.zFrom : '';
            zToSel.value = (tr.zTo && m.zLabels.indexOf(tr.zTo) !== -1) ? tr.zTo : '';
        }
        var xBox = $('tr-xgrid-picker');
        if (xBox && m) {
            var rawTX = String(tr.xGrids || '').trim();
            var noneTX = rawTX.toUpperCase() === 'NONE';
            var listTX = (!rawTX || noneTX) ? [] : rawTX.split(/[\s,;]+/).map(function (s) { return s.trim().toUpperCase(); }).filter(Boolean);
            var allTX = !rawTX;
            var pills = m.xLabels.map(function (lbl) {
                var u = String(lbl).trim().toUpperCase();
                var chk = !noneTX && (allTX || listTX.indexOf(u) !== -1);
                return '<label class="tag ' + (chk ? 'tag-blue' : 'tag-slate') + '" style="display:inline-flex;align-items:center;gap:4px;cursor:pointer;">' +
                    '<input type="checkbox" class="chk-tr-xgrid" value="' + esc(lbl) + '"' + (chk ? ' checked' : '') + ' style="width:12px;height:12px;margin:0;cursor:pointer;">' +
                    '<span>Grid ' + esc(lbl) + '</span></label>';
            }).join('');
            xBox.innerHTML = '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:6px;">' +
                '<strong>Truss X-Grid Lines (spanning transverse Z):</strong>' +
                '<span style="display:flex;gap:4px;"><button type="button" class="btn btn-sm" id="btn-tr-xall" style="padding:1px 7px;font-size:11px;">All</button><button type="button" class="btn btn-sm" id="btn-tr-xclear" style="padding:1px 7px;font-size:11px;">Clear</button></span>' +
                '</div><div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">' + pills + '</div>';
            xBox.querySelectorAll('.chk-tr-xgrid').forEach(function (chk) {
                chk.onchange = function () {
                    var picked = [];
                    xBox.querySelectorAll('.chk-tr-xgrid:checked').forEach(function (c) { picked.push(c.value); });
                    if (!state.project.truss) state.project.truss = {};
                    state.project.truss.xGrids = picked.length === 0 ? 'NONE' : (picked.length === m.xLabels.length ? '' : picked.join(', '));
                    rebuild(true);
                };
            });
            if ($('btn-tr-xall')) $('btn-tr-xall').onclick = function () { if (!state.project.truss) state.project.truss = {}; state.project.truss.xGrids = ''; rebuild(true); };
            if ($('btn-tr-xclear')) $('btn-tr-xclear').onclick = function () { if (!state.project.truss) state.project.truss = {}; state.project.truss.xGrids = 'NONE'; rebuild(true); };
        }
        renderTrussSvgPreview();
    }

    function renderTrussSvgPreview() {
        var box = $('tr-svg-preview');
        if (!box) return;
        var tr = state.project.truss || {};
        var tType = (tr.type && ['howe', 'pratt', 'warren', 'fink', 'subdivided_warren'].indexOf(tr.type) !== -1) ? tr.type : 'howe';
        var W = 680, H = 135, padX = 36, padTop = 22, padBot = 24;
        var spanPx = W - padX * 2, hPx = H - padTop - padBot;
        var y0 = H - padBot;
        var rawP = Math.max(4, Math.min(24, parseInt(tr.panels, 10) || 8));
        if (rawP % 2 !== 0) rawP++;
        var bot = [], top = [], webs = [];
        var labels = {
            howe: '1. Howe Truss — Pitched roof, vertical webs + diagonals sloping UP toward ridge (Λ)',
            pratt: '2. Pratt Truss — Pitched roof, vertical webs + diagonals sloping DOWN toward center (V)',
            warren: '3. Warren Truss — Parallel-chord truss with alternating zig-zag diagonals',
            fink: '4. Fink (Belgian) Truss — Classic W-shaped pitched truss (lightest for steel sheds)',
            subdivided_warren: '5. Subdivided Warren — Parallel-chord V-truss with full trough verticals & sub-vertical/sub-diagonal struts'
        };
        if (tType === 'howe' || tType === 'pratt') {
            var half = rawP / 2;
            for (var p = 0; p <= rawP; p++) {
                var x = padX + (spanPx * p) / rawP;
                var f = p <= half ? p / half : (rawP - p) / half;
                bot.push([x, y0]); top.push([x, y0 - hPx * f]);
            }
            for (var v = 1; v < rawP; v++) webs.push([bot[v], top[v]]);
            for (var d = 1; d < rawP - 1; d++) {
                var L = d < half;
                if (tType === 'howe') webs.push(L ? [bot[d], top[d + 1]] : [top[d], bot[d + 1]]);
                else webs.push(L ? [top[d], bot[d + 1]] : [bot[d], top[d + 1]]);
            }
        } else if (tType === 'warren') {
            for (var wp = 0; wp <= rawP; wp++) {
                var wx = padX + (spanPx * wp) / rawP;
                bot.push([wx, y0]); top.push([wx, y0 - hPx]);
            }
            webs.push([bot[0], top[0]], [bot[rawP], top[rawP]]);
            for (var wd = 0; wd < rawP; wd++) webs.push(wd % 2 === 0 ? [bot[wd], top[wd + 1]] : [top[wd], bot[wd + 1]]);
        } else if (tType === 'fink') {
            [0, 1/6, 1/3, 0.5, 2/3, 5/6, 1].forEach(function (f) { bot.push([padX + spanPx * f, y0]); });
            [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1].forEach(function (f) {
                var tf = f <= 0.5 ? f / 0.5 : (1 - f) / 0.5;
                top.push([padX + spanPx * f, y0 - hPx * tf]);
            });
            webs.push([bot[1], top[1]], [bot[1], top[2]], [bot[2], top[2]], [bot[2], top[3]], [bot[2], top[4]],
                      [bot[3], top[4]],
                      [bot[4], top[4]], [bot[4], top[5]], [bot[4], top[6]], [bot[5], top[6]], [bot[5], top[7]]);
        } else if (tType === 'subdivided_warren') {
            var nUnits = Math.max(1, Math.round(rawP / 2));
            var uW = spanPx / nUnits;
            var sW = uW * 0.25;
            var yT = y0 - hPx, yM = y0 - hPx * 0.5;
            bot.push([padX, y0]); top.push([padX, yT]);
            webs.push([[padX, y0], [padX, yT]], [[padX + spanPx, y0], [padX + spanPx, yT]]);
            for (var su = 0; su < nUnits; su++) {
                var sx0 = padX + su * uW, sx1 = sx0 + sW, sx2 = sx0 + 2 * sW, sx3 = sx0 + 3 * sW, sx4 = sx0 + uW;
                bot.push([sx2, y0], [sx4, y0]);
                top.push([sx1, yT], [sx2, yT], [sx3, yT], [sx4, yT]);
                webs.push(
                    [[sx0, yT], [sx1, yM]], [[sx1, yM], [sx2, y0]],
                    [[sx1, yM], [sx1, yT]], [[sx1, yM], [sx2, yT]],
                    [[sx2, y0], [sx2, yT]],
                    [[sx2, y0], [sx3, yM]], [[sx3, yM], [sx4, yT]],
                    [[sx3, yM], [sx3, yT]], [[sx3, yM], [sx2, yT]]
                );
            }
        }
        var lines = [];
        lines.push('<svg width="100%" style="max-width:680px;display:block;font-family:monospace;" viewBox="0 0 ' + W + ' ' + H + '">');
        lines.push('<text x="' + (W * 0.5) + '" y="13" text-anchor="middle" font-size="11" font-weight="bold" fill="#0f766e">' + esc(labels[tType] || '') + '</text>');
        webs.forEach(function (w) { lines.push('<line x1="' + w[0][0].toFixed(1) + '" y1="' + w[0][1].toFixed(1) + '" x2="' + w[1][0].toFixed(1) + '" y2="' + w[1][1].toFixed(1) + '" stroke="#e11d48" stroke-width="2"/>'); });
        for (var i = 0; i < bot.length - 1; i++) lines.push('<line x1="' + bot[i][0].toFixed(1) + '" y1="' + bot[i][1].toFixed(1) + '" x2="' + bot[i + 1][0].toFixed(1) + '" y2="' + bot[i + 1][1].toFixed(1) + '" stroke="#0f766e" stroke-width="3"/>');
        for (var j = 0; j < top.length - 1; j++) lines.push('<line x1="' + top[j][0].toFixed(1) + '" y1="' + top[j][1].toFixed(1) + '" x2="' + top[j + 1][0].toFixed(1) + '" y2="' + top[j + 1][1].toFixed(1) + '" stroke="#0f766e" stroke-width="3"/>');
        lines.push('<text x="' + (W * 0.5) + '" y="' + (H - 5) + '" text-anchor="middle" font-size="10" fill="#64748b">Transverse Span (Z) — Rise/Depth = ' + (Number(tr.riseM) || 2.5) + ' m</text>');
        lines.push('</svg>');
        box.innerHTML = lines.join('');
    }

    function syncPlanColPanelToggle() {
        var box = $('plan-col-height-panel');
        var btn = $('btn-toggle-plan-col-panel');
        var ovKeys = Object.keys(state.project.columnOverrides || {});
        var delCnt = ovKeys.filter(function (k) { return state.project.columnOverrides[k] && state.project.columnOverrides[k].deleted; }).length;
        var selCnt = Object.keys(state.selectedPlanCols).filter(function (k) { return state.selectedPlanCols[k]; }).length;
        var info = [];
        if (selCnt) info.push(selCnt + ' sel');
        if (delCnt) info.push(delCnt + ' del');
        var suffix = info.length ? (' (' + info.join(' · ') + ')') : '';
        if (box) box.style.display = state.planColPanelOpen ? 'block' : 'none';
        if (btn) btn.textContent = (state.planColPanelOpen ? '▾ Hide Col Panel' : '▸ Show Col Panel') + suffix;
    }

    function renderSteppedColUI() {
        var scCfg = state.project.steppedColumn || {};
        var m = state.model;
        var wrap = $('sc-custom-wrap');
        if (wrap) wrap.style.display = (scCfg.applyGrids === 'custom') ? 'block' : 'none';
        var gp = $('sc-grid-picker');
        if (gp) {
            var showGP = (scCfg.applyGrids === 'grid_picker');
            gp.style.display = showGP ? 'block' : 'none';
            if (showGP && m) {
                var rawX = String(scCfg.xGrids || '').trim();
                var noneX = rawX.toUpperCase() === 'NONE';
                var listX = (!rawX || noneX) ? [] : rawX.split(/[\s,;]+/).map(function (s) { return s.trim().toUpperCase(); }).filter(Boolean);
                var allX = !rawX;
                var rawZ = String(scCfg.zRows || '').trim();
                var noneZ = rawZ.toUpperCase() === 'NONE';
                var listZ = (!rawZ || noneZ) ? [] : rawZ.split(/[\s,;]+/).map(function (s) { return s.trim().toUpperCase(); }).filter(Boolean);
                var allZ = !rawZ;
                var xPills = m.xLabels.map(function (lbl) {
                    var u = String(lbl).trim().toUpperCase();
                    var chk = !noneX && (allX || listX.indexOf(u) !== -1);
                    return '<label class="tag ' + (chk ? 'tag-blue' : 'tag-slate') + '" style="display:inline-flex;align-items:center;gap:4px;cursor:pointer;">' +
                        '<input type="checkbox" class="chk-sc-xgrid" value="' + esc(lbl) + '"' + (chk ? ' checked' : '') + ' style="width:12px;height:12px;margin:0;cursor:pointer;">' +
                        '<span>Grid ' + esc(lbl) + '</span></label>';
                }).join('');
                var zPills = m.zLabels.map(function (lbl) {
                    var u = String(lbl).trim().toUpperCase();
                    var chk = !noneZ && (allZ || listZ.indexOf(u) !== -1);
                    return '<label class="tag ' + (chk ? 'tag-green' : 'tag-slate') + '" style="display:inline-flex;align-items:center;gap:4px;cursor:pointer;">' +
                        '<input type="checkbox" class="chk-sc-zrow" value="' + esc(lbl) + '"' + (chk ? ' checked' : '') + ' style="width:12px;height:12px;margin:0;cursor:pointer;">' +
                        '<span>Row ' + esc(lbl) + '</span></label>';
                }).join('');
                gp.innerHTML =
                    '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:6px;">' +
                        '<strong>Stepped Columns — X-Grid Lines:</strong>' +
                        '<span style="display:flex;gap:4px;"><button type="button" class="btn btn-sm" id="btn-sc-xall" style="padding:1px 7px;font-size:11px;">All X</button><button type="button" class="btn btn-sm" id="btn-sc-xnone" style="padding:1px 7px;font-size:11px;">Clear X</button></span>' +
                    '</div>' +
                    '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:8px;">' + xPills + '</div>' +
                    '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:6px;">' +
                        '<strong>Stepped Columns — Z-Grid Rows:</strong>' +
                        '<span style="display:flex;gap:4px;"><button type="button" class="btn btn-sm" id="btn-sc-zall" style="padding:1px 7px;font-size:11px;">All Z</button><button type="button" class="btn btn-sm" id="btn-sc-znone" style="padding:1px 7px;font-size:11px;">Clear Z</button></span>' +
                    '</div>' +
                    '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">' + zPills + '</div>' +
                    '<div style="margin-top:6px;font-size:10.5px;color:#64748b;">Note: Outward/Inward flange shift applies to outer perimeter Z-rows; interior rows stay concentric.</div>';
                gp.querySelectorAll('.chk-sc-xgrid').forEach(function (chk) {
                    chk.onchange = function () {
                        var picked = [];
                        gp.querySelectorAll('.chk-sc-xgrid:checked').forEach(function (c) { picked.push(c.value); });
                        if (!state.project.steppedColumn) state.project.steppedColumn = {};
                        state.project.steppedColumn.xGrids = picked.length === 0 ? 'NONE' : (picked.length === m.xLabels.length ? '' : picked.join(', '));
                        rebuild(true);
                    };
                });
                gp.querySelectorAll('.chk-sc-zrow').forEach(function (chk) {
                    chk.onchange = function () {
                        var picked = [];
                        gp.querySelectorAll('.chk-sc-zrow:checked').forEach(function (c) { picked.push(c.value); });
                        if (!state.project.steppedColumn) state.project.steppedColumn = {};
                        state.project.steppedColumn.zRows = picked.length === 0 ? 'NONE' : (picked.length === m.zLabels.length ? '' : picked.join(', '));
                        rebuild(true);
                    };
                });
                if ($('btn-sc-xall')) $('btn-sc-xall').onclick = function () { state.project.steppedColumn.xGrids = ''; rebuild(true); };
                if ($('btn-sc-xnone')) $('btn-sc-xnone').onclick = function () { state.project.steppedColumn.xGrids = 'NONE'; rebuild(true); };
                if ($('btn-sc-zall')) $('btn-sc-zall').onclick = function () { state.project.steppedColumn.zRows = ''; rebuild(true); };
                if ($('btn-sc-znone')) $('btn-sc-znone').onclick = function () { state.project.steppedColumn.zRows = 'NONE'; rebuild(true); };
            }
        }
        var tag = $('sc-summary-tag');
        if (tag && m && m.steppedSummary) {
            var ss = m.steppedSummary;
            var sideLbl = ss.side === 'outer' ? 'outward' : (ss.side === 'inner' ? 'inward' : 'center');
            if (!ss.enabled) { tag.textContent = 'Disabled'; tag.className = 'tag tag-slate'; }
            else { tag.textContent = ss.count + ' stepped cols @ EL ' + ss.stepElevM + 'm (e=' + ss.eccMm + 'mm ' + sideLbl + ')'; tag.className = 'tag tag-green'; }
        }
    }

    function renderPlanColHeightPanel() {
        var box = $('plan-col-height-panel');
        if (!box || !state.model) return;
        syncPlanColPanelToggle();
        var m = state.model;
        var selKeys = Object.keys(state.selectedPlanCols).filter(function (k) { return state.selectedPlanCols[k]; });
        var colsMeta = m.columnsMeta || [];
        var addColsMeta = m.addColumnsMeta || [];
        var rawAddCols = Array.isArray(state.project.additionalColumns) ? state.project.additionalColumns : [];
        var ovKeys = Object.keys(state.project.columnOverrides || {});

        function getSelMeta(k) {
            if (k.indexOf('ADD:') === 0) {
                var aid = k.slice(4);
                var acm = addColsMeta.find(function (c) { return c.id === aid; });
                if (acm) return { isAdd: true, id: aid, label: acm.key + ' (Add)', baseY: acm.baseY, topY: acm.topY, height: acm.height, deleted: false };
                return null;
            }
            var mc = colsMeta.find(function (c) { return c.key === k; });
            if (mc) return { isAdd: false, id: k, label: mc.key, baseY: mc.baseY, topY: mc.topY, height: mc.height, deleted: Boolean(mc.deleted) };
            return null;
        }
        // Prune stale ADD: selection keys if user deleted an additional column/grid in the table above
        selKeys = selKeys.filter(function (k) {
            if (k.indexOf('ADD:') === 0 && !getSelMeta(k)) { delete state.selectedPlanCols[k]; return false; }
            return true;
        });

        var html = [];
        var delSelCount = selKeys.filter(function (k) {
            var inf = getSelMeta(k);
            return inf && inf.deleted;
        }).length;
        var activeSelCount = selKeys.length - delSelCount;
        var deletedKeys = ovKeys.filter(function (k) {
            return state.project.columnOverrides[k] && state.project.columnOverrides[k].deleted;
        }).sort();
        var heightOvKeys = ovKeys.filter(function (k) {
            var ov = state.project.columnOverrides[k];
            return ov && !ov.deleted && colsMeta.some(function (c) { return c.key === k; });
        }).sort();
        var addHeightOv = addColsMeta.filter(function (acm) {
            var raw = rawAddCols.find(function (c) { return c && c.id === acm.id; });
            return raw && ((raw.baseElev !== '' && raw.baseElev !== null && raw.baseElev !== undefined) || (raw.topElev !== '' && raw.topElev !== null && raw.topElev !== undefined));
        });
        var totalDelCount = deletedKeys.length;
        if (!selKeys.length) {
            html.push('<div style="color:#475569;">Click any column square (or teal diamond for Additional Columns) in the <strong>Plan Grid Schematic (X–Z)</strong> above to select it and edit its height (<strong>Top / Base</strong>) or <strong>delete / restore</strong> the column.</div>');
        } else {
            var firstInfo = getSelMeta(selKeys[0]);
            var refTop = firstInfo ? firstInfo.topY : 0;
            var refBase = firstInfo ? firstInfo.baseY : 0;
            var selDisp = selKeys.map(function (k) { var inf = getSelMeta(k); return inf ? inf.label : k; });
            html.push('<div style="margin-bottom:8px;"><strong>Selected (' + selKeys.length + '):</strong> <span class="tag tag-blue">' + esc(selDisp.slice(0, 12).join(', ') + (selDisp.length > 12 ? ' …' : '')) + '</span></div>');
            html.push('<div class="grid-2" style="gap:8px;margin-bottom:8px;">' +
                '<div style="background:#fff;border:1px solid #cbd5e1;border-radius:5px;padding:7px;">' +
                    '<div style="font-weight:700;font-size:11px;color:#1e3a8a;margin-bottom:4px;">TOP Direction (Up / Down)</div>' +
                    '<div style="display:flex;gap:4px;align-items:center;margin-bottom:4px;">' +
                        '<input type="number" step="0.25" id="pc-delta-top" value="1.0" style="width:68px;padding:3px 5px;font-size:11.5px;">' +
                        '<button type="button" class="btn btn-sm" id="btn-pc-top-minus">−Δ</button>' +
                        '<button type="button" class="btn btn-sm btn-primary" id="btn-pc-top-plus">+Δ</button>' +
                    '</div>' +
                    '<div style="display:flex;gap:4px;align-items:center;">' +
                        '<input type="number" step="0.1" id="pc-abs-top" value="' + refTop + '" style="width:68px;padding:3px 5px;font-size:11.5px;" title="Exact Top Elevation (m)">' +
                        '<button type="button" class="btn btn-sm" id="btn-pc-top-set" style="flex:1;">Set Top EL (m)</button>' +
                    '</div>' +
                '</div>' +
                '<div style="background:#fff;border:1px solid #cbd5e1;border-radius:5px;padding:7px;">' +
                    '<div style="font-weight:700;font-size:11px;color:#9a3412;margin-bottom:4px;">BASE Direction (Down / Up)</div>' +
                    '<div style="display:flex;gap:4px;align-items:center;margin-bottom:4px;">' +
                        '<input type="number" step="0.25" id="pc-delta-base" value="0.5" style="width:68px;padding:3px 5px;font-size:11.5px;">' +
                        '<button type="button" class="btn btn-sm btn-primary" id="btn-pc-base-minus" title="Extend deeper downward">−Δ ↓</button>' +
                        '<button type="button" class="btn btn-sm" id="btn-pc-base-plus" title="Raise / shorten from bottom">+Δ ↑</button>' +
                    '</div>' +
                    '<div style="display:flex;gap:4px;align-items:center;">' +
                        '<input type="number" step="0.1" id="pc-abs-base" value="' + refBase + '" style="width:68px;padding:3px 5px;font-size:11.5px;" title="Exact Base Elevation (m)">' +
                        '<button type="button" class="btn btn-sm" id="btn-pc-base-set" style="flex:1;">Set Base EL (m)</button>' +
                    '</div>' +
                '</div>' +
            '</div>');
            html.push('<div style="display:flex;flex-wrap:wrap;gap:6px;">' +
                (activeSelCount > 0 ? '<button type="button" class="btn btn-sm btn-danger" id="btn-pc-delete-sel">🗑 Delete Selected Column(s) (' + activeSelCount + ')</button>' : '') +
                (delSelCount > 0 ? '<button type="button" class="btn btn-sm btn-primary" id="btn-pc-restore-sel">↩ Restore Selected Column(s) (' + delSelCount + ')</button>' : '') +
                (activeSelCount > 0 ? '<button type="button" class="btn btn-sm" id="btn-pc-reset-sel">Reset Selected Height Overrides</button>' : '') +
            '</div>');
        }

        if (totalDelCount > 0) {
            html.push('<div style="margin-top:8px;padding:8px;background:#fef2f2;border:1px solid #fecaca;border-radius:6px;">' +
                '<div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px;margin-bottom:6px;">' +
                    '<strong style="color:#991b1b;font-size:11.5px;">Deleted Columns (' + totalDelCount + ') — select one or more to restore:</strong>' +
                    '<div style="display:flex;flex-wrap:wrap;gap:4px;">' +
                        '<button type="button" class="btn btn-sm" id="btn-pc-sel-all-del" style="padding:2px 7px;font-size:11px;">Select All Deleted</button>' +
                        (delSelCount > 0 ? '<button type="button" class="btn btn-sm btn-primary" id="btn-pc-restore-checked" style="padding:2px 8px;font-size:11px;">↩ Restore Checked (' + delSelCount + ')</button>' : '') +
                        (totalDelCount > 1 ? '<button type="button" class="btn btn-sm" id="btn-pc-restore-all" style="padding:2px 8px;font-size:11px;">↩ Restore All (' + totalDelCount + ')</button>' : '') +
                    '</div>' +
                '</div>' +
                '<div style="display:flex;flex-wrap:wrap;gap:6px;max-height:140px;overflow-y:auto;">' +
                    deletedKeys.map(function (k) {
                        var isChk = Boolean(state.selectedPlanCols[k]);
                        return '<span style="display:inline-flex;align-items:center;gap:4px;background:' + (isChk ? '#dcfce7' : '#fff') + ';border:1px solid ' + (isChk ? '#16a34a' : '#fca5a5') + ';border-radius:4px;padding:2px 5px;font-size:11px;">' +
                            '<label style="display:inline-flex;align-items:center;gap:3px;cursor:pointer;margin:0;">' +
                                '<input type="checkbox" class="pc-del-chk" data-del-chk="' + esc(k) + '"' + (isChk ? ' checked' : '') + '>' +
                                '<b>' + esc(k) + '</b>' +
                            '</label>' +
                            '<button type="button" class="btn btn-sm" style="padding:0 5px;font-size:10.5px;line-height:1.4;" title="Restore column ' + esc(k) + '" data-restore-one="' + esc(k) + '">↩</button>' +
                        '</span>';
                    }).join('') +
                '</div>' +
            '</div>');
        }

        if (heightOvKeys.length > 0 || addHeightOv.length > 0) {
            var mainRowsH = heightOvKeys.map(function (k) {
                var info = colsMeta.find(function (c) { return c.key === k; });
                if (!info) return '';
                return '<tr><td><b>' + esc(k) + '</b></td><td class="num">' + info.baseY.toFixed(2) + '</td><td class="num">' + info.topY.toFixed(2) + '</td><td class="num"><b>' + info.height.toFixed(2) + '</b></td><td><button type="button" class="btn btn-sm" style="padding:1px 6px;" title="Reset height override" data-rst-col="' + esc(k) + '">↩</button></td></tr>';
            }).join('');
            var addRowsH = addHeightOv.map(function (acm) {
                return '<tr><td><b style="color:#0f766e;">' + esc(acm.key) + ' (Add)</b></td><td class="num">' + acm.baseY.toFixed(2) + '</td><td class="num">' + acm.topY.toFixed(2) + '</td><td class="num"><b>' + acm.height.toFixed(2) + '</b></td><td><button type="button" class="btn btn-sm" style="padding:1px 6px;" title="Reset additional column height" data-rst-col="ADD:' + esc(acm.id) + '">↩</button></td></tr>';
            }).join('');
            html.push('<div style="margin-top:8px;max-height:140px;overflow-y:auto;"><table class="data-table" style="background:#fff;font-size:11px;"><thead><tr><th>Col</th><th class="num">Base (m)</th><th class="num">Top (m)</th><th class="num">Total H (m)</th><th style="width:52px;">Reset</th></tr></thead><tbody>' +
                mainRowsH + addRowsH + '</tbody></table></div>');
        }
        box.innerHTML = html.join('');

        function applyColChange(mode, val) {
            if (!state.project.columnOverrides) state.project.columnOverrides = {};
            var addList = Array.isArray(state.project.additionalColumns) ? state.project.additionalColumns : [];
            selKeys.forEach(function (k) {
                var info = getSelMeta(k);
                if (!info) return;
                if (info.isAdd) {
                    var raw = addList.find(function (c) { return c && c.id === info.id; });
                    if (!raw) return;
                    var aBase = (raw.baseElev !== '' && raw.baseElev !== null && raw.baseElev !== undefined && isFinite(Number(raw.baseElev))) ? Number(raw.baseElev) : info.baseY;
                    var aTop = (raw.topElev !== '' && raw.topElev !== null && raw.topElev !== undefined && isFinite(Number(raw.topElev))) ? Number(raw.topElev) : info.topY;
                    if (mode === 'dTop') raw.topElev = Math.round((aTop + val) * 1000) / 1000;
                    else if (mode === 'sTop') raw.topElev = Math.round(val * 1000) / 1000;
                    else if (mode === 'dBase') raw.baseElev = Math.round((aBase + val) * 1000) / 1000;
                    else if (mode === 'sBase') raw.baseElev = Math.round(val * 1000) / 1000;
                    if (raw.topElev !== '' && raw.baseElev !== '' && Number(raw.topElev) <= Number(raw.baseElev) + 0.1) {
                        if (mode === 'dTop' || mode === 'sTop') raw.topElev = Math.round((Number(raw.baseElev) + 0.5) * 1000) / 1000;
                        else raw.baseElev = Math.round((Number(raw.topElev) - 0.5) * 1000) / 1000;
                    }
                    return;
                }
                var cur = state.project.columnOverrides[k] ? Object.assign({}, state.project.columnOverrides[k]) : {};
                var baseY = cur.baseElev !== undefined ? Number(cur.baseElev) : info.baseY;
                var topY = cur.topElev !== undefined ? Number(cur.topElev) : info.topY;
                if (mode === 'dTop') cur.topElev = Math.round((topY + val) * 1000) / 1000;
                else if (mode === 'sTop') cur.topElev = Math.round(val * 1000) / 1000;
                else if (mode === 'dBase') cur.baseElev = Math.round((baseY + val) * 1000) / 1000;
                else if (mode === 'sBase') cur.baseElev = Math.round(val * 1000) / 1000;
                state.project.columnOverrides[k] = cur;
            });
            rebuild(true);
            toast('Updated height for ' + selKeys.length + ' column(s).');
        }

        if ($('btn-pc-top-plus')) $('btn-pc-top-plus').onclick = function () { applyColChange('dTop', Math.abs(Number($('pc-delta-top').value) || 0)); };
        if ($('btn-pc-top-minus')) $('btn-pc-top-minus').onclick = function () { applyColChange('dTop', -Math.abs(Number($('pc-delta-top').value) || 0)); };
        if ($('btn-pc-top-set')) $('btn-pc-top-set').onclick = function () { applyColChange('sTop', Number($('pc-abs-top').value) || 0); };
        if ($('btn-pc-base-minus')) $('btn-pc-base-minus').onclick = function () { applyColChange('dBase', -Math.abs(Number($('pc-delta-base').value) || 0)); };
        if ($('btn-pc-base-plus')) $('btn-pc-base-plus').onclick = function () { applyColChange('dBase', Math.abs(Number($('pc-delta-base').value) || 0)); };
        if ($('btn-pc-base-set')) $('btn-pc-base-set').onclick = function () { applyColChange('sBase', Number($('pc-abs-base').value) || 0); };
        if ($('btn-pc-delete-sel')) $('btn-pc-delete-sel').onclick = function () {
            if (!state.project.columnOverrides) state.project.columnOverrides = {};
            var cnt = 0;
            var removeAddIds = {};
            selKeys.forEach(function (k) {
                if (k.indexOf('ADD:') === 0) {
                    removeAddIds[k.slice(4)] = true;
                    delete state.selectedPlanCols[k];
                    cnt++;
                    return;
                }
                var cur = state.project.columnOverrides[k] ? Object.assign({}, state.project.columnOverrides[k]) : {};
                if (!cur.deleted) { cur.deleted = true; state.project.columnOverrides[k] = cur; cnt++; }
            });
            if (Object.keys(removeAddIds).length > 0 && Array.isArray(state.project.additionalColumns)) {
                state.project.additionalColumns = state.project.additionalColumns.filter(function (c) { return c && !removeAddIds[c.id]; });
            }
            rebuild(true);
            toast('Deleted ' + cnt + ' column(s) from model & STAAD .STD.');
        };
        function restoreColumnKeys(keys) {
            var cnt = 0;
            keys.forEach(function (k) {
                var cur = state.project.columnOverrides && state.project.columnOverrides[k];
                if (cur && cur.deleted) {
                    delete cur.deleted;
                    if (Object.keys(cur).length === 0) delete state.project.columnOverrides[k];
                    delete state.selectedPlanCols[k];
                    cnt++;
                }
            });
            if (cnt > 0) {
                rebuild(true);
                toast('Restored ' + cnt + ' column(s).');
            }
        }
        if ($('btn-pc-restore-sel')) $('btn-pc-restore-sel').onclick = function () { restoreColumnKeys(selKeys); };
        if ($('btn-pc-restore-checked')) $('btn-pc-restore-checked').onclick = function () { restoreColumnKeys(selKeys); };
        if ($('btn-pc-sel-all-del')) $('btn-pc-sel-all-del').onclick = function () {
            deletedKeys.forEach(function (k) { state.selectedPlanCols[k] = true; });
            renderSchematics();
        };
        if ($('btn-pc-restore-all')) $('btn-pc-restore-all').onclick = function () { restoreColumnKeys(deletedKeys); };
        if ($('btn-pc-reset-sel')) $('btn-pc-reset-sel').onclick = function () {
            var addList = Array.isArray(state.project.additionalColumns) ? state.project.additionalColumns : [];
            selKeys.forEach(function (k) {
                if (k.indexOf('ADD:') === 0) {
                    var raw = addList.find(function (c) { return c && c.id === k.slice(4); });
                    if (raw) { raw.baseElev = ''; raw.topElev = ''; }
                    return;
                }
                if (!state.project.columnOverrides) return;
                var cur = state.project.columnOverrides[k];
                if (!cur) return;
                delete cur.baseElev;
                delete cur.topElev;
                if (Object.keys(cur).length === 0) delete state.project.columnOverrides[k];
            });
            rebuild(true);
            toast('Reset selected column heights.');
        };
        box.querySelectorAll('.pc-del-chk').forEach(function (chk) {
            chk.onchange = function () {
                var k = chk.getAttribute('data-del-chk');
                if (chk.checked) state.selectedPlanCols[k] = true;
                else delete state.selectedPlanCols[k];
                renderSchematics();
            };
        });
        box.querySelectorAll('[data-restore-one]').forEach(function (b) {
            b.onclick = function () {
                restoreColumnKeys([b.getAttribute('data-restore-one')]);
            };
        });
        box.querySelectorAll('[data-rst-col]').forEach(function (b) {
            b.onclick = function () {
                var rk = b.getAttribute('data-rst-col');
                if (rk.indexOf('ADD:') === 0) {
                    var raw = (state.project.additionalColumns || []).find(function (c) { return c && c.id === rk.slice(4); });
                    if (raw) { raw.baseElev = ''; raw.topElev = ''; }
                } else if (state.project.columnOverrides) {
                    delete state.project.columnOverrides[rk];
                }
                rebuild(true);
            };
        });
    }

    function buildAxisMapper(coords, availPx, minGapPx) {
        var n = coords.length;
        if (n <= 1) return { px: [0], span: 0, map: function () { return 0; } };
        var total = Math.max(coords[n - 1] - coords[0], 1e-6);
        var baseScale = availPx / total;
        var gaps = [];
        for (var i = 0; i < n - 1; i++) {
            gaps.push(Math.max(minGapPx, (coords[i + 1] - coords[i]) * baseScale));
        }
        var sumGaps = gaps.reduce(function (s, g) { return s + g; }, 0);
        var px = [0];
        for (var j = 0; j < gaps.length; j++) px.push(px[j] + gaps[j]);
        function mapVal(v) {
            if (v <= coords[0]) return px[0];
            if (v >= coords[n - 1]) return px[n - 1];
            for (var k = 0; k < n - 1; k++) {
                if (v >= coords[k] && v <= coords[k + 1]) {
                    var seg = coords[k + 1] - coords[k];
                    var t = seg > 1e-9 ? (v - coords[k]) / seg : 0;
                    return px[k] + t * (px[k + 1] - px[k]);
                }
            }
            return px[n - 1];
        }
        return { px: px, span: sumGaps, map: mapVal };
    }

    function renderSchematics() {
        var m = state.model; if (!m) return;
        // Full-width Interactive Plan Grid Schematic (X–Z) with minimum visual gap so close grids never overlap!
        var padLeft = 128, padRight = 76, padTop = 84, padBot = 42;
        var targetInnerW = 1080;
        var targetInnerH = Math.max(380, (m.zCoords.length - 1) * 44);
        var minGapX = 48, minGapZ = 38;
        var xMap = buildAxisMapper(m.xCoords, targetInnerW, minGapX);
        var zMap = buildAxisMapper(m.zCoords, targetInnerH, minGapZ);
        var W = Math.max(1200, Math.round(xMap.span + padLeft + padRight));
        var H = Math.max(480, Math.round(zMap.span + padTop + padBot));
        var ox = Math.max(padLeft, (W - xMap.span) * 0.5 + (padLeft - padRight) * 0.5);
        var oy = padTop;

        var pSvg = ['<svg width="100%" style="min-width:' + Math.min(W, 960) + 'px;display:block;font-family:monospace;user-select:none;" viewBox="0 0 ' + W + ' ' + H + '">'];
        // Overall Dimension Lines: Total Length (X) on top, Total Width (Z) on left
        var totLenVal = Number(m.totalX) || 0;
        var totWidVal = Number(m.totalZ) || 0;
        var totLenLbl = 'Total Length (X) = ' + (totLenVal % 1 === 0 ? totLenVal.toFixed(0) : totLenVal.toFixed(2)) + ' m';
        var totWidLbl = 'Total Width (Z) = ' + (totWidVal % 1 === 0 ? totWidVal.toFixed(0) : totWidVal.toFixed(2)) + ' m';
        var dimTopY = oy - 56;
        var xL0 = ox, xR0 = ox + xMap.span, xMid0 = (xL0 + xR0) * 0.5;
        pSvg.push('<line x1="' + xL0.toFixed(1) + '" y1="' + (dimTopY - 7) + '" x2="' + xL0.toFixed(1) + '" y2="' + (oy - 40) + '" stroke="#1e40af" stroke-width="1.2"/>');
        pSvg.push('<line x1="' + xR0.toFixed(1) + '" y1="' + (dimTopY - 7) + '" x2="' + xR0.toFixed(1) + '" y2="' + (oy - 40) + '" stroke="#1e40af" stroke-width="1.2"/>');
        pSvg.push('<line x1="' + xL0.toFixed(1) + '" y1="' + dimTopY + '" x2="' + xR0.toFixed(1) + '" y2="' + dimTopY + '" stroke="#1e40af" stroke-width="1.5"/>');
        pSvg.push('<polygon points="' + xL0.toFixed(1) + ',' + dimTopY + ' ' + (xL0 + 8).toFixed(1) + ',' + (dimTopY - 4) + ' ' + (xL0 + 8).toFixed(1) + ',' + (dimTopY + 4) + '" fill="#1e40af"/>');
        pSvg.push('<polygon points="' + xR0.toFixed(1) + ',' + dimTopY + ' ' + (xR0 - 8).toFixed(1) + ',' + (dimTopY - 4) + ' ' + (xR0 - 8).toFixed(1) + ',' + (dimTopY + 4) + '" fill="#1e40af"/>');
        var lenPillW = Math.max(150, totLenLbl.length * 7.2 + 16);
        pSvg.push('<rect x="' + (xMid0 - lenPillW * 0.5).toFixed(1) + '" y="' + (dimTopY - 10) + '" width="' + lenPillW.toFixed(1) + '" height="19" rx="4" fill="#eff6ff" stroke="#93c5fd" stroke-width="1"/>');
        pSvg.push('<text x="' + xMid0.toFixed(1) + '" y="' + (dimTopY + 3.5) + '" text-anchor="middle" font-size="11" font-weight="bold" fill="#1e3a8a">' + esc(totLenLbl) + '</text>');

        var dimLeftX = ox - 104;
        var yT0 = oy, yB0 = oy + zMap.span, yMid0 = (yT0 + yB0) * 0.5;
        pSvg.push('<line x1="' + (dimLeftX - 7) + '" y1="' + yT0.toFixed(1) + '" x2="' + (ox - 34) + '" y2="' + yT0.toFixed(1) + '" stroke="#1e40af" stroke-width="1.2"/>');
        pSvg.push('<line x1="' + (dimLeftX - 7) + '" y1="' + yB0.toFixed(1) + '" x2="' + (ox - 34) + '" y2="' + yB0.toFixed(1) + '" stroke="#1e40af" stroke-width="1.2"/>');
        pSvg.push('<line x1="' + dimLeftX + '" y1="' + yT0.toFixed(1) + '" x2="' + dimLeftX + '" y2="' + yB0.toFixed(1) + '" stroke="#1e40af" stroke-width="1.5"/>');
        pSvg.push('<polygon points="' + dimLeftX + ',' + yT0.toFixed(1) + ' ' + (dimLeftX - 4) + ',' + (yT0 + 8).toFixed(1) + ' ' + (dimLeftX + 4) + ',' + (yT0 + 8).toFixed(1) + '" fill="#1e40af"/>');
        pSvg.push('<polygon points="' + dimLeftX + ',' + yB0.toFixed(1) + ' ' + (dimLeftX - 4) + ',' + (yB0 - 8).toFixed(1) + ' ' + (dimLeftX + 4) + ',' + (yB0 - 8).toFixed(1) + '" fill="#1e40af"/>');
        var widPillW = Math.max(142, totWidLbl.length * 7.2 + 16);
        pSvg.push('<g transform="translate(' + dimLeftX.toFixed(1) + ',' + yMid0.toFixed(1) + ') rotate(-90)">' +
            '<rect x="' + (-widPillW * 0.5).toFixed(1) + '" y="-10" width="' + widPillW.toFixed(1) + '" height="19" rx="4" fill="#eff6ff" stroke="#93c5fd" stroke-width="1"/>' +
            '<text x="0" y="3.5" text-anchor="middle" font-size="11" font-weight="bold" fill="#1e3a8a">' + esc(totWidLbl) + '</text></g>');
        // Active Vertical Bracing independent per-(Z-Row, X-Bay) map
        var frVB = state.project.framing || {};
        var vbCellMap = ensureBracingCellMap(m);
        var vbBaySet = Object.create(null);
        var vbRowSet = Object.create(null);
        m.zLabels.forEach(function (lbl, zi) {
            var zu = String(lbl).trim().toUpperCase();
            for (var biC = 0; biC < m.xCoords.length - 1; biC++) {
                if (vbCellMap[zu + ':' + (biC + 1)]) { vbBaySet[biC] = true; vbRowSet[zi] = true; }
            }
        });
        var isVBMode = Boolean(state.planVBraceMode && !state.planPickOpening);
        if ($('btn-plan-vbrace-mode')) {
            $('btn-plan-vbrace-mode').className = 'btn btn-sm' + (isVBMode ? ' btn-primary' : '');
            $('btn-plan-vbrace-mode').textContent = isVBMode ? '✓ Done V-Bracing' : 'V-Bracing Grids';
        }

        // Grid lines + labels + exact bay spacing labels
        m.xCoords.forEach(function (x, i) {
            var px = ox + xMap.px[i];
            pSvg.push('<line x1="' + px.toFixed(1) + '" y1="' + oy + '" x2="' + px.toFixed(1) + '" y2="' + (oy + zMap.span).toFixed(1) + '" stroke="#94a3b8" stroke-dasharray="5 3"/>');
            pSvg.push('<text x="' + px.toFixed(1) + '" y="' + (oy - 22) + '" text-anchor="middle" font-size="12.5" font-weight="bold" fill="#1e3a8a">' + esc(m.xLabels[i]) + '</text>');
            if (i < m.xCoords.length - 1) {
                var midPx = ox + (xMap.px[i] + xMap.px[i + 1]) * 0.5;
                var dx = m.xCoords[i + 1] - m.xCoords[i];
                var bayActive = Boolean(vbBaySet[i]);
                if (isVBMode) {
                    pSvg.push('<g class="plan-vb-bay-all" data-bay="' + (i + 1) + '" style="cursor:pointer;"><title>Bay ' + (i + 1) + ' (' + esc(m.xLabels[i] + '-' + m.xLabels[i + 1]) + '): Click to toggle ALL Z-rows in this bay</title>' +
                        '<rect x="' + (midPx - 16).toFixed(1) + '" y="' + (oy - 18) + '" width="32" height="14" rx="3" fill="' + (bayActive ? '#7c3aed' : '#f1f5f9') + '" stroke="' + (bayActive ? '#5b21b6' : '#94a3b8') + '" stroke-width="1"/>' +
                        '<text x="' + midPx.toFixed(1) + '" y="' + (oy - 7.5) + '" text-anchor="middle" font-size="9" font-weight="bold" fill="' + (bayActive ? '#fff' : '#475569') + '">B' + (i + 1) + '</text></g>');
                } else {
                    pSvg.push('<text x="' + midPx.toFixed(1) + '" y="' + (oy - 8) + '" text-anchor="middle" font-size="9.5" fill="#64748b">' + dx.toFixed(dx % 1 === 0 ? 0 : 2) + 'm</text>');
                }
            }
        });
        m.zCoords.forEach(function (z, i) {
            var py = oy + zMap.px[i];
            pSvg.push('<line x1="' + ox.toFixed(1) + '" y1="' + py.toFixed(1) + '" x2="' + (ox + xMap.span).toFixed(1) + '" y2="' + py.toFixed(1) + '" stroke="#94a3b8" stroke-dasharray="5 3"/>');
            if (isVBMode) {
                var rowOn = Boolean(vbRowSet[i]);
                pSvg.push('<g class="plan-vb-zrow" data-zrow="' + esc(m.zLabels[i]) + '" style="cursor:pointer;"><title>Row ' + esc(m.zLabels[i]) + ': Click to toggle ALL bays on this row</title>' +
                    '<rect x="' + (ox - 34).toFixed(1) + '" y="' + (py - 9).toFixed(1) + '" width="26" height="18" rx="3" fill="' + (rowOn ? '#7c3aed' : '#f1f5f9') + '" stroke="' + (rowOn ? '#5b21b6' : '#94a3b8') + '" stroke-width="1.2"/>' +
                    '<text x="' + (ox - 21).toFixed(1) + '" y="' + (py + 4).toFixed(1) + '" text-anchor="middle" font-size="11" font-weight="bold" fill="' + (rowOn ? '#fff' : '#475569') + '">' + esc(m.zLabels[i]) + '</text></g>');
            } else {
                pSvg.push('<text x="' + (ox - 16).toFixed(1) + '" y="' + (py + 4).toFixed(1) + '" text-anchor="end" font-size="12.5" font-weight="bold" fill="#1e3a8a">' + esc(m.zLabels[i]) + '</text>');
            }
            if (i < m.zCoords.length - 1) {
                var midPy = oy + (zMap.px[i] + zMap.px[i + 1]) * 0.5;
                var dz = m.zCoords[i + 1] - m.zCoords[i];
                pSvg.push('<text x="' + (ox - 44).toFixed(1) + '" y="' + (midPy + 3).toFixed(1) + '" text-anchor="end" font-size="9.5" fill="#64748b">' + dz.toFixed(dz % 1 === 0 ? 0 : 2) + 'm</text>');
            }
        });
        // Vertical Bracing independent cell bars along Z-rows (clickable individually in V-Bracing Grids Mode!)
        if (frVB.verticalBracing !== 'none' || isVBMode) {
            for (var vbi = 0; vbi < m.xCoords.length - 1; vbi++) {
                var vx1 = ox + xMap.px[vbi] + 8, vx2 = ox + xMap.px[vbi + 1] - 8;
                if (vx2 <= vx1 + 4) continue;
                for (var vri = 0; vri < m.zCoords.length; vri++) {
                    var vy = oy + zMap.px[vri];
                    var zU = String(m.zLabels[vri]).trim().toUpperCase();
                    var cellKey = zU + ':' + (vbi + 1);
                    var isBraced = Boolean(vbCellMap[cellKey]);
                    if (isVBMode) {
                        pSvg.push('<g class="plan-vb-cell" data-ckey="' + esc(cellKey) + '" style="cursor:pointer;"><title>Row ' + esc(m.zLabels[vri]) + ' · Bay ' + (vbi + 1) + ' (' + esc(m.xLabels[vbi] + '-' + m.xLabels[vbi + 1]) + ') — ' + (isBraced ? 'V-BRACED (click to remove)' : 'click to add V-Bracing here') + '</title>' +
                            '<line x1="' + vx1.toFixed(1) + '" y1="' + vy.toFixed(1) + '" x2="' + vx2.toFixed(1) + '" y2="' + vy.toFixed(1) + '" stroke="transparent" stroke-width="14"/>' +
                            '<line x1="' + vx1.toFixed(1) + '" y1="' + vy.toFixed(1) + '" x2="' + vx2.toFixed(1) + '" y2="' + vy.toFixed(1) + '" stroke="' + (isBraced ? '#7c3aed' : '#cbd5e1') + '" stroke-width="' + (isBraced ? '5' : '2.2') + '"' + (isBraced ? ' stroke-linecap="round"' : ' stroke-dasharray="4 3"') + '/></g>');
                    } else if (isBraced) {
                        pSvg.push('<line x1="' + vx1.toFixed(1) + '" y1="' + vy.toFixed(1) + '" x2="' + vx2.toFixed(1) + '" y2="' + vy.toFixed(1) + '" stroke="#7c3aed" stroke-width="3.2" stroke-linecap="round" opacity="0.45" pointer-events="none"/>');
                    }
                }
            }
        }
        // Openings mapped cleanly through xMap/zMap (supports both rectangular and arbitrary multi-point polygons)
        (m.openings || []).forEach(function (op) {
            if (op.isPoly && Array.isArray(op.points) && op.points.length >= 3) {
                var ptsStr = op.points.map(function (pt) {
                    return (ox + xMap.map(pt.x)).toFixed(1) + ',' + (oy + zMap.map(pt.z)).toFixed(1);
                }).join(' ');
                var cxP = op.points.reduce(function (s, pt) { return s + (ox + xMap.map(pt.x)); }, 0) / op.points.length;
                var cyP = op.points.reduce(function (s, pt) { return s + (oy + zMap.map(pt.z)); }, 0) / op.points.length;
                pSvg.push('<polygon points="' + ptsStr + '" fill="rgba(239,68,68,0.14)" stroke="#dc2626" stroke-width="2" stroke-dasharray="5 3"/>');
                pSvg.push('<text x="' + cxP.toFixed(1) + '" y="' + (cyP + 4).toFixed(1) + '" text-anchor="middle" font-size="11" font-weight="bold" fill="#b91c1c">' + esc(op.label) + '</text>');
            } else {
                var x1 = ox + xMap.map(op.xMin), x2 = ox + xMap.map(op.xMax);
                var y1 = oy + zMap.map(op.zMin), y2 = oy + zMap.map(op.zMax);
                pSvg.push('<rect x="' + x1.toFixed(1) + '" y="' + y1.toFixed(1) + '" width="' + Math.max(4, x2 - x1).toFixed(1) + '" height="' + Math.max(4, y2 - y1).toFixed(1) + '" fill="rgba(239,68,68,0.12)" stroke="#dc2626" stroke-width="1.8" stroke-dasharray="5 3"/>');
                pSvg.push('<line x1="' + x1.toFixed(1) + '" y1="' + y1.toFixed(1) + '" x2="' + x2.toFixed(1) + '" y2="' + y2.toFixed(1) + '" stroke="#dc2626" stroke-width="1" opacity="0.7"/>');
                pSvg.push('<line x1="' + x2.toFixed(1) + '" y1="' + y1.toFixed(1) + '" x2="' + x1.toFixed(1) + '" y2="' + y2.toFixed(1) + '" stroke="#dc2626" stroke-width="1" opacity="0.7"/>');
                pSvg.push('<text x="' + ((x1 + x2) * 0.5).toFixed(1) + '" y="' + ((y1 + y2) * 0.5 + 4).toFixed(1) + '" text-anchor="middle" font-size="11" font-weight="bold" fill="#b91c1c">' + esc(op.label) + '</text>');
            }
        });
        // Additional Grids (X & Z) — dashed teal lines decoupled from main structural framing
        var addXG = m.addXGrids || [];
        var addZG = m.addZGrids || [];
        var addColsM = m.addColumnsMeta || [];
        var addColLookup = Object.create(null);
        addColsM.forEach(function (ac) { addColLookup[ac.xRef + '|' + ac.zRef] = ac; });
        addXG.forEach(function (gx) {
            var pxA = ox + xMap.map(gx.coordM);
            var coordLblX = gx.coordM.toFixed(gx.coordM % 1 === 0 ? 0 : 2) + 'm';
            pSvg.push('<line x1="' + pxA.toFixed(1) + '" y1="' + oy + '" x2="' + pxA.toFixed(1) + '" y2="' + (oy + zMap.span).toFixed(1) + '" stroke="#0d9488" stroke-width="1.4" stroke-dasharray="4 3"/>');
            pSvg.push('<text x="' + pxA.toFixed(1) + '" y="' + (oy - 22) + '" text-anchor="middle" font-size="11.5" font-weight="bold" fill="#0f766e">' + esc(gx.label) + '</text>');
            pSvg.push('<text x="' + pxA.toFixed(1) + '" y="' + (oy - 34) + '" text-anchor="middle" font-size="8.5" fill="#0d9488">' + coordLblX + '</text>');
        });
        addZG.forEach(function (gz) {
            var pyA = oy + zMap.map(gz.coordM);
            var coordLblZ = gz.coordM.toFixed(gz.coordM % 1 === 0 ? 0 : 2) + 'm';
            pSvg.push('<line x1="' + ox.toFixed(1) + '" y1="' + pyA.toFixed(1) + '" x2="' + (ox + xMap.span).toFixed(1) + '" y2="' + pyA.toFixed(1) + '" stroke="#0d9488" stroke-width="1.4" stroke-dasharray="4 3"/>');
            pSvg.push('<text x="' + (ox - 16).toFixed(1) + '" y="' + (pyA + 4).toFixed(1) + '" text-anchor="end" font-size="11.5" font-weight="bold" fill="#0f766e">' + esc(gz.label) + '</text>');
            pSvg.push('<text x="' + (ox - 44).toFixed(1) + '" y="' + (pyA + 3).toFixed(1) + '" text-anchor="end" font-size="8.5" fill="#0d9488">' + coordLblZ + '</text>');
        });
        // Clickable intersections involving at least one Additional Grid (add on empty click; SELECT on existing click!)
        if (!pickOp && !isVBMode && (addXG.length > 0 || addZG.length > 0)) {
            var xPool = m.xCoords.map(function (c, i) { return { ref: 'main:' + i, label: m.xLabels[i], coord: c, isAdd: false }; })
                .concat(addXG.map(function (g) { return { ref: g.id, label: g.label, coord: g.coordM, isAdd: true }; }));
            var zPool = m.zCoords.map(function (c, i) { return { ref: 'main:' + i, label: m.zLabels[i], coord: c, isAdd: false }; })
                .concat(addZG.map(function (g) { return { ref: g.id, label: g.label, coord: g.coordM, isAdd: true }; }));
            var rawAddList = Array.isArray(state.project.additionalColumns) ? state.project.additionalColumns : [];
            xPool.forEach(function (xp) {
                zPool.forEach(function (zp) {
                    if (!xp.isAdd && !zp.isAdd) return;
                    var cxA = ox + xMap.map(xp.coord), cyA = oy + zMap.map(zp.coord);
                    var keyA = xp.ref + '|' + zp.ref;
                    var existing = addColLookup[keyA];
                    if (existing) {
                        var isAddSel = Boolean(state.selectedPlanCols['ADD:' + existing.id]);
                        var rawAc = rawAddList.find(function (r) { return r && r.id === existing.id; });
                        var hasAddOv = rawAc && ((rawAc.baseElev !== '' && rawAc.baseElev !== null && rawAc.baseElev !== undefined) || (rawAc.topElev !== '' && rawAc.topElev !== null && rawAc.topElev !== undefined));
                        var sz = isAddSel ? 8.5 : 7.5;
                        var ptsD = cxA.toFixed(1) + ',' + (cyA - sz).toFixed(1) + ' ' +
                                   (cxA + sz).toFixed(1) + ',' + cyA.toFixed(1) + ' ' +
                                   cxA.toFixed(1) + ',' + (cyA + sz).toFixed(1) + ' ' +
                                   (cxA - sz).toFixed(1) + ',' + cyA.toFixed(1);
                        var dFill = isAddSel ? '#027502' : (hasAddOv ? '#d97706' : '#0d9488');
                        var dStroke = isAddSel ? '#bbf7d0' : '#ffffff';
                        pSvg.push('<polygon class="plan-add-col-dot" data-add-id="' + esc(existing.id) + '" data-xref="' + esc(xp.ref) + '" data-zref="' + esc(zp.ref) + '" data-pair="' + esc(xp.label + '-' + zp.label) + '" points="' + ptsD + '" fill="' + dFill + '" stroke="' + dStroke + '" stroke-width="2" style="cursor:pointer;"><title>Additional Column ' + esc(existing.key) + ' (' + xp.coord + 'm, ' + zp.coord + 'm) Base ' + existing.baseY + 'm → Top ' + existing.topY + 'm (H=' + existing.height + 'm) — Click to select &amp; edit height / delete</title></polygon>');
                        if (hasAddOv) {
                            pSvg.push('<text x="' + cxA.toFixed(1) + '" y="' + (cyA + 18).toFixed(1) + '" text-anchor="middle" font-size="9" font-weight="bold" fill="#b45309">' + existing.height.toFixed(1) + 'm</text>');
                        }
                    } else {
                        pSvg.push('<circle class="plan-add-col-dot" data-add-id="" data-xref="' + esc(xp.ref) + '" data-zref="' + esc(zp.ref) + '" data-pair="' + esc(xp.label + '-' + zp.label) + '" cx="' + cxA.toFixed(1) + '" cy="' + cyA.toFixed(1) + '" r="6" fill="rgba(13,148,136,0.10)" stroke="#0d9488" stroke-width="1.5" stroke-dasharray="2.5 2" style="cursor:pointer;"><title>Click to add Additional Column at ' + esc(xp.label + '-' + zp.label) + ' (' + xp.coord + 'm, ' + zp.coord + 'm)</title></circle>');
                    }
                });
            });
        }

        // Interactive Column squares (including deleted column slots with X so user can restore)
        var pickOp = state.planPickOpening;
        (m.columnsMeta || []).forEach(function (c) {
            var cx = ox + xMap.map(c.x), cy = oy + zMap.map(c.z);
            var isSel = Boolean(state.selectedPlanCols[c.key]);
            if (c.deleted) {
                var dStroke = isSel ? '#027502' : '#dc2626';
                pSvg.push('<g class="plan-col-dot" data-col-key="' + esc(c.key) + '" opacity="' + (pickOp ? '0.35' : '1') + '" style="cursor:' + (pickOp ? 'crosshair' : 'pointer') + ';"><title>' + esc(c.key) + ': DELETED — Click to select &amp; restore</title>' +
                    '<rect x="' + (cx - 7.5).toFixed(1) + '" y="' + (cy - 7.5).toFixed(1) + '" width="15" height="15" rx="2.5" fill="' + (isSel ? '#dcfce7' : '#fef2f2') + '" stroke="' + dStroke + '" stroke-width="1.8" stroke-dasharray="3 2"/>' +
                    '<line x1="' + (cx - 4).toFixed(1) + '" y1="' + (cy - 4).toFixed(1) + '" x2="' + (cx + 4).toFixed(1) + '" y2="' + (cy + 4).toFixed(1) + '" stroke="' + dStroke + '" stroke-width="1.8"/>' +
                    '<line x1="' + (cx + 4).toFixed(1) + '" y1="' + (cy - 4).toFixed(1) + '" x2="' + (cx - 4).toFixed(1) + '" y2="' + (cy + 4).toFixed(1) + '" stroke="' + dStroke + '" stroke-width="1.8"/></g>');
                return;
            }
            var fill = isSel ? '#027502' : (c.hasOverride ? '#d97706' : '#1d4ed8');
            var stroke = isSel ? '#bbf7d0' : (c.hasOverride ? '#78350f' : '#ffffff');
            pSvg.push('<rect class="plan-col-dot" data-col-key="' + esc(c.key) + '" x="' + (cx - 7.5).toFixed(1) + '" y="' + (cy - 7.5).toFixed(1) + '" width="15" height="15" rx="2.5" fill="' + fill + '" stroke="' + stroke + '" stroke-width="2" opacity="' + (pickOp ? '0.45' : '1') + '" style="cursor:' + (pickOp ? 'crosshair' : 'pointer') + ';"><title>' + esc(c.key) + ': Base ' + c.baseY + 'm, Top ' + c.topY + 'm (H=' + c.height + 'm)' + (pickOp ? '' : ' — Click to select') + '</title></rect>');
            if (c.hasOverride) {
                pSvg.push('<text x="' + cx.toFixed(1) + '" y="' + (cy + 18).toFixed(1) + '" text-anchor="middle" font-size="9" font-weight="bold" fill="#b45309">' + c.height.toFixed(1) + 'm</text>');
            }
        });
        // Pick On Grid overlay for Floor/Roof Openings (supports Main Grids + Additional Columns/Grids, Rectangle & Multi-Point)
        var pickPtsList = [];
        if (pickOp) {
            var corners = Array.isArray(pickOp.corners) ? pickOp.corners : [];
            var isPolyMode = (pickOp.shapeMode === 'poly');
            function ptCoordKey(xv, zv) { return Number(xv).toFixed(3) + '|' + Number(zv).toFixed(3); }
            var seenPick = Object.create(null);
            // 1. Existing Additional Columns (priority so they show as distinct teal snap points)
            (m.addColumnsMeta || []).forEach(function (ac) {
                var pk = ptCoordKey(ac.x, ac.z);
                if (seenPick[pk]) return;
                seenPick[pk] = true;
                pickPtsList.push({ key: pk, x: ac.x, z: ac.z, xLabel: ac.xLabel, zLabel: ac.zLabel, isAddCol: true });
            });
            // 2. Main Grid intersections
            m.xCoords.forEach(function (xv, ix) {
                m.zCoords.forEach(function (zv, iz) {
                    var pk = ptCoordKey(xv, zv);
                    if (seenPick[pk]) return;
                    seenPick[pk] = true;
                    pickPtsList.push({ key: pk, x: xv, z: zv, xLabel: m.xLabels[ix], zLabel: m.zLabels[iz], isAddCol: false });
                });
            });
            // 3. Any remaining Additional Grid intersections (even if no column placed yet)
            if (addXG.length > 0 || addZG.length > 0) {
                var pxPool = m.xCoords.map(function (c, i) { return { label: m.xLabels[i], coord: c, isAdd: false }; })
                    .concat(addXG.map(function (g) { return { label: g.label, coord: g.coordM, isAdd: true }; }));
                var pzPool = m.zCoords.map(function (c, i) { return { label: m.zLabels[i], coord: c, isAdd: false }; })
                    .concat(addZG.map(function (g) { return { label: g.label, coord: g.coordM, isAdd: true }; }));
                pxPool.forEach(function (xp) {
                    pzPool.forEach(function (zp) {
                        if (!xp.isAdd && !zp.isAdd) return;
                        var pk = ptCoordKey(xp.coord, zp.coord);
                        if (seenPick[pk]) return;
                        seenPick[pk] = true;
                        pickPtsList.push({ key: pk, x: xp.coord, z: zp.coord, xLabel: xp.label, zLabel: zp.label, isAddCol: false, isAddGrid: true });
                    });
                });
            }

            pSvg.push('<rect id="plan-pick-preview-rect" x="0" y="0" width="0" height="0" fill="rgba(220,38,38,0.18)" stroke="#dc2626" stroke-width="2.2" stroke-dasharray="6 3" visibility="hidden" pointer-events="none"/>');
            pSvg.push('<polygon id="plan-pick-preview-poly" points="" fill="rgba(220,38,38,0.18)" stroke="#dc2626" stroke-width="2.2" stroke-dasharray="6 3" visibility="hidden" pointer-events="none"/>');
            pSvg.push('<line id="plan-pick-preview-line" x1="0" y1="0" x2="0" y2="0" stroke="#dc2626" stroke-width="2.5" stroke-dasharray="6 3" visibility="hidden" pointer-events="none"/>');
            pSvg.push('<text id="plan-pick-preview-text" x="0" y="0" text-anchor="middle" font-size="11" font-weight="bold" fill="#991b1b" visibility="hidden" pointer-events="none"></text>');
            if (isPolyMode && corners.length >= 2) {
                var polyPlaced = corners.map(function (c) { return (ox + xMap.map(c.x)).toFixed(1) + ',' + (oy + zMap.map(c.z)).toFixed(1); }).join(' ');
                if (corners.length >= 3) {
                    pSvg.push('<polygon points="' + polyPlaced + '" fill="rgba(220,38,38,0.12)" stroke="#dc2626" stroke-width="2.6" pointer-events="none"/>');
                } else {
                    pSvg.push('<polyline points="' + polyPlaced + '" fill="none" stroke="#dc2626" stroke-width="3" pointer-events="none"/>');
                }
            } else if (!isPolyMode && corners.length >= 2) {
                var eMinX = Math.min.apply(null, corners.map(function (c) { return c.x; }));
                var eMaxX = Math.max.apply(null, corners.map(function (c) { return c.x; }));
                var eMinZ = Math.min.apply(null, corners.map(function (c) { return c.z; }));
                var eMaxZ = Math.max.apply(null, corners.map(function (c) { return c.z; }));
                pSvg.push('<line x1="' + (ox + xMap.map(eMinX)).toFixed(1) + '" y1="' + (oy + zMap.map(eMinZ)).toFixed(1) + '" x2="' + (ox + xMap.map(eMaxX)).toFixed(1) + '" y2="' + (oy + zMap.map(eMaxZ)).toFixed(1) + '" stroke="#dc2626" stroke-width="3" pointer-events="none"/>');
            }
            corners.forEach(function (c, ci) {
                var cxP = ox + xMap.map(c.x);
                var cyP = oy + zMap.map(c.z);
                pSvg.push('<circle cx="' + cxP.toFixed(1) + '" cy="' + cyP.toFixed(1) + '" r="' + (ci === 0 && isPolyMode && corners.length >= 3 ? 13 : 11) + '" fill="' + (ci === 0 && isPolyMode && corners.length >= 3 ? 'rgba(22,163,74,0.22)' : 'rgba(220,38,38,0.16)') + '" stroke="' + (ci === 0 && isPolyMode && corners.length >= 3 ? '#16a34a' : '#dc2626') + '" stroke-width="2.5" pointer-events="none"/>');
                pSvg.push('<text x="' + cxP.toFixed(1) + '" y="' + (cyP - 16).toFixed(1) + '" text-anchor="middle" font-size="10.5" font-weight="bold" fill="' + (ci === 0 && isPolyMode && corners.length >= 3 ? '#15803d' : '#b91c1c') + '" pointer-events="none">C' + (ci + 1) + ' (' + esc(c.xLabel) + '–' + esc(c.zLabel) + ')</text>');
            });
            pickPtsList.forEach(function (pp, pidx) {
                var px = ox + xMap.map(pp.x);
                var py = oy + zMap.map(pp.z);
                var isFirstClose = isPolyMode && corners.length >= 3 && ptCoordKey(corners[0].x, corners[0].z) === pp.key;
                var isPicked = corners.some(function (c) { return ptCoordKey(c.x, c.z) === pp.key; });
                var pTypeLbl = pp.isAddCol ? 'Add Col ' : (pp.isAddGrid ? 'Add Grid ' : 'Grid ');
                var tip = isFirstClose
                    ? ('Click C1 (' + pp.xLabel + '–' + pp.zLabel + ') to close & finish opening')
                    : (pTypeLbl + pp.xLabel + '–' + pp.zLabel + ' (' + pp.x + ' m, ' + pp.z + ' m) — ' + (corners.length ? (isPolyMode ? 'Click to add next vertex' : 'Click to add corner / finish opening') : 'Click for Corner 1'));
                var baseStroke = isFirstClose ? '#14532d' : (isPicked ? '#7f1d1d' : (pp.isAddCol ? '#0d9488' : (pp.isAddGrid ? '#0f766e' : '#dc2626')));
                var baseFill = isFirstClose ? '#16a34a' : (isPicked ? '#dc2626' : (pp.isAddCol ? '#ccfbf1' : '#ffffff'));
                var baseR = isFirstClose ? 7.5 : (isPicked ? 6.5 : (pp.isAddCol ? 6.5 : 5));
                pSvg.push('<g class="plan-grid-pick-pt" data-pidx="' + pidx + '" style="cursor:' + (isFirstClose ? 'pointer' : 'crosshair') + ';"><title>' + esc(tip) + '</title>' +
                    '<circle cx="' + px.toFixed(1) + '" cy="' + py.toFixed(1) + '" r="14" fill="transparent"/>' +
                    '<circle class="pick-vis" data-base-r="' + baseR + '" data-base-fill="' + baseFill + '" cx="' + px.toFixed(1) + '" cy="' + py.toFixed(1) + '" r="' + baseR + '" fill="' + baseFill + '" stroke="' + baseStroke + '" stroke-width="2"/></g>');
            });
        }
        pSvg.push('</svg>');
        $('svg-plan').innerHTML = pSvg.join('');
        renderPickOpeningBanner();
        if (pickOp) {
            var prevRect = $('plan-pick-preview-rect');
            var prevPoly = $('plan-pick-preview-poly');
            var prevLine = $('plan-pick-preview-line');
            var prevText = $('plan-pick-preview-text');
            var curCorners = Array.isArray(pickOp.corners) ? pickOp.corners : [];
            var curPoly = (pickOp.shapeMode === 'poly');
            function ck2(xv, zv) { return Number(xv).toFixed(3) + '|' + Number(zv).toFixed(3); }
            $('svg-plan').querySelectorAll('.plan-grid-pick-pt').forEach(function (gEl) {
                var pidx = parseInt(gEl.getAttribute('data-pidx'), 10);
                var pp = pickPtsList[pidx];
                if (!pp) return;
                var vis = gEl.querySelector('.pick-vis');
                var isPicked = curCorners.some(function (c) { return ck2(c.x, c.z) === pp.key; });
                gEl.addEventListener('mouseenter', function () {
                    if (vis && !isPicked) {
                        vis.setAttribute('r', '7.5');
                        vis.setAttribute('fill', pp.isAddCol || pp.isAddGrid ? '#99f6e4' : '#fee2e2');
                    }
                    if (!curCorners.length) return;
                    if (curPoly) {
                        var polyAll = curCorners.concat([pp]);
                        if (polyAll.length >= 3 && prevPoly) {
                            prevPoly.setAttribute('points', polyAll.map(function (c) { return (ox + xMap.map(c.x)).toFixed(1) + ',' + (oy + zMap.map(c.z)).toFixed(1); }).join(' '));
                            prevPoly.setAttribute('visibility', 'visible');
                            if (prevLine) prevLine.setAttribute('visibility', 'hidden');
                        } else if (prevLine) {
                            var lp = curCorners[curCorners.length - 1];
                            prevLine.setAttribute('x1', (ox + xMap.map(lp.x)).toFixed(1));
                            prevLine.setAttribute('y1', (oy + zMap.map(lp.z)).toFixed(1));
                            prevLine.setAttribute('x2', (ox + xMap.map(pp.x)).toFixed(1));
                            prevLine.setAttribute('y2', (oy + zMap.map(pp.z)).toFixed(1));
                            prevLine.setAttribute('visibility', 'visible');
                            if (prevPoly) prevPoly.setAttribute('visibility', 'hidden');
                        }
                        if (prevRect) prevRect.setAttribute('visibility', 'hidden');
                        if (prevText) prevText.setAttribute('visibility', 'hidden');
                        return;
                    }
                    var all = curCorners.concat([pp]);
                    var minX = Math.min.apply(null, all.map(function (c) { return c.x; }));
                    var maxX = Math.max.apply(null, all.map(function (c) { return c.x; }));
                    var minZ = Math.min.apply(null, all.map(function (c) { return c.z; }));
                    var maxZ = Math.max.apply(null, all.map(function (c) { return c.z; }));
                    var xA = ox + xMap.map(minX), xB = ox + xMap.map(maxX);
                    var yA = oy + zMap.map(minZ), yB = oy + zMap.map(maxZ);
                    if (maxX - minX >= 0.02 && maxZ - minZ >= 0.02) {
                        if (prevLine) prevLine.setAttribute('visibility', 'hidden');
                        if (prevPoly) prevPoly.setAttribute('visibility', 'hidden');
                        if (prevRect && prevText) {
                            var dxM = Math.abs(maxX - minX);
                            var dzM = Math.abs(maxZ - minZ);
                            prevRect.setAttribute('x', xA.toFixed(1));
                            prevRect.setAttribute('y', yA.toFixed(1));
                            prevRect.setAttribute('width', Math.max(4, xB - xA).toFixed(1));
                            prevRect.setAttribute('height', Math.max(4, yB - yA).toFixed(1));
                            prevRect.setAttribute('visibility', 'visible');
                            prevText.setAttribute('x', ((xA + xB) * 0.5).toFixed(1));
                            prevText.setAttribute('y', ((yA + yB) * 0.5 + 4).toFixed(1));
                            prevText.textContent = dxM.toFixed(dxM % 1 === 0 ? 0 : 2) + ' × ' + dzM.toFixed(dzM % 1 === 0 ? 0 : 2) + ' m';
                            prevText.setAttribute('visibility', 'visible');
                        }
                    } else if (maxX - minX >= 0.02 || maxZ - minZ >= 0.02) {
                        if (prevRect) prevRect.setAttribute('visibility', 'hidden');
                        if (prevPoly) prevPoly.setAttribute('visibility', 'hidden');
                        if (prevText) prevText.setAttribute('visibility', 'hidden');
                        if (prevLine) {
                            prevLine.setAttribute('x1', xA.toFixed(1));
                            prevLine.setAttribute('y1', yA.toFixed(1));
                            prevLine.setAttribute('x2', xB.toFixed(1));
                            prevLine.setAttribute('y2', yB.toFixed(1));
                            prevLine.setAttribute('visibility', 'visible');
                        }
                    }
                });
                gEl.addEventListener('mouseleave', function () {
                    if (vis && !isPicked) {
                        vis.setAttribute('r', vis.getAttribute('data-base-r') || '5');
                        vis.setAttribute('fill', vis.getAttribute('data-base-fill') || '#ffffff');
                    }
                    if (prevRect) prevRect.setAttribute('visibility', 'hidden');
                    if (prevPoly) prevPoly.setAttribute('visibility', 'hidden');
                    if (prevLine) prevLine.setAttribute('visibility', 'hidden');
                    if (prevText) prevText.setAttribute('visibility', 'hidden');
                });
                gEl.addEventListener('click', function () {
                    var pt = { key: pp.key, x: pp.x, z: pp.z, xLabel: pp.xLabel, zLabel: pp.zLabel, isAddCol: pp.isAddCol };
                    var cs = state.planPickOpening.corners;
                    if (state.planPickOpening.shapeMode === 'poly') {
                        if (cs.length >= 3 && ck2(cs[0].x, cs[0].z) === pt.key) {
                            finalizePickedOpening();
                            return;
                        }
                        if (cs.some(function (c) { return ck2(c.x, c.z) === pt.key; })) {
                            toast('Point already picked — click a new intersection or click C1 / Finish.');
                            return;
                        }
                        cs.push(pt);
                        renderSchematics();
                        return;
                    }
                    if (cs.some(function (c) { return ck2(c.x, c.z) === pt.key; })) {
                        toast('Select a different grid or additional column intersection.');
                        return;
                    }
                    cs.push(pt);
                    var minX = Math.min.apply(null, cs.map(function (c) { return c.x; }));
                    var maxX = Math.max.apply(null, cs.map(function (c) { return c.x; }));
                    var minZ = Math.min.apply(null, cs.map(function (c) { return c.z; }));
                    var maxZ = Math.max.apply(null, cs.map(function (c) { return c.z; }));
                    if (maxX - minX < 0.02 || maxZ - minZ < 0.02) {
                        renderSchematics();
                        return;
                    }
                    finalizePickedOpening();
                });
            });
        } else if (isVBMode) {
            var vbBanner = $('plan-pick-opening-banner');
            if (vbBanner) {
                vbBanner.style.display = 'block';
                vbBanner.style.background = '#f5f3ff';
                vbBanner.style.borderColor = '#c4b5fd';
                vbBanner.style.color = '#5b21b6';
                vbBanner.innerHTML = '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">' +
                    '<span><strong>Vertical Bracing Grid Mode:</strong> Click any <strong>X-bay bar</strong> (purple = braced, dashed grey = unbraced) or <strong>B#</strong> pill to toggle Braced X-Bays. Click any <strong>Z-Row</strong> badge on the left to toggle Vertical Bracing Z-Rows.</span>' +
                    '<button type="button" class="btn btn-sm btn-primary" id="btn-vb-mode-done" style="padding:2px 10px;">Done</button>' +
                '</div>';
                if ($('btn-vb-mode-done')) $('btn-vb-mode-done').onclick = function () { state.planVBraceMode = false; renderSchematics(); };
            }
            $('svg-plan').querySelectorAll('.plan-vb-cell').forEach(function (el) {
                el.onclick = function () {
                    var ck = el.getAttribute('data-ckey');
                    var map = ensureBracingCellMap(m);
                    if (map[ck]) delete map[ck];
                    else map[ck] = true;
                    syncBraceSummaryFromCellMap(m);
                    rebuild(true);
                };
            });
            $('svg-plan').querySelectorAll('.plan-vb-bay-all').forEach(function (el) {
                el.onclick = function () {
                    var bNum = parseInt(el.getAttribute('data-bay'), 10);
                    if (!isFinite(bNum)) return;
                    var map = ensureBracingCellMap(m);
                    var anyOn = m.zLabels.some(function (lbl) { return map[String(lbl).trim().toUpperCase() + ':' + bNum]; });
                    m.zLabels.forEach(function (lbl) {
                        var ck = String(lbl).trim().toUpperCase() + ':' + bNum;
                        if (anyOn) delete map[ck];
                        else map[ck] = true;
                    });
                    syncBraceSummaryFromCellMap(m);
                    rebuild(true);
                };
            });
            $('svg-plan').querySelectorAll('.plan-vb-zrow').forEach(function (el) {
                el.onclick = function () {
                    var zUp = String(el.getAttribute('data-zrow') || '').trim().toUpperCase();
                    var map = ensureBracingCellMap(m);
                    var nBays = Math.max(0, m.xCoords.length - 1);
                    var anyOn = false;
                    for (var bi = 1; bi <= nBays; bi++) { if (map[zUp + ':' + bi]) anyOn = true; }
                    for (var bi2 = 1; bi2 <= nBays; bi2++) {
                        if (anyOn) delete map[zUp + ':' + bi2];
                        else map[zUp + ':' + bi2] = true;
                    }
                    syncBraceSummaryFromCellMap(m);
                    rebuild(true);
                };
            });
        } else {
            $('svg-plan').querySelectorAll('.plan-col-dot').forEach(function (dot) {
                dot.onclick = function () {
                    var k = dot.getAttribute('data-col-key');
                    if (state.selectedPlanCols[k]) delete state.selectedPlanCols[k];
                    else state.selectedPlanCols[k] = true;
                    renderSchematics();
                };
            });
            $('svg-plan').querySelectorAll('.plan-add-col-dot').forEach(function (dot) {
                dot.onclick = function () {
                    var addId = dot.getAttribute('data-add-id');
                    if (addId) {
                        var sk = 'ADD:' + addId;
                        if (state.selectedPlanCols[sk]) delete state.selectedPlanCols[sk];
                        else { state.selectedPlanCols[sk] = true; state.planColPanelOpen = true; }
                        renderSchematics();
                        return;
                    }
                    var xr = dot.getAttribute('data-xref');
                    var zr = dot.getAttribute('data-zref');
                    var pair = dot.getAttribute('data-pair') || '';
                    var ag = ensureAddGrids();
                    var newId = 'ac_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
                    ag.cols.push({ id: newId, xRef: xr, zRef: zr, baseElev: '', topElev: '', connectBeams: false, enabled: true });
                    state.selectedPlanCols['ADD:' + newId] = true;
                    state.planColPanelOpen = true;
                    rebuild(true);
                    toast('Added Additional Column at ' + pair + ' — selected in Col Panel.');
                };
            });
        }
        renderPlanColHeightPanel();

        // Full-width Elevation Profile Schematic (Y) below Plan card
        var lvs = m.activeLevels;
        if (!lvs.length) { $('svg-elev').innerHTML = ''; return; }
        var eW = 1180, eH = 340, ePadY = 40;
        var colsM = m.columnsMeta || [];
        var minY = Math.min.apply(null, lvs.map(function (l) { return l.elevation; }).concat(colsM.map(function (c) { return c.baseY; })));
        var maxY = Math.max.apply(null, lvs.map(function (l) { return l.elevation; }).concat(colsM.map(function (c) { return c.topY; })));
        var sy = (eH - ePadY * 2) / Math.max(maxY - minY, 1);
        var eLeft = 180, eRight = 880;
        var eSvg = ['<svg width="100%" style="min-width:860px;display:block;font-family:monospace;" viewBox="0 0 ' + eW + ' ' + eH + '">'];
        m.xCoords.forEach(function (x, i) {
            var cx = eLeft + (x / Math.max(m.totalX, 1)) * (eRight - eLeft);
            var grp = colsM.filter(function (c) { return c.ix === i && !c.deleted; });
            if (grp.length > 0) {
                var cMin = Math.min.apply(null, grp.map(function (c) { return c.baseY; }));
                var cMax = Math.max.apply(null, grp.map(function (c) { return c.topY; }));
                var hasOv = grp.some(function (c) { return c.hasOverride; });
                eSvg.push('<line x1="' + cx.toFixed(1) + '" y1="' + (eH - ePadY - (cMax - minY) * sy).toFixed(1) + '" x2="' + cx.toFixed(1) + '" y2="' + (eH - ePadY - (cMin - minY) * sy).toFixed(1) + '" stroke="' + (hasOv ? '#d97706' : '#1d4ed8') + '" stroke-width="5"/>');
            }
            eSvg.push('<text x="' + cx.toFixed(1) + '" y="' + (eH - 14) + '" text-anchor="middle" font-size="11" font-weight="bold" fill="#1e3a8a">' + esc(m.xLabels[i]) + '</text>');
        });
        // Render Additional Columns in Elevation Profile (teal dashed/distinct vertical lines)
        (m.addColumnsMeta || []).forEach(function (ac) {
            var cxA = eLeft + (ac.x / Math.max(m.totalX, 1)) * (eRight - eLeft);
            eSvg.push('<line x1="' + cxA.toFixed(1) + '" y1="' + (eH - ePadY - (ac.topY - minY) * sy).toFixed(1) + '" x2="' + cxA.toFixed(1) + '" y2="' + (eH - ePadY - (ac.baseY - minY) * sy).toFixed(1) + '" stroke="#0d9488" stroke-width="4" stroke-dasharray="6 3"/>');
            eSvg.push('<text x="' + cxA.toFixed(1) + '" y="' + (eH - 28) + '" text-anchor="middle" font-size="9.5" font-weight="bold" fill="#0f766e">' + esc(ac.xLabel) + '</text>');
        });
        lvs.forEach(function (lv) {
            var yPx = eH - ePadY - (lv.elevation - minY) * sy;
            var isOth = lv.category === 'roof' && lv.roofType === 'other';
            var rx = SteelModelGen.parseRangeIndices ? SteelModelGen.parseRangeIndices(lv.xRange, m.xLabels) : { min: 0, max: m.xCoords.length - 1, valid: true };
            var rz = SteelModelGen.parseRangeIndices ? SteelModelGen.parseRangeIndices(lv.zRange, m.zLabels) : { min: 0, max: m.zCoords.length - 1, valid: true };
            var xStart = eLeft + (m.xCoords[rx.min] / Math.max(m.totalX, 1)) * (eRight - eLeft) - (rx.min === 0 ? 14 : 0);
            var xEnd = eLeft + (m.xCoords[rx.max] / Math.max(m.totalX, 1)) * (eRight - eLeft) + (rx.max === m.xCoords.length - 1 ? 10 : 0);
            var isPartialX = rx.valid && (rx.min > 0 || rx.max < m.xCoords.length - 1);
            var isPartialZ = rz.valid && (rz.min > 0 || rz.max < m.zCoords.length - 1);
            var rngTag = (isPartialX || isPartialZ)
                ? (' [' + (isPartialX ? (m.xLabels[rx.min] + '–' + m.xLabels[rx.max]) : 'All X') + ' / ' + (isPartialZ ? (m.zLabels[rz.min] + '–' + m.zLabels[rz.max]) : 'All Z') + ']')
                : '';
            eSvg.push('<line x1="' + xStart.toFixed(1) + '" y1="' + yPx.toFixed(1) + '" x2="' + xEnd.toFixed(1) + '" y2="' + yPx.toFixed(1) + '" stroke="' + (isOth ? '#7c3aed' : (lv.hasBeams ? '#d97706' : '#ef4444')) + '" stroke-width="3.5"/>');
            eSvg.push('<text x="' + (eLeft - 24) + '" y="' + (yPx + 4).toFixed(1) + '" text-anchor="end" font-size="12" font-weight="bold" fill="#0f172a">' + lv.elevation + ' m</text>');
            eSvg.push('<text x="' + (eRight + 24) + '" y="' + (yPx + 4).toFixed(1) + '" font-size="12" fill="#334155">' + esc(lv.name) + (isOth ? ' [Other]' : '') + esc(rngTag) + '</text>');
        });
        eSvg.push('</svg>');
        $('svg-elev').innerHTML = eSvg.join('');
    }

    function updateUptCalc() {
        var kind = $('upt-kind').value;
        var d = Number($('upt-d').value), bf = Number($('upt-bf').value), tf = Number($('upt-tf').value), tw = Number($('upt-tw').value);
        var nm = $('upt-name').value;
        var p = kind === 'box' ? SteelSections.calcBuiltUpBox(d, bf, tf, tw, nm) : SteelSections.calcBuiltUpI(d, bf, tf, tw, nm);
        if (!p) { $('upt-calc-result').innerHTML = '<span style="color:#b91c1c;">Enter valid positive dimensions (2×TF &lt; D).</span>'; return; }
        window._curUpt = p;
        $('upt-calc-result').innerHTML =
            '<table class="data-table"><thead><tr><th>Profile</th><th class="num">AX (m²)</th><th class="num">IZ (m⁴)</th><th class="num">IY (m⁴)</th><th class="num">IX (m⁴)</th><th class="num">AY (m²)</th><th class="num">AZ (m²)</th><th class="num">Wt (kg/m)</th></tr></thead>' +
            '<tbody><tr><td><strong>' + esc(p.name) + '</strong></td>' +
            '<td class="num">' + p.ax.toFixed(6) + '</td><td class="num">' + p.iz.toExponential(4) + '</td><td class="num">' + p.iy.toExponential(4) + '</td>' +
            '<td class="num">' + p.ix.toExponential(4) + '</td><td class="num">' + p.ayWebClear.toFixed(6) + '</td><td class="num">' + p.az.toFixed(6) + '</td><td class="num"><b>' + p.wtKgM.toFixed(2) + '</b></td></tr></tbody></table>';
    }

    function renderRolledCatalog() {
        var tb = document.querySelector('#rolled-catalog-table tbody');
        var rows = [];
        Object.keys(SteelSections.ROLLED_CATALOG).forEach(function (cat) {
            SteelSections.ROLLED_CATALOG[cat].forEach(function (s) {
                rows.push('<tr><td><span class="tag tag-blue">' + cat + '</span></td><td><b>' + esc(s.label) + '</b></td><td><code>' + esc(s.staad) + '</code></td><td>' + s.db + '</td><td class="num">' + s.d + '</td><td class="num">' + s.bf + '</td><td class="num">' + s.wt.toFixed(1) + '</td></tr>');
            });
        });
        tb.innerHTML = rows.join('');
    }

    function buildRolledSelectHtml(sk, sc) {
        var isBracing = (sk === 'bracingVert' || sk === 'bracingHoriz');
        var isPurlin = (sk === 'purlin');
        var groups = SteelSections.ROLLED_GROUPS
            ? (isPurlin
                ? SteelSections.ROLLED_GROUPS.bracings.concat(SteelSections.ROLLED_GROUPS.beams)
                : (isBracing ? SteelSections.ROLLED_GROUPS.bracings : SteelSections.ROLLED_GROUPS.beams))
            : [];
        var cur = String(sc.staad || '').trim();
        var found = false;
        var parts = ['<select data-sk="' + sk + '" data-f="rolledPick" style="min-width:195px;">'];
        groups.forEach(function (g) {
            parts.push('<optgroup label="' + esc(g.group) + '">');
            g.items.forEach(function (it) {
                var sel = (it.staad.toUpperCase() === cur.toUpperCase());
                if (sel) found = true;
                parts.push('<option value="' + esc(it.staad) + '"' + (sel ? ' selected' : '') + '>' + esc(it.label) + ' — ' + it.wt.toFixed(1) + ' kg/m</option>');
            });
            parts.push('</optgroup>');
        });
        if (!found && cur) {
            parts.push('<option value="' + esc(cur) + '" selected>' + esc(cur) + ' (custom)</option>');
        }
        parts.push('</select>');
        return parts.join('');
    }

    function findRolledByStaad(staadStr) {
        var key = String(staadStr || '').trim().toUpperCase();
        var all = [];
        if (SteelSections.ROLLED_GROUPS) {
            SteelSections.ROLLED_GROUPS.beams.forEach(function (g) { all = all.concat(g.items); });
            SteelSections.ROLLED_GROUPS.bracings.forEach(function (g) { all = all.concat(g.items); });
        }
        return all.find(function (it) { return it.staad.toUpperCase() === key; }) || null;
    }

    function renderSectionAssignTable() {
        if (!state.project.sections.columnUpper) {
            state.project.sections.columnUpper = { mode: 'upt', uptTable: 4, name: 'COL600X400', dMm: 600, bfMm: 400, tfMm: 20, twMm: 14, beta: 90, fyld: 33000, staad: 'UPTABLE 4 COL600X4002014' };
        }
        if (!state.project.sections.purlin) {
            state.project.sections.purlin = { mode: 'rolled', name: 'ISMC 150', dMm: 150, bfMm: 75, tfMm: 9.0, twMm: 5.4, beta: 0, fyld: 25000, db: 'INDIAN', staad: 'TABLE ST ISMC150' };
        }
        var roles = [
            ['column', 'Main Columns (Lower)'], ['columnUpper', 'Upper Column (Stepped)'], ['mainBeamX', 'Main Beams (X)'], ['mainBeamZ', 'Main Beams (Z)'],
            ['secBeam', 'Secondary Beams'], ['bracingVert', 'Vertical Bracings'], ['bracingHoriz', 'Horizontal Plan Bracings'],
            ['purlin', 'Roof Purlins (Truss)']
        ];
        var tb = document.querySelector('#sec-assign-table tbody');
        tb.innerHTML = roles.map(function (r) {
            var sc = state.project.sections[r[0]];
            var isUpt = (sc.mode === 'upt' || sc.mode === 'upt_box');
            var nameCell = isUpt
                ? '<input type="text" data-sk="' + r[0] + '" data-f="name" value="' + esc(sc.name || '') + '">'
                : buildRolledSelectHtml(r[0], sc);
            return '<tr><td><b>' + r[1] + '</b></td>' +
                '<td><select data-sk="' + r[0] + '" data-f="mode"><option value="upt"' + (sc.mode === 'upt' ? ' selected' : '') + '>UPT I-Sec</option><option value="upt_box"' + (sc.mode === 'upt_box' ? ' selected' : '') + '>UPT Box</option><option value="rolled"' + (sc.mode === 'rolled' ? ' selected' : '') + '>Rolled</option></select></td>' +
                '<td>' + nameCell + '</td>' +
                '<td><input type="number" data-sk="' + r[0] + '" data-f="dMm" value="' + (sc.dMm || 0) + '"></td>' +
                '<td><input type="number" data-sk="' + r[0] + '" data-f="bfMm" value="' + (sc.bfMm || 0) + '"></td>' +
                '<td><input type="number" data-sk="' + r[0] + '" data-f="tfMm" value="' + (sc.tfMm || 0) + '"></td>' +
                '<td><input type="number" data-sk="' + r[0] + '" data-f="twMm" value="' + (sc.twMm || 0) + '"></td>' +
                '<td><input type="number" data-sk="' + r[0] + '" data-f="beta" value="' + (sc.beta || 0) + '"></td>' +
                '<td><input type="number" step="1000" data-sk="' + r[0] + '" data-f="fyld" value="' + (sc.fyld || 25000) + '"></td></tr>';
        }).join('');
        tb.querySelectorAll('input,select').forEach(function (el) {
            var sk = el.getAttribute('data-sk'), f = el.getAttribute('data-f');
            el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', function () {
                var sc = state.project.sections[sk];
                if (f === 'mode') {
                    sc.mode = el.value;
                    if (sc.mode === 'rolled' && !findRolledByStaad(sc.staad)) {
                        var isBr = (sk === 'bracingVert' || sk === 'bracingHoriz' || sk === 'purlin');
                        var defItem = isBr ? SteelSections.ROLLED_GROUPS.bracings[0].items[9] : SteelSections.ROLLED_GROUPS.beams[0].items[9];
                        if (defItem) {
                            sc.staad = defItem.staad; sc.name = defItem.label; sc.db = defItem.db;
                            sc.dMm = defItem.d; sc.bfMm = defItem.bf; sc.tfMm = defItem.tf; sc.twMm = defItem.tw;
                        }
                    }
                    renderSectionAssignTable();
                } else if (f === 'rolledPick') {
                    var picked = findRolledByStaad(el.value);
                    sc.staad = el.value;
                    if (picked) {
                        sc.name = picked.label; sc.db = picked.db;
                        sc.dMm = picked.d; sc.bfMm = picked.bf; sc.tfMm = picked.tf; sc.twMm = picked.tw;
                    }
                    renderSectionAssignTable();
                } else if (['dMm', 'bfMm', 'tfMm', 'twMm', 'beta', 'fyld'].indexOf(f) !== -1) {
                    sc[f] = Number(el.value) || 0;
                } else {
                    sc[f] = el.value;
                }
                rebuild(true);
            });
        });
    }

    function renderLoadPanes() {
        var m = state.model || SteelModelGen.build(state.project);
        var c = m.calcs;
        var ld = state.project.loads;

        // 1. Dead Loads (Separate Editable Floor DL + Roof DL) & Cladding (with Level Zone selector!)
        var dl = ld.dead;
        var cl = ld.cladding;
        var cz = m.claddingZone || { enabled: false, levelLoads: [], memberCount: 0, totalH: 0 };
        var lvOptsFrom = m.activeLevels.map(function (lv) {
            return '<option value="' + esc(lv.id) + '"' + (lv.id === cz.fromLevelId ? ' selected' : '') + '>' + esc(lv.name) + ' (' + lv.elevation + ' m)</option>';
        }).join('');
        var lvOptsTo = m.activeLevels.map(function (lv) {
            return '<option value="' + esc(lv.id) + '"' + (lv.id === cz.toLevelId ? ' selected' : '') + '>' + esc(lv.name) + ' (' + lv.elevation + ' m)</option>';
        }).join('');

        $('lpane-dl').innerHTML =
            '<div class="grid-2">' +
                '<div class="card"><div class="card-header"><h3>Dead Load of Floor (Editable)</h3><span class="tag tag-green">' + c.dead.floorTotalTM2.toFixed(4) + ' T/m² (' + (c.dead.floorTotalTM2 * 9.81).toFixed(2) + ' kN/m²)</span></div>' +
                '<div class="card-body" style="padding:0;"><table class="data-table"><thead><tr><th>Floor Layer</th><th style="width:95px;">Thk (mm)</th><th style="width:95px;">Dens (T/m³)</th><th class="num" style="width:105px;">Load (T/m²)</th></tr></thead><tbody>' +
                    '<tr><td>Concrete Slab</td><td><input type="number" step="5" id="dl-fl-cthk" value="' + (dl.floorConcThk || 0) + '"></td><td><input type="number" step="0.05" id="dl-fl-cdens" value="' + (dl.floorConcDens || 2.5) + '"></td><td class="num">' + (((Number(dl.floorConcThk) || 0) / 1000) * (Number(dl.floorConcDens) || 2.5)).toFixed(4) + '</td></tr>' +
                    '<tr><td>Floor Finishing</td><td><input type="number" step="5" id="dl-fl-fthk" value="' + (dl.floorFinThk || 0) + '"></td><td><input type="number" step="0.05" id="dl-fl-fdens" value="' + (dl.floorFinDens || 2.4) + '"></td><td class="num">' + (((Number(dl.floorFinThk) || 0) / 1000) * (Number(dl.floorFinDens) || 2.4)).toFixed(4) + '</td></tr>' +
                    '<tr><td>Misc / Services DL (T/m²)</td><td colspan="2"><input type="number" step="0.01" id="dl-fl-misc" value="' + (dl.floorMiscTM2 || 0) + '"></td><td class="num">' + (Number(dl.floorMiscTM2) || 0).toFixed(4) + '</td></tr>' +
                    '<tr style="background:#ecfdf5;"><td colspan="3"><b>TOTAL FLOOR DEAD LOAD</b></td><td class="num"><b>' + c.dead.floorTotalTM2.toFixed(4) + '</b></td></tr>' +
                    '<tr><td>Grating Load (T/m²)</td><td colspan="2"><input type="number" step="0.01" id="dl-grat" value="' + (dl.gratingTM2 || 0) + '"></td><td class="num">' + c.dead.gratingTM2.toFixed(4) + '</td></tr>' +
                '</tbody></table></div></div>' +

                '<div class="card"><div class="card-header"><h3>Dead Load of Roof (Editable)</h3><span class="tag tag-amber">' + c.dead.roofTotalTM2.toFixed(4) + ' T/m² (' + (c.dead.roofTotalTM2 * 9.81).toFixed(2) + ' kN/m²)</span></div>' +
                '<div class="card-body" style="padding:0;"><table class="data-table"><thead><tr><th>Roof Layer</th><th style="width:95px;">Thk (mm)</th><th style="width:95px;">Dens (T/m³)</th><th class="num" style="width:105px;">Load (T/m²)</th></tr></thead><tbody>' +
                    '<tr><td>Concrete Slab</td><td><input type="number" step="5" id="dl-rf-cthk" value="' + (dl.roofConcThk || 0) + '"></td><td><input type="number" step="0.05" id="dl-rf-cdens" value="' + (dl.roofConcDens || 2.5) + '"></td><td class="num">' + c.dead.roofRows[0].loadTM2.toFixed(4) + '</td></tr>' +
                    '<tr><td>Concrete inside Deck Trough</td><td><input type="number" step="5" id="dl-rf-trthk" value="' + (dl.roofTroughThk || 0) + '"></td><td class="num">' + (dl.roofConcDens || 2.5) + '</td><td class="num">' + c.dead.roofRows[1].loadTM2.toFixed(4) + '</td></tr>' +
                    '<tr><td>Waterproofing Membrane</td><td><input type="number" step="0.5" id="dl-rf-wpthk" value="' + (dl.roofWpThk || 0) + '"></td><td><input type="number" step="0.001" id="dl-rf-wpdens" value="' + (dl.roofWpDens || 0.0014) + '"></td><td class="num">' + c.dead.roofRows[2].loadTM2.toFixed(4) + '</td></tr>' +
                    '<tr><td>Screed (avg thickness)</td><td><input type="number" step="5" id="dl-rf-scthk" value="' + (dl.roofScreedThk || 0) + '"></td><td><input type="number" step="0.05" id="dl-rf-scdens" value="' + (dl.roofScreedDens || 2.5) + '"></td><td class="num">' + c.dead.roofRows[3].loadTM2.toFixed(4) + '</td></tr>' +
                    '<tr><td>Cement Plaster</td><td><input type="number" step="5" id="dl-rf-plthk" value="' + (dl.roofPlasterThk || 0) + '"></td><td><input type="number" step="0.05" id="dl-rf-pldens" value="' + (dl.roofPlasterDens || 2.1) + '"></td><td class="num">' + c.dead.roofRows[4].loadTM2.toFixed(4) + '</td></tr>' +
                    '<tr><td>Cement Sand Mortar</td><td><input type="number" step="5" id="dl-rf-mothk" value="' + (dl.roofMortarThk || 0) + '"></td><td><input type="number" step="0.05" id="dl-rf-modens" value="' + (dl.roofMortarDens || 2.1) + '"></td><td class="num">' + c.dead.roofRows[5].loadTM2.toFixed(4) + '</td></tr>' +
                    '<tr><td>Precast Concrete Tiles</td><td><input type="number" step="5" id="dl-rf-tithk" value="' + (dl.roofTileThk || 0) + '"></td><td><input type="number" step="0.05" id="dl-rf-tidens" value="' + (dl.roofTileDens || 2.4) + '"></td><td class="num">' + c.dead.roofRows[6].loadTM2.toFixed(4) + '</td></tr>' +
                    '<tr><td>Metal Deck Sheet (T/m²)</td><td colspan="2"><input type="number" step="0.005" id="dl-rf-deck" value="' + (dl.roofDeckSheetTM2 || 0) + '"></td><td class="num">' + (Number(dl.roofDeckSheetTM2) || 0).toFixed(4) + '</td></tr>' +
                    '<tr><td>Misc / Services DL (T/m²)</td><td colspan="2"><input type="number" step="0.01" id="dl-rf-misc" value="' + (dl.roofMiscTM2 || 0) + '"></td><td class="num">' + (Number(dl.roofMiscTM2) || 0).toFixed(4) + '</td></tr>' +
                    '<tr style="background:#fef3c7;"><td colspan="3"><b>TOTAL ROOF DEAD LOAD</b></td><td class="num"><b>' + c.dead.roofTotalTM2.toFixed(4) + '</b></td></tr>' +
                    '<tr><td>Parapet Wall (Thk mm / H m / Dens)</td><td><input type="number" step="5" id="dl-pp-thk" value="' + (dl.parapetThkMm || 0) + '"></td><td><input type="number" step="0.1" id="dl-pp-h" value="' + (dl.parapetH || 0) + '"></td><td class="num">' + c.dead.parapetTM.toFixed(3) + ' T/m</td></tr>' +
                '</tbody></table></div></div>' +
            '</div>' +

            '<div class="card"><div class="card-header"><h3>External Cladding Load &amp; Active Zone</h3>' +
                '<div class="btn-group">' +
                    '<label style="font-size:12px;"><input type="checkbox" id="cl-en"' + (cl.enabled !== false ? ' checked' : '') + '> Apply in .STD</label>' +
                    '<span class="tag tag-blue">' + c.cladding.totalKgM2.toFixed(2) + ' kg/m² (' + c.cladding.totalTM2.toFixed(4) + ' T/m²)</span>' +
                    '<span class="tag tag-green">Zone H = ' + cz.totalH.toFixed(2) + ' m · ' + cz.memberCount + ' perimeter beam(s)</span>' +
                '</div></div>' +
                '<div class="card-body">' +
                    '<div class="grid-4" style="margin-bottom:10px;padding:8px 10px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;">' +
                        '<div class="field"><label>Cladding From Level</label><select id="cl-from-lv">' + lvOptsFrom + '</select></div>' +
                        '<div class="field"><label>Cladding To Level</label><select id="cl-to-lv">' + lvOptsTo + '</select></div>' +
                        '<div class="field"><label>Runner Sp. (m)</label><input type="number" step="0.05" id="cl-rsp" value="' + cl.runnerSpacing + '"></div>' +
                        '<div class="field"><label>Post / Beam Sp. (m)</label><input type="number" step="0.1" id="cl-psp" value="' + cl.postSpacing + '"></div>' +
                    '</div>' +
                    '<div class="grid-4" style="margin-bottom:10px;">' +
                        '<div class="field"><label>Sheet (kg/m²)</label><input type="number" id="cl-sheet" value="' + cl.sheetKgM2 + '"></div>' +
                        '<div class="field"><label>Fittings (kg/m²)</label><input type="number" id="cl-fit" value="' + cl.fittingsKgM2 + '"></div>' +
                        '<div class="field"><label>Runner Wt (kg/m)</label><input type="number" step="0.1" id="cl-rwt" value="' + cl.runnerKgM + '"></div>' +
                        '<div class="field"><label>Post Wt (kg/m)</label><input type="number" step="0.1" id="cl-pwt" value="' + cl.postKgM + '"></div>' +
                        '<div class="field"><label>Support Beam Wt (kg/m)</label><input type="number" step="0.1" id="cl-bwt" value="' + cl.supportBeamKgM + '"></div>' +
                        '<div class="field"><label>Support Beam Sp. (m)</label><input type="number" step="0.1" id="cl-bsp" value="' + cl.supportBeamSpacing + '"></div>' +
                        '<div class="field"><label>Ref Clad Height (m)</label><input type="number" step="0.1" id="cl-h" value="' + cl.claddingHeight + '"></div>' +
                        '<div class="field"><label>Eccentricity (m)</label><input type="number" step="0.05" id="cl-ecc" value="' + cl.eccentricity + '"></div>' +
                    '</div>' +
                    (cz.levelLoads && cz.levelLoads.length
                        ? '<table class="data-table"><thead><tr><th>Level in Cladding Zone</th><th class="num">Elev (m)</th><th class="num">Tributary H (m)</th><th class="num">Perimeter Beams</th><th class="num">Applied UDL (T/m)</th><th class="num">Applied UDL (kN/m)</th></tr></thead><tbody>' +
                            cz.levelLoads.map(function (z) {
                                return '<tr><td><b>' + esc(z.levelName) + '</b></td><td class="num">' + z.elev.toFixed(3) + '</td><td class="num">' + z.hTrib.toFixed(3) + '</td><td class="num">' + z.memberIds.length + '</td><td class="num"><b>-' + z.udlTM.toFixed(4) + '</b></td><td class="num">-' + z.udlKNM.toFixed(3) + '</td></tr>';
                            }).join('') + '</tbody></table>'
                        : '<div style="font-size:12px;color:#64748b;padding:6px 0;">No cladding member load emitted (disabled or selected zone has no perimeter beams).</div>') +
                '</div></div>';

        [
            ['dl-fl-cthk', 'floorConcThk'], ['dl-fl-cdens', 'floorConcDens'], ['dl-fl-fthk', 'floorFinThk'], ['dl-fl-fdens', 'floorFinDens'],
            ['dl-fl-misc', 'floorMiscTM2'], ['dl-grat', 'gratingTM2'],
            ['dl-rf-cthk', 'roofConcThk'], ['dl-rf-cdens', 'roofConcDens'], ['dl-rf-trthk', 'roofTroughThk'],
            ['dl-rf-wpthk', 'roofWpThk'], ['dl-rf-wpdens', 'roofWpDens'], ['dl-rf-scthk', 'roofScreedThk'], ['dl-rf-scdens', 'roofScreedDens'],
            ['dl-rf-plthk', 'roofPlasterThk'], ['dl-rf-pldens', 'roofPlasterDens'], ['dl-rf-mothk', 'roofMortarThk'], ['dl-rf-modens', 'roofMortarDens'],
            ['dl-rf-tithk', 'roofTileThk'], ['dl-rf-tidens', 'roofTileDens'], ['dl-rf-deck', 'roofDeckSheetTM2'], ['dl-rf-misc', 'roofMiscTM2'],
            ['dl-pp-thk', 'parapetThkMm'], ['dl-pp-h', 'parapetH']
        ].forEach(function (pair) {
            $(pair[0]).onchange = function (e) { ld.dead[pair[1]] = Number(e.target.value) || 0; rebuild(false); renderLoadPanes(); };
        });
        $('cl-en').onchange = function (e) { cl.enabled = e.target.checked; rebuild(false); renderLoadPanes(); };
        $('cl-from-lv').onchange = function (e) { cl.fromLevelId = e.target.value; rebuild(false); renderLoadPanes(); };
        $('cl-to-lv').onchange = function (e) { cl.toLevelId = e.target.value; rebuild(false); renderLoadPanes(); };
        [
            ['cl-sheet', 'sheetKgM2'], ['cl-fit', 'fittingsKgM2'], ['cl-rwt', 'runnerKgM'], ['cl-rsp', 'runnerSpacing'],
            ['cl-pwt', 'postKgM'], ['cl-psp', 'postSpacing'], ['cl-bwt', 'supportBeamKgM'], ['cl-bsp', 'supportBeamSpacing'],
            ['cl-h', 'claddingHeight'], ['cl-ecc', 'eccentricity']
        ].forEach(function (pair) {
            $(pair[0]).onchange = function (e) { cl[pair[1]] = Number(e.target.value) || 0; rebuild(false); renderLoadPanes(); };
        });

        // 2. Live & Monorail
        $('lpane-ll').innerHTML =
            '<div class="card"><div class="card-header"><h3>Floor / Roof / Platform Live Loads (T/m²)</h3></div><div class="card-body"><div class="grid-3">' +
                '<div class="field"><label>Roof Live Load (T/m²)</label><input type="number" step="0.05" id="ll-rf" value="' + ld.live.roofTM2 + '"></div>' +
                '<div class="field"><label>Floor Live Load (T/m²)</label><input type="number" step="0.05" id="ll-fl" value="' + ld.live.floorTM2 + '"></div>' +
                '<div class="field"><label>Platform / Grating LL (T/m²)</label><input type="number" step="0.05" id="ll-pl" value="' + ld.live.platformTM2 + '"></div>' +
            '</div></div></div>' +
            '<div class="card"><div class="card-header"><h3>Monorail Hoist Loads (Capacity × (1 + Impact%))</h3><button class="btn btn-sm btn-primary" id="btn-add-mono">+ Add Monorail</button></div>' +
            '<div class="card-body" style="padding:0;"><table class="data-table"><thead><tr><th>Monorail Description</th><th>Level</th><th class="num">Capacity (MT)</th><th class="num">Impact (%)</th><th class="num">Load (MT)</th><th class="num">Load (kN)</th></tr></thead><tbody>' +
            c.monorails.map(function (r) { return '<tr><td><b>' + esc(r.name) + '</b></td><td>' + esc(r.levelName) + '</td><td class="num">' + r.capacityT + '</td><td class="num">' + r.impactPct + '%</td><td class="num"><b>' + r.loadT.toFixed(2) + '</b></td><td class="num">' + r.loadKN.toFixed(2) + '</td></tr>'; }).join('') +
            '</tbody></table></div></div>';
        [['ll-rf', 'roofTM2'], ['ll-fl', 'floorTM2'], ['ll-pl', 'platformTM2']].forEach(function (pair) {
            $(pair[0]).onchange = function (e) { ld.live[pair[1]] = Number(e.target.value) || 0; rebuild(); renderLoadPanes(); };
        });
        $('btn-add-mono').onclick = function () {
            ld.monorails.push({ name: 'Monorail #' + (ld.monorails.length + 1), levelName: 'Main Roof', capacityT: 5, impactPct: 25 });
            rebuild(); renderLoadPanes();
        };

        // 3. EOT Crane
        var cr = ld.crane;
        $('lpane-crane').innerHTML =
            '<div class="card"><div class="card-header"><h3>EOT Crane Wheel &amp; Surge Load Calculator</h3><label><input type="checkbox" id="cr-en"' + (cr.enabled ? ' checked' : '') + '> Include Crane Load</label></div><div class="card-body">' +
            '<div class="grid-4" style="margin-bottom:12px;">' +
                '<div class="field"><label>Bridge Wt Wcb (T)</label><input type="number" step="0.5" id="cr-wcb" value="' + cr.craneWtT + '"></div>' +
                '<div class="field"><label>Crab Wt Wct (T)</label><input type="number" step="0.5" id="cr-wct" value="' + cr.crabWtT + '"></div>' +
                '<div class="field"><label>Lifted Load Wc (T)</label><input type="number" step="0.5" id="cr-wc" value="' + cr.liftedLoadT + '"></div>' +
                '<div class="field"><label>Crane Span Lc (m)</label><input type="number" step="0.1" id="cr-lc" value="' + cr.spanLc + '"></div>' +
                '<div class="field"><label>Min Hook Dist "a" (m)</label><input type="number" step="0.1" id="cr-a" value="' + cr.distA + '"></div>' +
                '<div class="field"><label>Wheels / Side (N)</label><input type="number" id="cr-n" value="' + cr.wheelsPerSide + '"></div>' +
                '<div class="field"><label>Wheel Spacing (m)</label><input type="number" step="0.1" id="cr-ws" value="' + cr.wheelSpacing + '"></div>' +
                '<div class="field"><label>Impact Factor</label><input type="number" step="0.05" id="cr-imp" value="' + cr.impactFactor + '"></div>' +
            '</div>' +
            '<table class="data-table"><thead><tr><th>Code</th><th>Component</th><th>Formula</th><th class="num">Wheel Load (T)</th></tr></thead><tbody>' +
            c.crane.items.map(function (it) { return '<tr><td><span class="tag tag-amber">' + esc(it.code) + '</span></td><td>' + esc(it.desc) + '</td><td><code>' + esc(it.formula) + '</code></td><td class="num"><b>' + it.valT.toFixed(2) + '</b></td></tr>'; }).join('') +
            '<tr style="background:#eff6ff;"><td colspan="3"><b>Max Combined Wheel Load (Near Rail / Far Rail)</b></td><td class="num"><b>' + c.crane.maxWheelNearT.toFixed(2) + ' / ' + c.crane.maxWheelFarT.toFixed(2) + ' T</b></td></tr></tbody></table></div></div>';
        $('cr-en').onchange = function (e) { cr.enabled = e.target.checked; rebuild(); renderLoadPanes(); };
        [['cr-wcb', 'craneWtT'], ['cr-wct', 'crabWtT'], ['cr-wc', 'liftedLoadT'], ['cr-lc', 'spanLc'], ['cr-a', 'distA'], ['cr-n', 'wheelsPerSide'], ['cr-ws', 'wheelSpacing'], ['cr-imp', 'impactFactor']].forEach(function (pair) {
            $(pair[0]).onchange = function (e) { cr[pair[1]] = Number(e.target.value) || 0; rebuild(); renderLoadPanes(); };
        });

        // 4. Wind (IS 875 Part 3:2015)
        var w = ld.wind, wc = c.wind;
        $('lpane-wind').innerHTML =
            '<div class="card"><div class="card-header"><h3>Wind Load — IS 875 (Part 3):2015 &amp; Dynamic Effect Check</h3><span class="tag ' + (wc.dynamicRequired ? 'tag-red' : 'tag-green') + '">' + (wc.dynamicRequired ? 'Dynamic Wind Required' : 'Static OK') + '</span></div><div class="card-body">' +
            '<div class="grid-4" style="margin-bottom:12px;">' +
                '<div class="field"><label>Basic Wind Speed Vb (m/s)</label><input type="number" id="w-vb" value="' + w.vb + '"></div>' +
                '<div class="field"><label>k1 (Risk Coeff.)</label><input type="number" step="0.01" id="w-k1" value="' + w.k1 + '"></div>' +
                '<div class="field"><label>k2 (Terrain/Height)</label><input type="number" step="0.01" id="w-k2" value="' + w.k2 + '"></div>' +
                '<div class="field"><label>k3 (Topography)</label><input type="number" step="0.01" id="w-k3" value="' + w.k3 + '"></div>' +
                '<div class="field"><label>k4 (Cyclonic)</label><input type="number" step="0.01" id="w-k4" value="' + w.k4 + '"></div>' +
                '<div class="field"><label>Kd / Ka / Kc</label><input type="text" disabled value="' + w.kd + ' / ' + w.ka + ' / ' + w.kc + '"></div>' +
                '<div class="field"><label>Internal Pressure ±Cpi</label><input type="number" step="0.1" id="w-cpi" value="' + w.cpi + '"></div>' +
            '</div>' +
            '<table class="data-table"><thead><tr><th>Parameter</th><th class="num">Value</th><th>Notes</th></tr></thead><tbody>' +
                '<tr><td>Design Wind Speed Vz</td><td class="num"><b>' + wc.vz + ' m/s</b></td><td>Vb × k1 × k2 × k3 × k4</td></tr>' +
                '<tr><td>Wind Pressure Pz</td><td class="num"><b>' + wc.pzKN + ' kN/m² (' + wc.pzT + ' T/m²)</b></td><td>0.6 × Vz²</td></tr>' +
                '<tr><td>Design Pressure Pd</td><td class="num"><b>' + wc.pdKN + ' kN/m² (' + wc.pdT + ' T/m²)</b></td><td>max(0.7 Pz, Pz·Kd·Ka·Kc)</td></tr>' +
                '<tr><td>h/b Ratio (X / Z)</td><td class="num">' + wc.hbX + ' / ' + wc.hbZ + '</td><td>Dynamic trigger if &gt; 5.0</td></tr>' +
                '<tr><td>Natural Period Ta / Freq fa</td><td class="num"><b>' + wc.ta + ' s / ' + wc.fa + ' Hz</b></td><td>' + esc(wc.note) + '</td></tr>' +
            '</tbody></table></div></div>';
        [['w-vb', 'vb'], ['w-k1', 'k1'], ['w-k2', 'k2'], ['w-k3', 'k3'], ['w-k4', 'k4'], ['w-cpi', 'cpi']].forEach(function (pair) {
            $(pair[0]).onchange = function (e) { w[pair[1]] = Number(e.target.value) || 0; rebuild(); renderLoadPanes(); };
        });

        // 5. Seismic (IS 1893:2016)
        var s = ld.seismic, sc = c.seismic;
        $('lpane-seis').innerHTML =
            '<div class="card"><div class="card-header"><h3>Seismic Load — IS 1893 (Part 1:2016 &amp; Part 4:2005, Steel Frame)</h3><span class="tag tag-blue">Ta = ' + sc.ta + ' s · Sa/g = ' + sc.sag + '</span></div><div class="card-body">' +
            '<div class="grid-4" style="margin-bottom:12px;">' +
                '<div class="field"><label>Zone Factor Z</label><select id="s-z"><option value="0.10"' + (s.zoneFactor == 0.10 ? ' selected' : '') + '>Zone II (0.10)</option><option value="0.16"' + (s.zoneFactor == 0.16 ? ' selected' : '') + '>Zone III (0.16)</option><option value="0.24"' + (s.zoneFactor == 0.24 ? ' selected' : '') + '>Zone IV (0.24)</option><option value="0.36"' + (s.zoneFactor == 0.36 ? ' selected' : '') + '>Zone V (0.36)</option></select></div>' +
                '<div class="field"><label>Importance Factor I</label><input type="number" step="0.1" id="s-i" value="' + s.importance + '"></div>' +
                '<div class="field"><label>Response Red. R (X / Z)</label><input type="number" step="0.5" id="s-r" value="' + s.rx + '"></div>' +
                '<div class="field"><label>Soil Type</label><select id="s-soil"><option value="rock"' + (s.soilType === 'rock' ? ' selected' : '') + '>Hard / Rock</option><option value="medium"' + (s.soilType === 'medium' ? ' selected' : '') + '>Medium</option><option value="soft"' + (s.soilType === 'soft' ? ' selected' : '') + '>Soft</option></select></div>' +
                '<div class="field"><label>Damping (%)</label><input type="number" id="s-damp" value="' + s.dampingPct + '"></div>' +
                '<div class="field"><label>Seismic Weight W (T)</label><input type="number" id="s-w" value="' + s.seismicWeightT + '"></div>' +
                '<div class="field"><label>STAAD VBx (T)</label><input type="number" id="s-vbx" value="' + s.staadVbxT + '"></div>' +
                '<div class="field"><label>STAAD VBz (T)</label><input type="number" id="s-vbz" value="' + s.staadVbzT + '"></div>' +
            '</div>' +
            '<table class="data-table"><thead><tr><th>Direction</th><th class="num">Ah</th><th class="num">Req Base Shear (T)</th><th class="num">Enhancement Factor</th></tr></thead><tbody>' +
                '<tr><td>X (Longitudinal)</td><td class="num">' + sc.ahX + '</td><td class="num"><b>' + sc.vbxReqT + '</b></td><td class="num"><b>' + sc.enhX + '</b></td></tr>' +
                '<tr><td>Z (Transverse)</td><td class="num">' + sc.ahZ + '</td><td class="num"><b>' + sc.vbzReqT + '</b></td><td class="num"><b>' + sc.enhZ + '</b></td></tr>' +
                '<tr><td>Y (Vertical, 2/3)</td><td class="num">' + sc.ahY + '</td><td class="num"><b>' + sc.vbyReqT + '</b></td><td class="num"><b>' + sc.enhY + '</b></td></tr>' +
            '</tbody></table></div></div>';
        [['s-z', 'zoneFactor'], ['s-i', 'importance'], ['s-damp', 'dampingPct'], ['s-w', 'seismicWeightT'], ['s-vbx', 'staadVbxT'], ['s-vbz', 'staadVbzT']].forEach(function (pair) {
            $(pair[0]).onchange = function (e) { s[pair[1]] = Number(e.target.value) || 0; rebuild(); renderLoadPanes(); };
        });
        $('s-r').onchange = function (e) { var v = Number(e.target.value) || 5; s.rx = v; s.rz = v; rebuild(); renderLoadPanes(); };
        $('s-soil').onchange = function (e) { s.soilType = e.target.value; rebuild(); renderLoadPanes(); };

        // 6. Load Combinations
        var cb = ld.combos;
        $('lpane-comb').innerHTML =
            '<div class="card"><div class="card-header"><h3>Generated Load Combinations (' + m.combos.length + ')</h3></div><div class="card-body">' +
            '<div class="btn-group" style="margin-bottom:12px;">' +
                '<select id="cb-scheme" style="padding:5px 8px;border:1px solid #cbd5e1;border-radius:5px;"><option value="both"' + (cb.scheme === 'both' ? ' selected' : '') + '>Both WSM (0.75/1.0) + LSM (1.5/1.2/0.9)</option><option value="wsm"' + (cb.scheme === 'wsm' ? ' selected' : '') + '>WSM Only (Gypsum Ref 101+)</option><option value="lsm"' + (cb.scheme === 'lsm' ? ' selected' : '') + '>IS 800 LSM Only (201+)</option></select>' +
                '<label><input type="checkbox" id="cb-eql"' + (cb.includeEql ? ' checked' : '') + '> EQL/Crane</label>' +
                '<label><input type="checkbox" id="cb-wl"' + (cb.includeWind ? ' checked' : '') + '> Wind (8 cases)</label>' +
                '<label><input type="checkbox" id="cb-tl"' + (cb.includeTemp ? ' checked' : '') + '> ±Temperature</label>' +
                '<label><input type="checkbox" id="cb-eq"' + (cb.includeSeis ? ' checked' : '') + '> Seismic</label>' +
                '<label><input type="checkbox" id="cb-sv"' + (cb.includeService ? ' checked' : '') + '> Serviceability (301+)</label>' +
            '</div>' +
            '<div style="max-height:360px;overflow-y:auto;"><table class="data-table"><thead><tr><th style="width:70px;">No.</th><th>Title</th><th>Factors</th></tr></thead><tbody>' +
            m.combos.map(function (it) { return '<tr><td><b>' + it.num + '</b></td><td>' + esc(it.title) + '</td><td><code>' + it.terms.map(function (t) { return t[0] + ' ' + Number(t[1]).toFixed(3).replace(/\.?0+$/, ''); }).join('  ') + '</code></td></tr>'; }).join('') +
            '</tbody></table></div></div></div>';
        $('cb-scheme').onchange = function (e) { cb.scheme = e.target.value; rebuild(); renderLoadPanes(); };
        [['cb-eql', 'includeEql'], ['cb-wl', 'includeWind'], ['cb-tl', 'includeTemp'], ['cb-eq', 'includeSeis'], ['cb-sv', 'includeService']].forEach(function (pair) {
            $(pair[0]).onchange = function (e) { cb[pair[1]] = e.target.checked; rebuild(); renderLoadPanes(); };
        });
    }

    function renderExport() {
        if (!state.model) return;
        $('std-preview-box').textContent = state.model.stdText;
        var ufts = state.model.uptFiles || [];
        $('export-upt-list').innerHTML = ufts.length
            ? '<strong>User Table Files (.TXT) referenced by this .STD:</strong> ' + ufts.map(function (u) { return '<span class="tag tag-green" style="margin-right:4px;">TABLE ' + u.table + ': ' + esc(u.fileName) + '</span>'; }).join('')
            : '<span style="color:#64748b;">No built-up UPT tables required (all rolled sections).</span>';
    }

    function bindEvents() {
        document.querySelectorAll('#main-tabs .tab-btn').forEach(function (b) {
            b.onclick = function () { switchTab(b.getAttribute('data-tab')); };
        });
        document.querySelectorAll('#load-subtabs .subtab-btn').forEach(function (b) {
            b.onclick = function () {
                var sub = b.getAttribute('data-lsub');
                state.activeLoadSub = sub;
                document.querySelectorAll('#load-subtabs .subtab-btn').forEach(function (x) { x.classList.toggle('active', x === b); });
                document.querySelectorAll('#tab-loads .subpane').forEach(function (x) { x.classList.toggle('active', x.id === 'lpane-' + sub); });
            };
        });

        // Setup bindings
        [['p-name', 'projectName'], ['p-client', 'clientName'], ['p-docno', 'docNo'], ['p-outfile', 'outputFileName']].forEach(function (pair) {
            $(pair[0]).oninput = function (e) { state.project[pair[1]] = e.target.value; rebuild(false); };
        });
        $('p-force-unit').onchange = function (e) { state.project.forceUnit = e.target.value; rebuild(); toast('Force unit switched to ' + e.target.value); };
        $('m-steel-e').onchange = function (e) { state.project.materials.steelE = Number(e.target.value) || 2.1e7; rebuild(false); };

        // Geometry bindings
        [['g-x-sp', 'xSpacings'], ['g-x-lbl', 'xLabels'], ['g-z-sp', 'zSpacings'], ['g-z-lbl', 'zLabels']].forEach(function (pair) {
            $(pair[0]).oninput = function (e) { state.project.geometry[pair[1]] = e.target.value; rebuild(); };
        });
        // Additional Grids (X & Z) & Additional Columns bindings
        if ($('btn-add-xgrid')) $('btn-add-xgrid').onclick = function () {
            var ag = ensureAddGrids();
            var m = state.model || SteelModelGen.build(state.project);
            var defX = m.xCoords.length > 1 ? Number(((m.xCoords[0] + m.xCoords[1]) * 0.5).toFixed(2)) : 3;
            var n = ag.addX.length + 1;
            var baseLbl = (m.xLabels[0] || '1') + String.fromCharCode(96 + ((n - 1) % 26) + 1);
            ag.addX.push({ id: 'ax_' + Date.now() + '_' + n, label: baseLbl, coordM: defX, enabled: true });
            rebuild(true);
            toast('Added Additional X-Grid ' + baseLbl + ' at ' + defX + ' m');
        };
        if ($('btn-add-zgrid')) $('btn-add-zgrid').onclick = function () {
            var ag = ensureAddGrids();
            var m = state.model || SteelModelGen.build(state.project);
            var defZ = m.zCoords.length > 1 ? Number(((m.zCoords[0] + m.zCoords[1]) * 0.5).toFixed(2)) : 5;
            var n = ag.addZ.length + 1;
            var baseLbl = (m.zLabels[0] || 'A') + String.fromCharCode(96 + ((n - 1) % 26) + 1);
            ag.addZ.push({ id: 'az_' + Date.now() + '_' + n, label: baseLbl, coordM: defZ, enabled: true });
            rebuild(true);
            toast('Added Additional Z-Grid ' + baseLbl + ' at ' + defZ + ' m');
        };
        if ($('btn-add-col')) $('btn-add-col').onclick = function () {
            var ag = ensureAddGrids();
            var firstAX = ag.addX.find(function (x) { return x && x.enabled !== false; });
            var firstAZ = ag.addZ.find(function (z) { return z && z.enabled !== false; });
            if (!firstAX && !firstAZ) {
                toast('Add an Additional X-Grid or Z-Grid first.');
                return;
            }
            ag.cols.push({
                id: 'ac_' + Date.now() + '_' + (ag.cols.length + 1),
                xRef: firstAX ? firstAX.id : 'main:0',
                zRef: firstAZ ? firstAZ.id : 'main:0',
                baseElev: '', topElev: '', connectBeams: false, enabled: true
            });
            rebuild(true);
            toast('Added Additional Column.');
        };
        $('btn-add-level').onclick = function () {
            var last = state.project.levels[state.project.levels.length - 1];
            state.project.levels.push({ id: 'sl_' + Date.now(), name: 'New Level', category: 'roof', roofType: 'other', elevation: last ? Number(last.elevation) + 4 : 10, hasBeams: true, hasDeck: true, deckThkMm: 125, xRange: '', zRange: '', enabled: true });
            renderLevelsTable(); rebuild();
        };
        $('btn-pick-opening-grid').onclick = function () {
            if (state.planPickOpening) cancelPickOpeningOnGrid();
            else startPickOpeningOnGrid(null);
        };
        $('btn-add-opening').onclick = function () {
            if (!Array.isArray(state.project.openings)) state.project.openings = [];
            var m = state.model || SteelModelGen.build(state.project);
            var defLv = m.activeLevels.find(function (l) { return l.category === 'floor'; }) || m.activeLevels[1];
            var x1 = m.xCoords.length > 1 ? m.xCoords[1] : 0;
            var x2 = m.xCoords.length > 2 ? m.xCoords[2] : Math.min(m.totalX, x1 + 4);
            var z1 = m.zCoords[0] || 0;
            var z2 = m.zCoords.length > 1 ? (m.zCoords[1] * 0.5) : Math.min(m.totalZ, z1 + 4);
            state.project.openings.push({
                id: 'op_' + Date.now(),
                label: 'Opening ' + (state.project.openings.length + 1),
                levelId: defLv ? defLv.id : 'all_floors_roofs',
                x1: x1, x2: x2, z1: z1, z2: z2,
                trimBeams: true, enabled: true
            });
            rebuild(true);
            toast('Added opening — edit coordinates in the table above.');
        };
        if ($('btn-plan-vbrace-mode')) $('btn-plan-vbrace-mode').onclick = function () {
            if (state.planPickOpening) cancelPickOpeningOnGrid();
            state.planVBraceMode = !state.planVBraceMode;
            renderSchematics();
        };
        $('btn-plan-sel-all').onclick = function () {
            if (!state.model) return;
            (state.model.columnsMeta || []).forEach(function (c) { state.selectedPlanCols[c.key] = true; });
            (state.model.addColumnsMeta || []).forEach(function (ac) { state.selectedPlanCols['ADD:' + ac.id] = true; });
            renderSchematics();
        };
        if ($('btn-toggle-plan-col-panel')) $('btn-toggle-plan-col-panel').onclick = function () {
            state.planColPanelOpen = !state.planColPanelOpen;
            syncPlanColPanelToggle();
        };
        $('btn-plan-sel-clear').onclick = function () {
            state.selectedPlanCols = {};
            renderSchematics();
        };

        // Framing bindings
        $('fr-sec-on').onchange = function (e) {
            var on = (e.target.value === 'true');
            state.project.framing.secBeamsEnabled = on;
            if (on && state.project.framing.secBeamDir === 'none') {
                state.project.framing.secBeamDir = 'Z';
                $('fr-sec-dir').value = 'Z';
            }
            syncSecBeamInputs();
            rebuild();
        };
        $('fr-sec-cnt-z').oninput = function (e) {
            var v = Math.max(0, parseInt(e.target.value, 10) || 0);
            state.project.framing.secBeamsCountZ = v;
            state.project.framing.secBeamsPerBay = v;
            rebuild();
        };
        $('fr-sec-cnt-x').oninput = function (e) {
            state.project.framing.secBeamsCountX = Math.max(0, parseInt(e.target.value, 10) || 0);
            rebuild();
        };
        $('fr-sec-dir').onchange = function (e) {
            state.project.framing.secBeamDir = e.target.value;
            if (e.target.value === 'none') {
                state.project.framing.secBeamsEnabled = false;
                $('fr-sec-on').value = 'false';
            } else {
                state.project.framing.secBeamsEnabled = true;
                $('fr-sec-on').value = 'true';
            }
            syncSecBeamInputs();
            rebuild();
        };
        $('fr-sec-rel').onchange = function (e) { state.project.framing.releaseSecBeams = (e.target.value === 'true'); rebuild(); };
        $('fr-sup-type').onchange = function (e) {
            state.project.framing.supportType = e.target.value;
            if ((e.target.value === 'FIXED BUT' || e.target.value === 'ENFORCED BUT') && !Array.isArray(state.project.framing.supportReleases)) {
                state.project.framing.supportReleases = ['MZ'];
            }
            rebuild(true);
        };
        document.querySelectorAll('.chk-sup-dof').forEach(function (chk) {
            chk.onchange = function () {
                var picked = [];
                document.querySelectorAll('.chk-sup-dof:checked').forEach(function (c) { picked.push(c.value); });
                state.project.framing.supportReleases = picked;
                rebuild(true);
            };
        });
        $('fr-br-type').onchange = function (e) { state.project.framing.verticalBracing = e.target.value; rebuild(); };
        $('fr-br-bays').oninput = function (e) {
            state.project.framing.bracingBayIndices = e.target.value;
            var mNow = state.model;
            var newMap = {};
            if (mNow) {
                var bays = String(e.target.value || '').split(/[\s,;]+/).map(function (s) { return parseInt(s, 10); }).filter(function (v) { return isFinite(v) && v >= 1 && v < mNow.xCoords.length; });
                mNow.zLabels.forEach(function (lbl) {
                    var zu = String(lbl).trim().toUpperCase();
                    bays.forEach(function (b) { newMap[zu + ':' + b] = true; });
                });
            }
            state.project.framing.bracingCellMap = newMap;
            rebuild();
        };
        $('fr-br-offz').oninput = function (e) { state.project.framing.bracingOffsetZ = Number(e.target.value) || 0; rebuild(); };
        if ($('fr-br-dbl-flange')) $('fr-br-dbl-flange').onchange = function (e) { state.project.framing.doubleFlangeBracing = (e.target.value === 'true'); rebuild(true); };
        $('fr-mf-h-brace').onchange = function (e) { state.project.framing.mainFrameHorizBracing = (e.target.value === 'true'); rebuild(); };
        $('fr-br-angle-max').onchange = function (e) { state.project.framing.braceAngleMaxDeg = Number(e.target.value) || 60; rebuild(); };
        $('fr-h-brace').onchange = function (e) { state.project.framing.horizontalPlanBracing = (e.target.value === 'true'); rebuild(); };
        $('fr-h-levels').onchange = function (e) { state.project.framing.horizontalBracingLevels = e.target.value; rebuild(); };
        $('fr-h-drop').oninput = function (e) { state.project.framing.horizBraceFloorDropMm = (e.target.value === '') ? 0 : Math.max(0, Number(e.target.value) || 0); rebuild(); };
        $('fr-deck-on').onchange = function (e) { state.project.framing.deckPlateEnabled = (e.target.value === 'true'); rebuild(); };
        $('fr-dff-beam').onchange = function (e) { state.project.framing.dffBeams = Number(e.target.value) || 325; rebuild(false); };
        $('fr-cmz').onchange = function (e) { state.project.framing.cmz = Number(e.target.value) || 0.85; rebuild(false); };
        if ($('btn-add-cust-hbr')) $('btn-add-cust-hbr').onclick = function () {
            var fr = state.project.framing || (state.project.framing = {});
            if (!Array.isArray(fr.customHBraces)) fr.customHBraces = [];
            var m = state.model || SteelModelGen.build(state.project);
            var defElev = m.activeLevels.length >= 2 ? Number(((m.activeLevels[0].elevation + m.activeLevels[1].elevation) * 0.5).toFixed(2)) : 5.0;
            fr.customHBraces.push({
                id: 'chb_' + Date.now(),
                zRow: m.zLabels[0] || 'A',
                xFrom: m.xLabels[0] || '1',
                xTo: m.xLabels[Math.min(1, m.xLabels.length - 1)] || '2',
                elevM: defElev,
                enabled: true
            });
            rebuild(true);
            toast('Added Custom Horizontal Bracing at EL ' + defElev + ' m.');
        };
        if ($('btn-add-vbr-shift')) $('btn-add-vbr-shift').onclick = function () {
            var fr = state.project.framing || (state.project.framing = {});
            if (!Array.isArray(fr.vertBraceShifts)) fr.vertBraceShifts = [];
            var m = state.model || SteelModelGen.build(state.project);
            var eLo = m.activeLevels.length >= 2 ? m.activeLevels[1].elevation : 0;
            var eHi = m.activeLevels.length >= 1 ? m.activeLevels[m.activeLevels.length - 1].elevation : 10;
            fr.vertBraceShifts.push({
                id: 'vbs_' + Date.now(),
                mode: 'shift',
                zRow: m.zLabels[0] || 'A',
                fromBay: 1,
                toBay: Math.min(2, Math.max(1, m.xCoords.length - 1)),
                elevMin: eLo,
                elevMax: eHi,
                enabled: true
            });
            rebuild(true);
            toast('Added Vertical Bracing Shift rule.');
        };
        $('fr-track').onchange = function (e) { state.project.framing.track = parseInt(e.target.value, 10) || 0; rebuild(false); };

        // Transverse Roof Truss bindings
        function ensureTruss() { if (!state.project.truss) state.project.truss = { enabled: false, type: 'howe', targetLevelId: '', riseM: 2.5, panels: 8, xGrids: '', zFrom: '', zTo: '', includePurlins: true, purlinSpacingM: 1.5, xBraceTop: true, xBraceBot: false, tieTop: true, tieBot: false, planBracingBays: 'braced' }; return state.project.truss; }
        if ($('tr-enabled')) $('tr-enabled').onchange = function (e) { ensureTruss().enabled = (e.target.value === 'true'); rebuild(true); };
        if ($('tr-type')) $('tr-type').onchange = function (e) { ensureTruss().type = e.target.value; rebuild(true); };
        if ($('tr-level')) $('tr-level').onchange = function (e) { ensureTruss().targetLevelId = e.target.value; rebuild(true); };
        if ($('tr-z-from')) $('tr-z-from').onchange = function (e) { ensureTruss().zFrom = e.target.value; rebuild(true); };
        if ($('tr-z-to')) $('tr-z-to').onchange = function (e) { ensureTruss().zTo = e.target.value; rebuild(true); };
        if ($('tr-rise')) $('tr-rise').oninput = function (e) { ensureTruss().riseM = Math.max(0.5, Number(e.target.value) || 2.5); rebuild(true); };
        if ($('tr-panels')) $('tr-panels').oninput = function (e) { ensureTruss().panels = Math.max(4, parseInt(e.target.value, 10) || 8); rebuild(true); };
        if ($('tr-purlins')) $('tr-purlins').onchange = function (e) { ensureTruss().includePurlins = (e.target.value === 'true'); rebuild(true); };
        if ($('tr-purlin-spacing')) $('tr-purlin-spacing').oninput = function (e) { ensureTruss().purlinSpacingM = Math.max(0.4, Number(e.target.value) || 1.5); rebuild(true); };
        if ($('tr-member-spacing')) $('tr-member-spacing').oninput = function (e) { ensureTruss().memberSpacingM = e.target.value === '' ? '' : Math.max(0.4, Number(e.target.value) || 2.5); rebuild(true); };
        if ($('tr-custom-spacings')) $('tr-custom-spacings').oninput = function (e) { ensureTruss().customPanelSpacings = e.target.value; rebuild(true); };
        if ($('tr-xbrace-top')) $('tr-xbrace-top').onchange = function (e) { ensureTruss().xBraceTop = (e.target.value === 'true'); rebuild(true); };
        if ($('tr-xbrace-bot')) $('tr-xbrace-bot').onchange = function (e) { ensureTruss().xBraceBot = (e.target.value === 'true'); rebuild(true); };
        if ($('tr-tie-top')) $('tr-tie-top').onchange = function (e) { ensureTruss().tieTop = (e.target.value === 'true'); rebuild(true); };
        if ($('tr-tie-bot')) $('tr-tie-bot').onchange = function (e) { ensureTruss().tieBot = (e.target.value === 'true'); rebuild(true); };
        if ($('tr-plan-brace-bays')) $('tr-plan-brace-bays').onchange = function (e) { ensureTruss().planBracingBays = e.target.value; rebuild(true); };

        // Stepped Column bindings
        function ensureStepped() { if (!state.project.steppedColumn) state.project.steppedColumn = { enabled: false, stepElevM: 12.0, stepSide: 'outer', applyGrids: 'outer_z', xGrids: '', zRows: '', customCols: '' }; return state.project.steppedColumn; }
        if ($('sc-enabled')) $('sc-enabled').onchange = function (e) { ensureStepped().enabled = (e.target.value === 'true'); rebuild(true); };
        if ($('sc-elev')) $('sc-elev').oninput = function (e) { ensureStepped().stepElevM = Number(e.target.value) || 12.0; rebuild(true); };
        if ($('sc-hbrace-drop')) {
            $('sc-hbrace-drop').oninput = function (e) {
                var raw = String(e.target.value).trim();
                if (raw === '' || raw === '.' || raw === '-') return;
                var num = Number(raw);
                if (isFinite(num) && num >= 0) { ensureStepped().hBraceDropMm = num; rebuild(true); }
            };
            $('sc-hbrace-drop').onchange = function (e) {
                var num = Number(e.target.value);
                ensureStepped().hBraceDropMm = (isFinite(num) && num >= 0) ? num : 300;
                rebuild(true);
            };
        }
        if ($('sc-side')) $('sc-side').onchange = function (e) { ensureStepped().stepSide = e.target.value; rebuild(true); };
        if ($('sc-apply')) $('sc-apply').onchange = function (e) { ensureStepped().applyGrids = e.target.value; rebuild(true); };
        if ($('sc-custom-cols')) $('sc-custom-cols').oninput = function (e) { ensureStepped().customCols = e.target.value; rebuild(true); };

        // UPT Calculator
        ['upt-kind', 'upt-name', 'upt-d', 'upt-bf', 'upt-tf', 'upt-tw'].forEach(function (id) {
            $(id).addEventListener(id === 'upt-kind' ? 'change' : 'input', updateUptCalc);
        });
        $('btn-dl-single-upt').onclick = function () {
            if (!window._curUpt) return;
            var txt = window._curUpt.kind === 'GENERAL' ? SteelSections.formatGeneralUptFile([window._curUpt]) : SteelSections.formatUptFile([window._curUpt]);
            downloadText(window._curUpt.name + '.TXT', txt);
            toast('Downloaded ' + window._curUpt.name + '.TXT');
        };

        // 3D Controls (full RCCBldgStaad parity)
        $('modal-close-x').onclick = closeModal;
        $('app-modal').addEventListener('click', function (e) { if (e.target === $('app-modal')) closeModal(); });

        $('btn-3d-regenerate').onclick = function () { rebuild(true); toast('3D model & .STD regenerated.'); };
        $('btn-3d-snapshot').onclick = function () {
            var url = Steel3D.captureSnapshot();
            if (!url) { toast('Open the 3D view first.'); return; }
            var a = document.createElement('a'); a.href = url; a.download = (state.project.projectName || 'steel_model').replace(/[^a-zA-Z0-9_-]+/g, '_') + '_3d.png';
            document.body.appendChild(a); a.click(); a.remove();
            toast('Saved 3D PNG snapshot.');
        };
        document.querySelectorAll('[data-cam]').forEach(function (b) {
            b.onclick = function () { Steel3D.setView(b.getAttribute('data-cam')); };
        });

        // Tool modes
        [['tool-inspect', 'inspect'], ['tool-multi', 'multi'], ['tool-sel-node', 'select_node'],
         ['tool-delete', 'delete'], ['tool-delete-slab', 'delete_slab'],
         ['tool-pick-beam', 'pick_beam'], ['tool-pick-nodes', 'pick_nodes'], ['tool-measure', 'measure']
        ].forEach(function (pair) {
            $(pair[0]).onclick = function () { setToolMode(pair[1]); };
        });
        $('btn-sel-duplicates').onclick = selectDuplicates;
        $('btn-3d-undo').onclick = undoLastEdit;

        // Render modes
        $('mode-extruded').onclick = function () {
            $('mode-extruded').classList.add('active'); $('mode-wireframe').classList.remove('active');
            Steel3D.setMode('extruded');
        };
        $('mode-wireframe').onclick = function () {
            $('mode-wireframe').classList.add('active'); $('mode-extruded').classList.remove('active');
            Steel3D.setMode('wireframe');
        };

        // Visibility checkboxes
        [['v-col', 'columns'], ['v-mb', 'mainBeams'], ['v-sb', 'secBeams'], ['v-ab', 'addBeams'],
         ['v-br-v', 'bracingsVert'], ['v-br-mfh', 'bracingsFrameHoriz'], ['v-br-h', 'bracingsHoriz'], ['v-pl', 'plates'],
         ['v-sup', 'supports'], ['v-grid', 'grid'], ['v-levels', 'levels'], ['v-axes', 'axes']
        ].forEach(function (pair) {
            $(pair[0]).onchange = function (e) { Steel3D.state.visibility[pair[1]] = e.target.checked; Steel3D.applyVisibility(); };
        });

        // Wind overlay
        $('v-wind').onchange = function (e) {
            Steel3D.state.visibility.wind = e.target.checked;
            if (e.target.checked && Steel3D.state.windDirection === 'off') {
                Steel3D.setWindDirection('+X');
                document.querySelectorAll('.wind-dir-btn').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-wdir') === '+X'); });
            } else {
                Steel3D.applyVisibility();
            }
        };
        document.querySelectorAll('.wind-dir-btn').forEach(function (b) {
            b.onclick = function () {
                var dir = b.getAttribute('data-wdir');
                document.querySelectorAll('.wind-dir-btn').forEach(function (x) { x.classList.toggle('active', x === b); });
                $('v-wind').checked = (dir !== 'off');
                Steel3D.state.visibility.wind = (dir !== 'off');
                Steel3D.setWindDirection(dir);
            };
        });

        // Annotation checkboxes
        [['v-lbl-nodes', 'nodeLabels'], ['v-lbl-cols', 'colLabels'], ['v-lbl-beams', 'beamLabels'],
         ['v-lbl-braces', 'braceLabels'], ['v-lbl-plates', 'plateLabels'], ['v-lbl-members', 'memberLabels'], ['v-lbl-grids', 'gridLabels'], ['v-lbl-floors', 'floorLabels']
        ].forEach(function (pair) {
            $(pair[0]).onchange = function (e) { Steel3D.state.visibility[pair[1]] = e.target.checked; Steel3D.render(); };
        });

        // Clip box controls
        $('v-clip-en').onchange = function (e) { Steel3D.setClip({ enabled: e.target.checked }); };
        $('clip-show-box').onchange = function (e) { Steel3D.setClip({ showBox: e.target.checked }); };
        $('clip-btn-reset').onclick = function () { Steel3D.resetClip(false); syncClipUiFromState(Steel3D.clip); setClipActiveBtn('clip-btn-full'); };
        $('clip-btn-full').onclick = function () { Steel3D.resetClip(false); syncClipUiFromState(Steel3D.clip); setClipActiveBtn('clip-btn-full'); };
        $('clip-btn-plan').onclick = function () {
            var c = Steel3D.clip, mid = (c.baseMinY + c.baseMaxY) * 0.5;
            Steel3D.setClip({ enabled: true, xMin: c.baseMinX, xMax: c.baseMaxX, zMin: c.baseMinZ, zMax: c.baseMaxZ, yMin: Math.max(c.baseMinY, mid - 2.5), yMax: Math.min(c.baseMaxY, mid + 2.5) }, true);
            syncClipUiFromState(c); setClipActiveBtn('clip-btn-plan'); Steel3D.setView('plan');
        };
        $('clip-btn-elev').onclick = function () {
            var c = Steel3D.clip, mid = (c.baseMinZ + c.baseMaxZ) * 0.5;
            Steel3D.setClip({ enabled: true, xMin: c.baseMinX, xMax: c.baseMaxX, yMin: c.baseMinY, yMax: c.baseMaxY, zMin: Math.max(c.baseMinZ, mid - 2.5), zMax: Math.min(c.baseMaxZ, mid + 2.5) }, true);
            syncClipUiFromState(c); setClipActiveBtn('clip-btn-elev'); Steel3D.setView('front');
        };
        $('clip-btn-sec').onclick = function () {
            var c = Steel3D.clip, mid = (c.baseMinX + c.baseMaxX) * 0.5;
            Steel3D.setClip({ enabled: true, yMin: c.baseMinY, yMax: c.baseMaxY, zMin: c.baseMinZ, zMax: c.baseMaxZ, xMin: Math.max(c.baseMinX, mid - 3.5), xMax: Math.min(c.baseMaxX, mid + 3.5) }, true);
            syncClipUiFromState(c); setClipActiveBtn('clip-btn-sec'); Steel3D.setView('side');
        };
        $('clip-level-preset').onchange = function (e) {
            var idx = parseInt(e.target.value, 10);
            if (!isFinite(idx) || !state.model || !state.model.activeLevels[idx]) return;
            var lv = state.model.activeLevels[idx], c = Steel3D.clip;
            var dropM = Math.max(0.6, (Number(state.project.framing.horizBraceFloorDropMm) || 250) / 1000 + 0.5);
            Steel3D.setClip({
                enabled: true, xMin: c.baseMinX, xMax: c.baseMaxX, zMin: c.baseMinZ, zMax: c.baseMaxZ,
                yMin: Math.max(c.baseMinY, lv.elevation - dropM), yMax: Math.min(c.baseMaxY, lv.elevation + 0.8)
            }, true);
            syncClipUiFromState(c); setClipActiveBtn('clip-btn-plan'); Steel3D.setView('plan');
        };
        ['x', 'y', 'z'].forEach(function (ax) {
            ['min', 'max'].forEach(function (bound) {
                var key = ax + (bound === 'min' ? 'Min' : 'Max');
                var num = $('clip-' + ax + '-' + bound), rng = $('clip-' + ax + '-' + bound + '-r');
                num.onchange = function () { var p = { enabled: true }; p[key] = Number(num.value); Steel3D.setClip(p, true); syncClipUiFromState(Steel3D.clip); };
                rng.oninput = function () { var p = { enabled: true }; p[key] = Number(rng.value); Steel3D.setClip(p, true); num.value = Steel3D.clip[key].toFixed(2); };
            });
        });

        // Selection & BETA orientation panel
        $('btn-sel-all-cols').onclick = function () { Steel3D.selectMembersByFilter(function (e) { return e.kind === 'column'; }); };
        $('btn-sel-all-beams').onclick = function () { Steel3D.selectMembersByFilter(function (e) { return e.kind === 'main_beam' || e.kind === 'secondary_beam' || e.kind === 'additional_beam'; }); };
        $('btn-sel-all-braces').onclick = function () { Steel3D.selectMembersByFilter(function (e) { return e.isTruss || e.kind === 'bracing_horiz_frame'; }); };
        $('btn-sel-all-slabs').onclick = function () { Steel3D.selectAllPlates(); };
        $('btn-sel-clear').onclick = function () { Steel3D.clearSelection(); };
        document.querySelectorAll('.beta-quick').forEach(function (b) {
            b.onclick = function () { applyBetaToSelected(Number(b.getAttribute('data-beta'))); };
        });
        $('btn-apply-custom-beta').onclick = function () {
            var v = Number($('input-custom-beta').value);
            if (!isFinite(v)) { toast('Enter a valid BETA angle in degrees.'); return; }
            applyBetaToSelected(v);
        };
        $('btn-reset-sel-beta').onclick = function () { applyBetaToSelected(null); };
        $('btn-remove-selected').onclick = function () { removeEntities(Steel3D.getSelectedItems()); };

        // Measure / Custom Member / Custom Deck / Restore
        $('btn-clear-measure').onclick = function () { Steel3D.clearMeasure(); };
        $('btn-add-beam-2nodes').onclick = function () {
            var bn = Steel3D.beamNodes || [];
            openAddMemberModal(bn[0] ? bn[0].id : '', bn[1] ? bn[1].id : '');
        };
        $('btn-clear-beam-nodes').onclick = function () { Steel3D.clearBeamNodes(); };
        $('btn-3d-clear-custom-beams').onclick = function () {
            pushUndoSnapshot('clear custom members');
            ensureOverrides().customMembers = [];
            rebuild(true);
            toast('Removed all custom members.');
        };
        $('btn-add-slab-4nodes').onclick = function () {
            openAddDeckModal((Steel3D.pickedNodes || []).map(function (n) { return n.id; }));
        };
        $('btn-clear-picked-nodes').onclick = function () { Steel3D.clearPickedNodes(); };
        $('btn-3d-clear-custom-plates').onclick = function () {
            pushUndoSnapshot('clear custom deck plates');
            ensureOverrides().customPlates = [];
            rebuild(true);
            toast('Removed all custom deck plates.');
        };
        $('btn-restore-all-removed').onclick = function () {
            pushUndoSnapshot('restore removed items & BETA overrides');
            var ov = ensureOverrides();
            ov.removedMembers = {}; ov.removedPlates = {}; ov.betaByKey = {};
            rebuild(true);
            toast('Restored all removed items and BETA angles.');
        };

        // Ctrl+Z undo shortcut while on 3D tab; Esc cancels Pick Opening On Grid mode
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && state.planPickOpening) {
                cancelPickOpeningOnGrid();
                return;
            }
            if (e.key === 'Enter' && state.planPickOpening && state.planPickOpening.shapeMode === 'poly' && state.planPickOpening.corners.length >= 3) {
                e.preventDefault();
                finalizePickedOpening();
                return;
            }
            if (state.activeTab === 'preview3d' && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) {
                e.preventDefault();
                undoLastEdit();
            }
        });

        // Top / Export actions
        function loadSample() { state.project = SteelModelGen.createSampleProject(); populateForm(); rebuild(); toast('Loaded Gypsum Dewatering Steel Building sample!'); }
        $('btn-top-sample').onclick = loadSample;
        $('btn-setup-sample').onclick = loadSample;
        $('btn-setup-blank').onclick = function () { state.project = SteelModelGen.createBlankProject(); populateForm(); rebuild(); toast('Started blank steel building project.'); };

        function dlStd() {
            if (!state.model) rebuild(false);
            downloadText(state.project.outputFileName || 'steel_building.std', state.model.stdText);
            toast('Downloaded ' + (state.project.outputFileName || 'steel_building.std'));
        }
        $('btn-top-dl-std').onclick = dlStd;
        $('btn-exp-dl-std').onclick = dlStd;
        $('btn-exp-dl-upt').onclick = function () {
            var ufts = (state.model && state.model.uptFiles) || [];
            if (!ufts.length) { toast('No UPT files in this model.'); return; }
            ufts.forEach(function (u, i) { setTimeout(function () { downloadText(u.fileName, u.content); }, i * 180); });
            toast('Downloading ' + ufts.length + ' UPT .TXT file(s)...');
        };
        $('btn-exp-copy').onclick = function () {
            if (!state.model) return;
            navigator.clipboard.writeText(state.model.stdText).then(function () { toast('Copied STAAD .STD to clipboard!'); });
        };

        function saveProjectJson() {
            var baseName = (state.project.projectName || 'steel_project').replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'steel_project';
            var payload = JSON.stringify(state.project, null, 2);
            downloadText(baseName + '.json', payload, 'application/json;charset=utf-8');
            persist();
            toast('Saved ' + baseName + '.json');
        }
        function triggerLoadProjectJson() {
            if ($('json-file-input')) $('json-file-input').click();
        }
        function mergeLoadedProject(rawObj) {
            var incoming = (rawObj && rawObj.project && typeof rawObj.project === 'object' && !Array.isArray(rawObj.project))
                ? rawObj.project
                : rawObj;
            if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
                throw new Error('JSON does not contain a valid project object.');
            }
            var base = SteelModelGen.createSampleProject();
            var merged = Object.assign({}, base, incoming);
            ['geometry', 'framing', 'truss', 'steppedColumn', 'materials', 'loads', 'sections'].forEach(function (k) {
                if (base[k] && typeof base[k] === 'object' && !Array.isArray(base[k])) {
                    merged[k] = Object.assign({}, base[k], (incoming[k] && typeof incoming[k] === 'object' && !Array.isArray(incoming[k])) ? incoming[k] : {});
                }
            });
            // Preserve exact saved arrays/maps without merging sample items back in
            if (Array.isArray(incoming.levels)) merged.levels = incoming.levels;
            if (Array.isArray(incoming.openings)) merged.openings = incoming.openings;
            if (Array.isArray(incoming.additionalColumns)) merged.additionalColumns = incoming.additionalColumns;
            if (incoming.geometry && Array.isArray(incoming.geometry.addXGrids)) merged.geometry.addXGrids = incoming.geometry.addXGrids;
            if (incoming.geometry && Array.isArray(incoming.geometry.addZGrids)) merged.geometry.addZGrids = incoming.geometry.addZGrids;
            if (incoming.columnOverrides && typeof incoming.columnOverrides === 'object') merged.columnOverrides = incoming.columnOverrides;
            if (incoming.framing && incoming.framing.bracingCellMap && typeof incoming.framing.bracingCellMap === 'object') merged.framing.bracingCellMap = incoming.framing.bracingCellMap;
            if (incoming.framing && incoming.framing.disabledHBraceKeys && typeof incoming.framing.disabledHBraceKeys === 'object') merged.framing.disabledHBraceKeys = incoming.framing.disabledHBraceKeys;
            return merged;
        }

        $('btn-top-save').onclick = saveProjectJson;
        $('btn-top-load').onclick = triggerLoadProjectJson;
        if ($('btn-setup-save-json')) $('btn-setup-save-json').onclick = saveProjectJson;
        if ($('btn-setup-load-json')) $('btn-setup-load-json').onclick = triggerLoadProjectJson;
        $('json-file-input').onchange = function (e) {
            var f = e.target.files && e.target.files[0];
            e.target.value = '';
            if (!f) return;
            var r = new FileReader();
            r.onload = function (ev) {
                try {
                    var parsed = JSON.parse(ev.target.result);
                    state.project = mergeLoadedProject(parsed);
                    persist();
                    populateForm();
                    rebuild(false);
                    toast('Loaded ' + f.name);
                } catch (err) { toast('Invalid JSON file: ' + (err && err.message ? err.message : 'parse error')); }
            };
            r.readAsText(f);
        };
    }

    document.addEventListener('DOMContentLoaded', function () {
        try {
            var saved = localStorage.getItem(LS_KEY);
            if (saved) state.project = JSON.parse(saved);
        } catch (e) {}
        bindEvents();
        populateForm();
        rebuild(false);
    });
})();
