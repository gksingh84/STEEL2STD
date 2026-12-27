/*
 * steel_model_generator.js — Industrial Steel Building Analytical Model & STAAD.Pro .STD Generator
 * Mirrors the exact real-world format of Gypsum Dewatering Building_17.12.21_R0_Submitted.STD:
 *   UNIT METER MTON | START USER TABLE | MEMBER RELEASE | MEMBER OFFSET | MEMBER TRUSS
 *   DEFINE MATERIAL (STEEL / ZEROCONCRETE / CONCRETE) | SUPPORTS | LOAD 1..15 | LOAD COMB
 *   PERFORM ANALYSIS | PARAMETER 1 (CODE INDIAN / IS 800) | CHECK CODE | STEEL TAKE OFF ALL
 * 100% offline pure JS. Zero external dependencies.
 */
(function (global) {
    'use strict';

    var SteelModelGen = {};

    function r(v, d) {
        var p = Math.pow(10, d === undefined ? 4 : d);
        return Math.round((Number(v) || 0) * p) / p;
    }

    function fmtNum(v, d) {
        var n = Number(v);
        if (!isFinite(n)) return '0';
        return n.toFixed(d === undefined ? 3 : d).replace(/\.?0+$/, '') || '0';
    }

    function wrapStaadList(ids, maxPerLine) {
        var lim = maxPerLine || 14;
        if (!ids || ids.length === 0) return '';
        var sorted = ids.slice().sort(function (a, b) { return a - b; });
        // Compress consecutive runs into "A TO B"
        var tokens = [];
        var i = 0;
        while (i < sorted.length) {
            var s = sorted[i], e = s;
            while (i + 1 < sorted.length && sorted[i + 1] === e + 1) {
                i++;
                e = sorted[i];
            }
            if (e - s >= 2) tokens.push(s + ' TO ' + e);
            else if (e === s + 1) { tokens.push(String(s)); tokens.push(String(e)); }
            else tokens.push(String(s));
            i++;
        }
        var lines = [];
        var cur = '';
        tokens.forEach(function (tk) {
            var cand = cur ? (cur + ' ' + tk) : tk;
            if (cand.length > 74 && cur) {
                lines.push(cur + ' -');
                cur = tk;
            } else {
                cur = cand;
            }
        });
        if (cur) lines.push(cur);
        return lines.join('\r\n');
    }

    function parseNums(str, fallback) {
        var arr = String(str || '').split(/[\s,;]+/).map(Number).filter(function (v) { return isFinite(v) && v > 0; });
        return arr.length > 0 ? arr : (fallback || [6, 6]);
    }

    function parseLabels(str, count, prefix) {
        var raw = String(str || '').split(/[\s,;]+/).map(function (s) { return s.trim(); }).filter(Boolean);
        var out = [];
        for (var i = 0; i < count; i++) out.push(raw[i] || (prefix + (i + 1)));
        return out;
    }

    function parseRangeIndices(rangeStr, labels) {
        var full = { min: 0, max: Math.max(0, labels.length - 1), valid: true, badTokens: [] };
        if (!rangeStr || !String(rangeStr).trim()) return full;
        var norm = function (s) { return String(s || '').trim().toUpperCase(); };
        var nl = labels.map(norm);
        var tokens = String(rangeStr).split(/\s*(?:\.\.|[-–—−‑‒:;,/]|\bTO\b)\s*|\s+/i).map(norm).filter(Boolean);
        var matched = [], bad = [];
        tokens.forEach(function (tk) {
            var idx = nl.indexOf(tk);
            if (idx !== -1) matched.push(idx);
            else bad.push(tk);
        });
        if (bad.length > 0 || matched.length < 2) {
            return { min: 0, max: Math.max(0, labels.length - 1), valid: false, badTokens: bad.length ? bad : tokens };
        }
        var lo = Math.min.apply(null, matched), hi = Math.max.apply(null, matched);
        if (lo === hi) {
            return { min: 0, max: Math.max(0, labels.length - 1), valid: false, badTokens: tokens };
        }
        return { min: lo, max: hi, valid: true, badTokens: [] };
    }
    SteelModelGen.parseRangeIndices = parseRangeIndices;

    // Default Sample Project: Gypsum Dewatering Steel Building (matches uploaded reference files!)
    SteelModelGen.createSampleProject = function () {
        return {
            projectName: 'Gypsum Dewatering Building',
            clientName: 'Industrial Power Plant',
            docNo: 'STEEL-R0',
            outputFileName: 'gypsum_steel_building.std',
            forceUnit: 'MTON',   // 'MTON' | 'KN'
            lengthUnit: 'METER',
            geometry: {
                xSpacings: '9, 6.5, 6.5, 6.5, 6.5, 6.5, 9, 6.5', // 57.0 m (9 grids: 1..9)
                xLabels: '1, 2, 3, 4, 5, 6, 7, 8, 9',
                zSpacings: '13.5, 13.5',                         // 27.0 m (3 rows: A, B, C)
                zLabels: 'A, B, C'
            },
            levels: [
                { id: 'sl_base',   name: 'Base / Pedestal',     category: 'base',  elevation: -1.0,  hasBeams: false, hasDeck: false, deckThkMm: 0,   xRange: '', zRange: '', enabled: true },
                { id: 'sl_fl1',    name: 'Floor EL +5.250 m',   category: 'floor', elevation: 5.25,  hasBeams: true,  hasDeck: true,  deckThkMm: 175, xRange: '', zRange: '', enabled: true },
                { id: 'sl_fl2',    name: 'Floor EL +13.750 m',  category: 'floor', elevation: 13.75, hasBeams: true,  hasDeck: true,  deckThkMm: 150, xRange: '', zRange: '', enabled: true },
                { id: 'sl_roof1',  name: 'Lower Roof EL +24.05',category: 'roof',  elevation: 24.05, roofType: 'other', hasBeams: true, hasDeck: true, deckThkMm: 150, xRange: '1-5', zRange: 'A-C', enabled: true },
                { id: 'sl_roof2',  name: 'Main Roof EL +31.55', category: 'roof',  elevation: 31.55, roofType: 'main',  hasBeams: true, hasDeck: true, deckThkMm: 150, xRange: '',    zRange: '',    enabled: true }
            ],
            openings: [],        // [{ id, label, levelId, x1, x2, z1, z2, trimBeams, enabled }]
            columnOverrides: {}, // { '1-A': { baseElev: -2.0, topElev: 34.55 } }
            sections: {
                column:        { mode: 'upt', uptTable: 1, name: 'COL1000X520', dMm: 1000, bfMm: 520, tfMm: 25, twMm: 20, beta: 90, fyld: 33000, staad: 'UPTABLE 1 COL1000X5202520' },
                columnUpper:   { mode: 'upt', uptTable: 4, name: 'COL600X400',  dMm: 600,  bfMm: 400, tfMm: 20, twMm: 14, beta: 90, fyld: 33000, staad: 'UPTABLE 4 COL600X4002014' },
                mainBeamX:     { mode: 'upt', uptTable: 2, name: '900450',      dMm: 900,  bfMm: 450, tfMm: 25, twMm: 25, beta: 0,  fyld: 33000, staad: 'UPTABLE 2 9004502525' },
                mainBeamZ:     { mode: 'upt', uptTable: 3, name: '900400',      dMm: 900,  bfMm: 400, tfMm: 25, twMm: 16, beta: 0,  fyld: 33000, staad: 'UPTABLE 3 9004002516' },
                secBeam:       { mode: 'rolled', name: 'NPB600X220X122.4', dMm: 600, bfMm: 220, tfMm: 19, twMm: 12, beta: 0, fyld: 25000, db: 'JINDAL', staad: 'TABLE ST NPB600X220X122.4' },
                bracingVert:   { mode: 'rolled', name: 'ISA150X150X16',    dMm: 150, bfMm: 300, tfMm: 16, twMm: 16, beta: 0, fyld: 25000, db: 'INDIAN', staad: 'TABLE LD ISA150X150X16' },
                bracingHoriz:  { mode: 'rolled', name: 'ISA130X130X10',    dMm: 130, bfMm: 260, tfMm: 10, twMm: 10, beta: 0, fyld: 25000, db: 'INDIAN', staad: 'TABLE LD ISA130X130X10' },
                purlin:        { mode: 'rolled', name: 'ISMC 150',         dMm: 150, bfMm: 75,  tfMm: 9.0, twMm: 5.4, beta: 0, fyld: 25000, db: 'INDIAN', staad: 'TABLE ST ISMC150' },
                monorailBeam:  { mode: 'rolled', name: 'NPB400X180X57.4',  dMm: 400, bfMm: 180, tfMm: 13.5, twMm: 8.6, beta: 0, fyld: 25000, db: 'JINDAL', staad: 'TABLE ST NPB400X180X57.4' }
            },
            framing: {
                secBeamsEnabled: true,     // Optional secondary beam modelling (false skips all secondary beams)
                secBeamsPerBay: 1,         // Legacy default count per bay
                secBeamsCountZ: 1,         // Number of secondary beams running along Z inside each X-bay
                secBeamsCountX: 1,         // Number of secondary beams running along X inside each Z-bay
                secBeamDir: 'Z',           // 'X' | 'Z' | 'both' | 'none'
                releaseSecBeams: true,
                verticalBracing: 'x_brace',// 'none' | 'x_brace' | 'chevron'
                bracingBayIndices: '1, 7', // 1-based X-bays to brace along rows
                bracingZRows: '',          // Optional Z-grid labels (comma-separated, e.g. 'A, C'; blank = all Z-rows; 'NONE' = none)
                bracingOffsetZ: 0.5,       // MEMBER OFFSET Z (±m) matching Gypsum A/B/C row bracings
                horizontalPlanBracing: true,
                horizontalBracingLevels: 'all', // 'all' | 'roof' | 'floor'
                mainFrameHorizBracing: true,    // Horizontal bracing/strut in vertical Main Frame elevation (longitudinal X only)
                hBraceBayIndices: '',           // Optional 1-based X-bays for Main Frame H-bracing (blank = all X-bays; 'NONE' = none)
                hBraceZRows: '',                // Optional Z-grid labels for Main Frame H-bracing (blank = follows active V-brace Z-rows; 'NONE' = none)
                horizBraceFloorDropMm: 250,     // mm below TOS of every floor & roof level
                braceAngleMaxDeg: 60,           // Vertical bracing angle rule: 30°–60° (~45° preferred)
                braceAngleMinDeg: 30,
                disabledHBraceKeys: {},         // Map of horizontal bracing level keys removed by user
                deckPlateEnabled: true,
                supportType: 'ENFORCED BUT MZ', // 'FIXED' | 'PINNED' | 'ENFORCED BUT MZ' | 'FIXED BUT' | 'ENFORCED BUT'
                supportReleases: ['MZ'],        // Released DOFs for 'FIXED BUT' / 'ENFORCED BUT': FX, FY, FZ, MX, MY, MZ
                dffBeams: 325,
                dffCrane: 500,
                cmz: 0.85,
                track: 0
            },
            truss: {
                enabled: false,
                type: 'howe',       // 'howe' | 'pratt' | 'warren' | 'fink' | 'subdivided_warren'
                targetLevelId: '',  // blank = highest enabled roof level
                riseM: 2.5,         // ridge height / truss depth above eave (m)
                panels: 8,          // even number of panels along transverse Z-span
                xGrids: '',          // blank = all X-grids; 'NONE' = none; comma-separated X labels
                includePurlins: true,
                purlinSpacingM: 1.5, // sloped top-chord spacing for roof purlins (m)
                memberSpacingM: '',  // optional auto spacing between truss web/panel stations along Z (m)
                customPanelSpacings: '', // optional comma-separated exact spacings between truss members along Z (m)
                planBracing: 'top',       // legacy mode fallback ('top' | 'bottom' | 'both' | 'none')
                xBraceTop: true,          // Diagonal X-bracing at top-chord main points (braced bays by default)
                xBraceBot: false,         // Diagonal X-bracing at bottom-chord main points (braced bays by default)
                tieTop: true,             // Horizontal longitudinal ties at top-chord main points (all bays)
                tieBot: false,            // Horizontal longitudinal ties at bottom-chord interior main points (all bays)
                planBracingBays: 'braced' // 'braced' (cross bracing in braced bays, ties all bays) | 'all'
            },
            steppedColumn: {
                enabled: false,
                stepElevM: 12.0,    // Elevation (m) where column steps down to columnUpper
                stepSide: 'outer',  // 'outer' (shift outward) | 'inner' (shift inward) | 'center' (concentric)
                applyGrids: 'outer_z', // 'outer_z' | 'grid_picker' | 'all' | 'custom'
                xGrids: '',         // Used when applyGrids === 'grid_picker' (blank = all X-grids; 'NONE' = none)
                zRows: '',          // Used when applyGrids === 'grid_picker' (blank = all Z-rows; 'NONE' = none)
                customCols: ''      // Comma-separated column keys (e.g. '1-A, 2-A') when applyGrids === 'custom'
            },
            materials: {
                steelE: 2.1e7,
                steelPoisson: 0.3,
                steelDensity: 7.85,
                steelAlpha: 1.2e-5,
                steelDamp: 0.02,
                zeroConcE: 2.5e6,
                zeroConcPoisson: 0.17,
                zeroConcDensity: 0.01,
                concDensity: 2.5
            },
            loads: {
                dead: {
                    roofConcThk: 150, roofConcDens: 2.5, roofTroughThk: 25,
                    roofWpThk: 1.5, roofWpDens: 0.0014, roofScreedThk: 50, roofScreedDens: 2.5,
                    roofPlasterThk: 15, roofPlasterDens: 2.1, roofMortarThk: 20, roofMortarDens: 2.1,
                    roofTileThk: 20, roofTileDens: 2.4, roofDeckThkMm: 0.8, roofDeckSheetTM2: 0.01,
                    roofMiscTM2: 0,
                    floorConcThk: 175, floorConcDens: 2.5, floorFinThk: 50, floorFinDens: 2.4,
                    floorMiscTM2: 0,
                    gratingTM2: 0.10, parapetThkMm: 125, parapetH: 1.0, parapetDens: 2.5
                },
                cladding: {
                    enabled: true,
                    fromLevelId: 'sl_fl1',
                    toLevelId: 'sl_roof2',
                    sheetKgM2: 15, fittingsKgM2: 20, runnerKgM: 9.2, runnerSpacing: 1.35,
                    postKgM: 44.2, postSpacing: 2.5, supportBeamKgM: 205.48, supportBeamSpacing: 2.5,
                    claddingHeight: 3.5, eccentricity: 0.8
                },
                live: {
                    roofTM2: 0.15, floorTM2: 0.50, platformTM2: 0.50
                },
                monorails: [
                    { name: 'Maintenance Monorail (Roof)',   levelName: 'Main Roof EL +31.55', capacityT: 3,  impactPct: 25 },
                    { name: 'First Floor Hoist Monorail',    levelName: 'Floor EL +5.250 m',   capacityT: 15, impactPct: 25 },
                    { name: 'Upper Floor Hoist Monorail',    levelName: 'Floor EL +13.750 m',  capacityT: 10, impactPct: 25 }
                ],
                crane: {
                    enabled: true, craneWtT: 20, crabWtT: 8, liftedLoadT: 35,
                    distA: 2.6, distB: 2.9, spanLc: 10.5, wheelsPerSide: 2, wheelSpacing: 1.0, impactFactor: 1.25
                },
                wind: {
                    enabled: true, vb: 39, k1: 1.0, k2: 1.1, k3: 1.0, k4: 1.0, kd: 0.9, ka: 0.8, kc: 0.9, cpi: 0.2
                },
                seismic: {
                    enabled: true, zoneFactor: 0.10, importance: 1.5, rx: 5, rz: 5, soilType: 'medium', dampingPct: 2,
                    seismicWeightT: 5987, staadVbxT: 571, staadVbzT: 644
                },
                temperature: {
                    enabled: true, deltaT: 20
                },
                combos: {
                    scheme: 'both', includeEql: true, includeWind: true, includeTemp: true, includeSeis: true, includeService: true
                }
            }
        };
    };

    SteelModelGen.createBlankProject = function () {
        var p = SteelModelGen.createSampleProject();
        p.projectName = 'New Steel Building';
        p.clientName = '';
        p.docNo = 'R0';
        p.outputFileName = 'steel_building.std';
        p.geometry = {
            xSpacings: '6, 6, 6, 6',
            xLabels: '1, 2, 3, 4, 5',
            zSpacings: '12',
            zLabels: 'A, B'
        };
        p.levels = [
            { id: 'sl_base', name: 'Base Level', category: 'base', elevation: -0.5, hasBeams: false, hasDeck: false, deckThkMm: 0, xRange: '', zRange: '', enabled: true },
            { id: 'sl_fl1',  name: 'Mezzanine EL +5.0 m', category: 'floor', elevation: 5.0, hasBeams: true, hasDeck: true, deckThkMm: 150, xRange: '', zRange: '', enabled: true },
            { id: 'sl_rf',   name: 'Main Roof EL +10.0 m', category: 'roof', elevation: 10.0, roofType: 'main', hasBeams: true, hasDeck: true, deckThkMm: 125, xRange: '', zRange: '', enabled: true }
        ];
        p.framing.bracingBayIndices = '1, 4';
        p.loads.crane.enabled = false;
        return p;
    };

    // Build complete 3D analytical model (nodes, columns, main/sec beams, bracings, plates, UPT files, STAAD .STD)
    SteelModelGen.build = function (project) {
        var xSp = parseNums(project.geometry.xSpacings, [6, 6]);
        var zSp = parseNums(project.geometry.zSpacings, [10]);
        var xCoords = [0]; xSp.forEach(function (v) { xCoords.push(r(xCoords[xCoords.length - 1] + v, 4)); });
        var zCoords = [0]; zSp.forEach(function (v) { zCoords.push(r(zCoords[zCoords.length - 1] + v, 4)); });
        var xLabels = parseLabels(project.geometry.xLabels, xCoords.length, '');
        var zLabels = parseLabels(project.geometry.zLabels, zCoords.length, 'Z');
        var totalX = xCoords[xCoords.length - 1];
        var totalZ = zCoords[zCoords.length - 1];

        var activeLevels = (project.levels || [])
            .filter(function (l) { return l && l.enabled && isFinite(Number(l.elevation)); })
            .map(function (l) { return Object.assign({}, l, { elevation: Number(l.elevation) }); })
            .sort(function (a, b) { return a.elevation - b.elevation; });

        var totalH = activeLevels.length >= 2 ? (activeLevels[activeLevels.length - 1].elevation - activeLevels[0].elevation) : 10;

        // Node registry (deduplicated by rounded XYZ key)
        var nodes = [], nodeByKey = Object.create(null), nodeById = Object.create(null), nextN = 1;
        function getNode(x, y, z, meta) {
            var rx = r(x, 4), ry = r(y, 4), rz = r(z, 4);
            var key = rx.toFixed(4) + '|' + ry.toFixed(4) + '|' + rz.toFixed(4);
            if (nodeByKey[key]) {
                if (meta && meta.isSupport) nodeByKey[key].isSupport = true;
                return nodeByKey[key];
            }
            var nd = {
                id: nextN++, x: rx, y: ry, z: rz, key: key,
                gridLabel: (meta && meta.gridLabel) || '',
                levelName: (meta && meta.levelName) || '',
                isSupport: Boolean(meta && meta.isSupport)
            };
            nodes.push(nd);
            nodeByKey[key] = nd;
            nodeById[nd.id] = nd;
            return nd;
        }

        // Main Roof vs Other Roof stopping logic
        var mainRoofElev = null;
        activeLevels.forEach(function (lv) {
            if (lv.category === 'roof' && lv.roofType !== 'other') {
                if (mainRoofElev === null || lv.elevation > mainRoofElev) mainRoofElev = lv.elevation;
            }
        });
        function rangeFor(lv) {
            return {
                x: parseRangeIndices(lv.xRange, xLabels),
                z: parseRangeIndices(lv.zRange, zLabels)
            };
        }
        function isOtherRoofAboveMain(lv) {
            return lv.category === 'roof' && lv.roofType === 'other' && mainRoofElev !== null && lv.elevation > mainRoofElev + 1e-5;
        }
        function colAllowed(lv, ix, iz) {
            if (!isOtherRoofAboveMain(lv)) return true;
            var rg = rangeFor(lv);
            return ix >= rg.x.min && ix <= rg.x.max && iz >= rg.z.min && iz <= rg.z.max;
        }
        var earlyColOvMap = (project.columnOverrides && typeof project.columnOverrides === 'object') ? project.columnOverrides : {};
        function isColDeleted(ix, iz) {
            var ov = earlyColOvMap[xLabels[ix] + '-' + zLabels[iz]];
            return Boolean(ov && ov.deleted);
        }

        // Stepped Column geometry helpers (depth reduction + optional flush outer-flange inward shift above stepElevM)
        var scCfg = project.steppedColumn || {};
        var scEnabled = Boolean(scCfg.enabled);
        var scStepElev = isFinite(Number(scCfg.stepElevM)) ? r(Number(scCfg.stepElevM), 4) : 12.0;
        var scLowerSec = (project.sections && project.sections.column) || { dMm: 1000, bfMm: 520 };
        var scUpperSec = (project.sections && project.sections.columnUpper) || { mode: 'upt', uptTable: 4, name: 'COL600X400', dMm: 600, bfMm: 400, tfMm: 20, twMm: 14, beta: 90, fyld: 33000, staad: 'UPTABLE 4 COL600X4002014' };
        var scCustomSet = Object.create(null);
        String(scCfg.customCols || '').split(/[\s,;]+/).map(function (s) { return s.trim().toUpperCase(); }).filter(Boolean).forEach(function (k) { scCustomSet[k] = true; });
        var scXSet = Object.create(null);
        var scXRaw = String(scCfg.xGrids || '').trim();
        var scXAll = !scXRaw;
        if (scXRaw && scXRaw.toUpperCase() !== 'NONE') {
            var scXU = xLabels.map(function (l) { return String(l).trim().toUpperCase(); });
            scXRaw.split(/[\s,;]+/).map(function (s) { return s.trim().toUpperCase(); }).filter(Boolean).forEach(function (lbl) {
                var idx = scXU.indexOf(lbl);
                if (idx !== -1) scXSet[idx] = true;
            });
        }
        var scZSet = Object.create(null);
        var scZRaw = String(scCfg.zRows || '').trim();
        var scZAll = !scZRaw;
        if (scZRaw && scZRaw.toUpperCase() !== 'NONE') {
            var scZU = zLabels.map(function (l) { return String(l).trim().toUpperCase(); });
            scZRaw.split(/[\s,;]+/).map(function (s) { return s.trim().toUpperCase(); }).filter(Boolean).forEach(function (lbl) {
                var idx = scZU.indexOf(lbl);
                if (idx !== -1) scZSet[idx] = true;
            });
        }
        var scSide = scCfg.stepSide || 'outer';
        var scEccMm = (scSide === 'center') ? 0 : Math.max(0, (Number(scLowerSec.dMm) || 0) - (Number(scUpperSec.dMm) || 0)) * 0.5;
        var scEccM = r(scEccMm / 1000, 4);
        function isColStepped(ix, iz) {
            if (!scEnabled) return false;
            var mode = scCfg.applyGrids || 'outer_z';
            if (mode === 'all') return true;
            if (mode === 'custom') return Boolean(scCustomSet[(xLabels[ix] + '-' + zLabels[iz]).toUpperCase()]);
            if (mode === 'grid_picker') {
                var okX = scXAll || Boolean(scXSet[ix]);
                var okZ = scZAll || Boolean(scZSet[iz]);
                return okX && okZ;
            }
            return (iz === 0 || iz === zCoords.length - 1);
        }
        function getColStepOffZ(ix, iz) {
            if (!isColStepped(ix, iz) || scEccM < 1e-4) return 0;
            // 'outer' = Shift Outward (toward exterior: -Z on low row A, +Z on high row C)
            // 'inner' = Shift Inward  (toward interior: +Z on low row A, -Z on high row C)
            var dirSign = (scSide === 'outer') ? -1 : 1;
            if (iz === 0) return dirSign * scEccM;
            if (iz === zCoords.length - 1) return -dirSign * scEccM;
            return 0;
        }
        function getColZAtElev(ix, iz, yVal) {
            if (isColStepped(ix, iz) && yVal > scStepElev + 1e-4) {
                return r(zCoords[iz] + getColStepOffZ(ix, iz), 4);
            }
            return zCoords[iz];
        }
        var steppedColCount = 0;

        var members = [], nextM = 1, pairSet = Object.create(null);
        var ov = project.overrides || {};
        var removedMembers = ov.removedMembers || {};
        var removedPlates = ov.removedPlates || {};
        var betaByKey = ov.betaByKey || {};
        var customMembers = Array.isArray(ov.customMembers) ? ov.customMembers : [];
        var customPlates = Array.isArray(ov.customPlates) ? ov.customPlates : [];
        var splitPoints = Array.isArray(ov.splitPoints) ? ov.splitPoints : [];

        function coordKey3(x, y, z) {
            return r(x, 3).toFixed(3) + ',' + r(y, 3).toFixed(3) + ',' + r(z, 3).toFixed(3);
        }
        function makeMemKey(a, b, kind) {
            var ka = coordKey3(a.x, a.y, a.z);
            var kb = coordKey3(b.x, b.y, b.z);
            var pair = ka < kb ? (ka + '|' + kb) : (kb + '|' + ka);
            return (kind || 'mem') + ':' + pair;
        }
        function makePlateKey(pts) {
            var ks = pts.map(function (p) { return coordKey3(p.x, p.y, p.z); }).sort();
            return 'plate:' + ks.join('|');
        }

        function addMem(a, b, meta) {
            if (a.id === b.id) return null;
            var gk = (meta && meta.geomKey) || makeMemKey(a, b, meta && meta.kind);
            if (!meta || !meta.isCustom) {
                if (removedMembers[gk]) return null;
            }
            var pk = a.id < b.id ? (a.id + '-' + b.id) : (b.id + '-' + a.id);
            if (pairSet[pk]) return null;
            pairSet[pk] = true;
            var len = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
            var baseBeta = (meta && meta.beta) || 0;
            var effBeta = (betaByKey[gk] !== undefined && isFinite(Number(betaByKey[gk]))) ? Number(betaByKey[gk]) : baseBeta;
            var m = Object.assign({
                id: nextM++, n1: a.id, n2: b.id, length: r(len, 4), geomKey: gk
            }, meta, { beta: effBeta, hasBetaOverride: betaByKey[gk] !== undefined });
            members.push(m);
            return m;
        }

        var plates = [], nextP = 1;
        var fr = project.framing || {};
        var secs = project.sections || {};
        var braceBays = String(fr.bracingBayIndices || '').split(/[\s,;]+/).map(function (s) { return parseInt(s, 10) - 1; }).filter(function (v) { return isFinite(v) && v >= 0 && v < xCoords.length - 1; });
        var rawZStr = String(fr.bracingZRows || '').trim();
        var braceRowSet = Object.create(null);
        var zUpper = zLabels.map(function (l) { return String(l).trim().toUpperCase(); });
        if (!rawZStr) {
            for (var rzi = 0; rzi < zCoords.length; rzi++) braceRowSet[rzi] = true;
        } else if (rawZStr.toUpperCase() !== 'NONE') {
            rawZStr.split(/[\s,;]+/).map(function (s) { return s.trim().toUpperCase(); }).filter(Boolean).forEach(function (lbl) {
                var zi = zUpper.indexOf(lbl);
                if (zi !== -1) braceRowSet[zi] = true;
            });
        }
        var activeBraceRows = [];
        for (var rzk = 0; rzk < zCoords.length; rzk++) { if (braceRowSet[rzk]) activeBraceRows.push(rzk); }

        // Main Frame Horizontal Bracing grid filters (STRICTLY longitudinal X only; no transverse Z struts;
        // every Z-row MUST also have vertical bracing ON in braceRowSet!)
        var rawHBaysStr = String(fr.hBraceBayIndices || '').trim();
        var hBraceBaySet = Object.create(null);
        if (!rawHBaysStr) {
            for (var hbi0 = 0; hbi0 < xCoords.length - 1; hbi0++) hBraceBaySet[hbi0] = true;
        } else if (rawHBaysStr.toUpperCase() !== 'NONE') {
            rawHBaysStr.split(/[\s,;]+/).map(function (s) { return parseInt(s, 10) - 1; }).filter(function (v) { return isFinite(v) && v >= 0 && v < xCoords.length - 1; }).forEach(function (bi) {
                hBraceBaySet[bi] = true;
            });
        }
        var rawHZStr = String(fr.hBraceZRows || '').trim();
        var hBraceRowSet = Object.create(null);
        if (!rawHZStr) {
            for (var hri0 = 0; hri0 < zCoords.length; hri0++) { if (braceRowSet[hri0]) hBraceRowSet[hri0] = true; }
        } else if (rawHZStr.toUpperCase() !== 'NONE') {
            rawHZStr.split(/[\s,;]+/).map(function (s) { return s.trim().toUpperCase(); }).filter(Boolean).forEach(function (lbl) {
                var zi = zUpper.indexOf(lbl);
                if (zi !== -1 && braceRowSet[zi]) hBraceRowSet[zi] = true;
            });
        }
        var activeHBraceBays = [];
        for (var hbik = 0; hbik < xCoords.length - 1; hbik++) { if (hBraceBaySet[hbik]) activeHBraceBays.push(hbik); }
        var activeHBraceRows = [];
        for (var hrik = 0; hrik < zCoords.length; hrik++) { if (hBraceRowSet[hrik]) activeHBraceRows.push(hrik); }
        var hPlanEnabled = Boolean(fr.horizontalPlanBracing);
        var hFrameEnabled = fr.mainFrameHorizBracing !== undefined ? Boolean(fr.mainFrameHorizBracing) : true;
        var hLevelsMode = fr.horizontalBracingLevels || 'all';
        var braceAngleMinDeg = (fr.braceAngleMinDeg !== undefined && isFinite(Number(fr.braceAngleMinDeg))) ? Number(fr.braceAngleMinDeg) : 30;
        var braceAngleMaxDeg = (fr.braceAngleMaxDeg !== undefined && isFinite(Number(fr.braceAngleMaxDeg))) ? Number(fr.braceAngleMaxDeg) : 60;
        var disabledHBraceKeys = (fr.disabledHBraceKeys && typeof fr.disabledHBraceKeys === 'object') ? fr.disabledHBraceKeys : {};
        var rawDropMm = (fr.horizBraceFloorDropMm !== undefined && fr.horizBraceFloorDropMm !== '' && isFinite(Number(fr.horizBraceFloorDropMm)))
            ? Number(fr.horizBraceFloorDropMm)
            : 250;
        var floorDropMm = Math.max(0, rawDropMm);

        function levelMeetsVBrace(lvIdx) {
            if (!fr.verticalBracing || fr.verticalBracing === 'none' || braceBays.length === 0 || activeBraceRows.length === 0) return false;
            var lv = activeLevels[lvIdx];
            var prevLv = lvIdx > 0 ? activeLevels[lvIdx - 1] : null;
            var nextLv = lvIdx + 1 < activeLevels.length ? activeLevels[lvIdx + 1] : null;
            return braceBays.some(function (bi) {
                for (var ri = 0; ri < activeBraceRows.length; ri++) {
                    var rz = activeBraceRows[ri];
                    var okBelow = prevLv && colAllowed(lv, bi, rz) && colAllowed(lv, bi + 1, rz);
                    var okAbove = nextLv && colAllowed(nextLv, bi, rz) && colAllowed(nextLv, bi + 1, rz);
                    if (okBelow || okAbove) return true;
                }
                return false;
            });
        }

        function hasAdjacentChevronVBrace(lvIdx) {
            return fr.verticalBracing === 'chevron' && levelMeetsVBrace(lvIdx);
        }

        // Precompute horizontal bracing elevations per level:
        //   1. Below ALL floors & roofs (250 mm below TOS, configurable via horizBraceFloorDropMm)
        //   2. If a floor/roof exists only in some bays (partial xRange/zRange), still 250 mm below TOS
        //   3. Vertical bracing angle rule: keep diagonal braces within 30°–60° (~45° preferred),
        //      measured directly between horizontal bracing work lines (botY -> topY).
        //      If angle > braceAngleMaxDeg (default 60°), split story into n equal sub-tiers with H-bracing.
        //      If angle < braceAngleMinDeg (default 30°), record shallow-angle recommendation (use Chevron/V-brace).
        var levelHBrace = {};        // Floor Plan H-bracing (X-Z diagonals)
        var levelFrameHBrace = {};   // Main Frame H-bracing (X-Y horizontal strut, full length)
        var braceWorkElev = {};      // lvIdx -> exact Y elevation of horizontal bracing work line
        var droppedHBraceInfo = [];  // Summary of all dropped floor/roof H-bracing levels
        var midSplitByStory = {};    // li -> { midYs: [...], tiers: n, angleDeg, subAngleDeg, splitBracedMid }
        var midSplitInfo = [];       // Summary of all steep-angle split levels
        var bracingAngleReport = []; // Per-story angle check table (30°–60°, ~45° preferred)
        var colSplitsByStory = {};   // li -> { 'ix-iz': [y1, y2, ...] } sorted ascending
        var bracingLevelsSummary = [];

        function addColSplit(li, ix, iz, yVal) {
            if (!colSplitsByStory[li]) colSplitsByStory[li] = Object.create(null);
            var ck = ix + '-' + iz;
            if (!colSplitsByStory[li][ck]) colSplitsByStory[li][ck] = [];
            var arr = colSplitsByStory[li][ck];
            if (!arr.some(function (v) { return Math.abs(v - yVal) < 1e-3; })) {
                arr.push(yVal);
            }
        }

        if (activeLevels.length > 0) braceWorkElev[0] = activeLevels[0].elevation;

        if ((hPlanEnabled || hFrameEnabled) && braceBays.length > 0) {
            activeLevels.forEach(function (lv, lvIdx) {
                if (lvIdx === 0) return;
                var rg = rangeFor(lv);
                var isFloor = (lv.category === 'floor');
                var isRoof = (lv.category === 'roof');
                var isFloorOrRoof = isFloor || isRoof;
                var lvBraceKey = 'lv:' + (lv.id || lvIdx);
                var isLevelRemoved = Boolean(disabledHBraceKeys[lvBraceKey]);
                var isPartial = isFloorOrRoof && (rg.x.min > 0 || rg.x.max < xCoords.length - 1 || rg.z.min > 0 || rg.z.max < zCoords.length - 1);
                // Rules 1 & 2: ALWAYS apply the 250 mm drop rule below ANY floor or roof level (full or partial bays)
                var dropMm = (isFloorOrRoof && !isLevelRemoved) ? floorDropMm : 0;
                var dropM = dropMm / 1000;
                if (dropM > 0 && lv.elevation - dropM <= activeLevels[lvIdx - 1].elevation + 1e-4) {
                    dropM = 0;
                    dropMm = 0;
                }
                var yH = r(lv.elevation - dropM, 4);
                var isDropped = isFloorOrRoof && !isLevelRemoved && yH < lv.elevation - 1e-4;
                var anyDroppedHere = false;

                // 1) Floor / Roof Plan H-Bracing (X-Z diagonals)
                var allowPlanLevel = hPlanEnabled && !isLevelRemoved && (
                    (isRoof && hLevelsMode !== 'floor') ||
                    (isFloor && hLevelsMode !== 'roof')
                );
                if (allowPlanLevel) {
                    var planColKeys = Object.create(null);
                    var hasAnyPlanPanel = false;
                    braceBays.forEach(function (bi) {
                        if (bi < rg.x.min || bi >= rg.x.max) return;
                        for (var bz2 = rg.z.min; bz2 < rg.z.max; bz2++) {
                            if (!colAllowed(lv, bi, bz2) || !colAllowed(lv, bi + 1, bz2) ||
                                !colAllowed(lv, bi, bz2 + 1) || !colAllowed(lv, bi + 1, bz2 + 1)) continue;
                            hasAnyPlanPanel = true;
                            planColKeys[bi + '-' + bz2] = true;
                            planColKeys[(bi + 1) + '-' + bz2] = true;
                            planColKeys[bi + '-' + (bz2 + 1)] = true;
                            planColKeys[(bi + 1) + '-' + (bz2 + 1)] = true;
                            if (isDropped) {
                                addColSplit(lvIdx, bi, bz2, yH);
                                addColSplit(lvIdx, bi + 1, bz2, yH);
                                addColSplit(lvIdx, bi, bz2 + 1, yH);
                                addColSplit(lvIdx, bi + 1, bz2 + 1, yH);
                            }
                        }
                    });
                    if (hasAnyPlanPanel) {
                        levelHBrace[lvIdx] = { yH: yH, dropMm: dropMm, isDropped: isDropped, colKeys: planColKeys };
                        if (isDropped) anyDroppedHere = true;
                    }
                }

                // 2) Main Frame H-Bracing (longitudinal X-direction ONLY, strictly on Z-rows where Vertical Bracing is ON,
                //    filtered by hBraceBaySet & hBraceRowSet, skipping bays with deleted columns)
                if (hFrameEnabled && !isLevelRemoved && activeHBraceBays.length > 0 && activeHBraceRows.length > 0 && (isFloorOrRoof || levelMeetsVBrace(lvIdx))) {
                    var frameColKeys = Object.create(null);
                    var hasAnyFrameBay = false;
                    for (var fbi = 0; fbi < xCoords.length - 1; fbi++) {
                        if (!hBraceBaySet[fbi]) continue;
                        for (var rz = 0; rz < zCoords.length; rz++) {
                            if (!hBraceRowSet[rz]) continue;
                            if (isColDeleted(fbi, rz) || isColDeleted(fbi + 1, rz)) continue;
                            if (!colAllowed(lv, fbi, rz) || !colAllowed(lv, fbi + 1, rz)) continue;
                            hasAnyFrameBay = true;
                            frameColKeys[fbi + '-' + rz] = true;
                            frameColKeys[(fbi + 1) + '-' + rz] = true;
                            if (isDropped) {
                                addColSplit(lvIdx, fbi, rz, yH);
                                addColSplit(lvIdx, fbi + 1, rz, yH);
                            }
                        }
                    }
                    if (hasAnyFrameBay) {
                        levelFrameHBrace[lvIdx] = {
                            yH: yH,
                            dropMm: dropMm,
                            isDropped: isDropped,
                            isPartial: isPartial,
                            colKeys: frameColKeys,
                            splitBracedMid: (fr.verticalBracing === 'chevron')
                        };
                        if (isDropped) anyDroppedHere = true;
                    }
                }

                braceWorkElev[lvIdx] = anyDroppedHere ? yH : lv.elevation;

                if (isLevelRemoved && (isFloorOrRoof || levelMeetsVBrace(lvIdx))) {
                    bracingLevelsSummary.push({
                        key: lvBraceKey,
                        elev: lv.elevation,
                        removed: true,
                        rule: 'Removed (V-bracing adjusted to TOS)',
                        ref: lv.name
                    });
                } else if (anyDroppedHere) {
                    var catLbl = isRoof ? 'Roof' : 'Floor';
                    droppedHBraceInfo.push({
                        levelName: lv.name,
                        category: catLbl,
                        tosElev: lv.elevation,
                        braceElev: yH,
                        dropMm: Math.round(dropMm),
                        isPartial: isPartial
                    });
                    bracingLevelsSummary.push({
                        key: lvBraceKey,
                        elev: yH,
                        removed: false,
                        rule: (isPartial ? ('Rule 2 (Partial ' + catLbl.toLowerCase()) : ('Rule 1 (' + catLbl)) + ' −' + Math.round(dropMm) + 'mm)',
                        ref: lv.name
                    });
                } else if (levelFrameHBrace[lvIdx] && !lv.hasBeams) {
                    bracingLevelsSummary.push({ key: lvBraceKey, elev: yH, removed: false, rule: 'V-Brace level (no beams)', ref: lv.name });
                } else if (levelFrameHBrace[lvIdx] && isPartial) {
                    bracingLevelsSummary.push({ key: lvBraceKey, elev: yH, removed: false, rule: 'Rule 2 (Partial level)', ref: lv.name });
                }
            });

            // Rule 3: Vertical bracing angle rule (30°–60° from horizontal, ~45° preferred).
            // Measured directly between the horizontal bracing work lines (botY -> topY).
            if (fr.verticalBracing && fr.verticalBracing !== 'none') {
                for (var sli = 1; sli < activeLevels.length; sli++) {
                    var slb = activeLevels[sli - 1];
                    var slt = activeLevels[sli];
                    var botY = braceWorkElev[sli - 1] !== undefined ? braceWorkElev[sli - 1] : slb.elevation;
                    var topY = braceWorkElev[sli] !== undefined ? braceWorkElev[sli] : slt.elevation;
                    var storyH = topY - botY;
                    if (storyH <= 0.2) continue;

                    var maxAngle = 0, minAngle = 999, minRun = Infinity, maxRun = 0, refBayW = 0;
                    var hasValidBrace = false;
                    braceBays.forEach(function (bi) {
                        var bayW = xCoords[bi + 1] - xCoords[bi];
                        if (bayW <= 0) return;
                        for (var ri = 0; ri < activeBraceRows.length; ri++) {
                            var rz = activeBraceRows[ri];
                            if (!colAllowed(slt, bi, rz) || !colAllowed(slt, bi + 1, rz)) continue;
                            hasValidBrace = true;
                            var run = (fr.verticalBracing === 'chevron') ? (bayW * 0.5) : bayW;
                            var ang = (Math.atan2(storyH, run) * 180) / Math.PI;
                            if (ang > maxAngle) { maxAngle = ang; minRun = run; refBayW = bayW; }
                            if (ang < minAngle) { minAngle = ang; maxRun = run; }
                        }
                    });
                    if (!hasValidBrace) continue;

                    var storyLabel = slb.name + ' → ' + slt.name;
                    var numTiers = 1;
                    var finalMaxAngle = maxAngle;
                    var finalMinAngle = minAngle;

                    if (hFrameEnabled && activeHBraceBays.length > 0 && activeHBraceRows.length > 0 && maxAngle > braceAngleMaxDeg + 0.001) {
                        var midStoryKey = 'mid:' + (slb.id || (sli - 1)) + ':' + (slt.id || sli);
                        if (disabledHBraceKeys[midStoryKey]) {
                            // User removed intermediate H-bracing for this story — keep single vertical bracing tier
                            bracingLevelsSummary.push({
                                key: midStoryKey,
                                elev: r((botY + topY) * 0.5, 4),
                                removed: true,
                                rule: 'Mid-split removed (1 tier @ ' + r(maxAngle, 1) + '°)',
                                ref: storyLabel
                            });
                        } else {
                            while (numTiers < 8) {
                                var subH = storyH / numTiers;
                                var candMax = (Math.atan2(subH, minRun) * 180) / Math.PI;
                                if (candMax <= braceAngleMaxDeg + 0.001) {
                                    finalMaxAngle = candMax;
                                    finalMinAngle = (Math.atan2(subH, maxRun) * 180) / Math.PI;
                                    break;
                                }
                                numTiers++;
                            }
                            var midYs = [];
                            for (var ti = 1; ti < numTiers; ti++) {
                                var yM = r(botY + (storyH * ti) / numTiers, 4);
                                if (yM > botY + 1e-4 && yM < topY - 1e-4) midYs.push(yM);
                            }
                            if (midYs.length > 0) {
                                midSplitByStory[sli] = {
                                    midYs: midYs,
                                    tiers: midYs.length + 1,
                                    angleDeg: r(maxAngle, 1),
                                    subAngleDeg: r(finalMaxAngle, 1),
                                    splitBracedMid: (fr.verticalBracing === 'chevron')
                                };
                                midYs.forEach(function (yM) {
                                    for (var mbi = 0; mbi < xCoords.length - 1; mbi++) {
                                        if (!hBraceBaySet[mbi]) continue;
                                        for (var mrz = 0; mrz < zCoords.length; mrz++) {
                                            if (!hBraceRowSet[mrz]) continue;
                                            if (isColDeleted(mbi, mrz) || isColDeleted(mbi + 1, mrz)) continue;
                                            if (!colAllowed(slt, mbi, mrz) || !colAllowed(slt, mbi + 1, mrz)) continue;
                                            addColSplit(sli, mbi, mrz, yM);
                                            addColSplit(sli, mbi + 1, mrz, yM);
                                        }
                                    }
                                    bracingLevelsSummary.push({
                                        key: midStoryKey,
                                        elev: yM,
                                        removed: false,
                                        rule: 'Rule 3 (Angle ' + r(maxAngle, 1) + '° > ' + braceAngleMaxDeg + '° → ' + (midYs.length + 1) + ' tiers @ ' + r(finalMaxAngle, 1) + '°)',
                                        ref: storyLabel
                                    });
                                });
                                midSplitInfo.push({
                                    story: storyLabel,
                                    midYs: midYs,
                                    tiers: midYs.length + 1,
                                    origAngleDeg: r(maxAngle, 1),
                                    subAngleDeg: r(finalMaxAngle, 1)
                                });
                            }
                        }
                    }

                    var status = 'ok';
                    var note = 'Within ' + braceAngleMinDeg + '°–' + braceAngleMaxDeg + '°';
                    if (numTiers > 1) {
                        status = 'split';
                        note = 'Split into ' + numTiers + ' tiers (' + r(maxAngle, 1) + '° → ' + r(finalMaxAngle, 1) + '°)';
                    } else if (finalMaxAngle > braceAngleMaxDeg + 0.001) {
                        status = 'steep';
                        note = 'Steep (>' + braceAngleMaxDeg + '° — enable Main Frame H-Bracing to split)';
                    } else if (finalMinAngle < braceAngleMinDeg - 0.001) {
                        status = 'shallow';
                        var altAng = fr.verticalBracing === 'x_brace' ? r((Math.atan2(storyH, maxRun * 0.5) * 180) / Math.PI, 1) : null;
                        note = 'Shallow (<' + braceAngleMinDeg + '°)' + (altAng ? (' — Chevron/V-Brace gives ' + altAng + '°') : '');
                    } else if (Math.abs(finalMaxAngle - 45) <= 5.5) {
                        status = 'optimal';
                        note = 'Optimal (~45° preferred)';
                    }
                    bracingAngleReport.push({
                        story: storyLabel,
                        heightM: r(storyH, 2),
                        bayWM: r(refBayW, 2),
                        tiers: numTiers,
                        origAngleDeg: r(maxAngle, 1),
                        finalAngleDeg: r(finalMaxAngle, 1),
                        status: status,
                        note: note
                    });
                }
            }
        }
        bracingLevelsSummary.sort(function (a, b) { return a.elev - b.elev; });

        var colOvMap = (project.columnOverrides && typeof project.columnOverrides === 'object') ? project.columnOverrides : {};
        var rawOpenings = Array.isArray(project.openings) ? project.openings : [];
        function computePolyArea(pts) {
            var s = 0;
            for (var i = 0; i < pts.length; i++) {
                var a = pts[i], b = pts[(i + 1) % pts.length];
                s += (a.x * b.z - b.x * a.z);
            }
            return Math.abs(s) * 0.5;
        }
        var activeOpenings = rawOpenings.map(function (op) {
            if (!op || op.enabled === false) return null;
            var polyPts = null;
            if (Array.isArray(op.points) && op.points.length >= 3) {
                var cleaned = op.points
                    .map(function (pt) { return { x: r(Number(pt.x), 4), z: r(Number(pt.z), 4) }; })
                    .filter(function (pt) { return isFinite(pt.x) && isFinite(pt.z); });
                if (cleaned.length >= 3 && computePolyArea(cleaned) > 0.01) {
                    polyPts = cleaned;
                }
            }
            if (polyPts) {
                var xs = polyPts.map(function (pt) { return pt.x; });
                var zs = polyPts.map(function (pt) { return pt.z; });
                return {
                    id: op.id || '',
                    label: op.label || 'Opening',
                    levelId: op.levelId || 'all_floors_roofs',
                    xMin: Math.min.apply(null, xs),
                    xMax: Math.max.apply(null, xs),
                    zMin: Math.min.apply(null, zs),
                    zMax: Math.max.apply(null, zs),
                    points: polyPts,
                    isPoly: true,
                    trimBeams: op.trimBeams !== false
                };
            }
            if (!isFinite(Number(op.x1)) || !isFinite(Number(op.x2)) ||
                !isFinite(Number(op.z1)) || !isFinite(Number(op.z2)) ||
                Math.abs(Number(op.x2) - Number(op.x1)) <= 0.05 ||
                Math.abs(Number(op.z2) - Number(op.z1)) <= 0.05) {
                return null;
            }
            return {
                id: op.id || '',
                label: op.label || 'Opening',
                levelId: op.levelId || 'all_floors_roofs',
                xMin: r(Math.min(Number(op.x1), Number(op.x2)), 4),
                xMax: r(Math.max(Number(op.x1), Number(op.x2)), 4),
                zMin: r(Math.min(Number(op.z1), Number(op.z2)), 4),
                zMax: r(Math.max(Number(op.z1), Number(op.z2)), 4),
                points: null,
                isPoly: false,
                trimBeams: op.trimBeams !== false
            };
        }).filter(Boolean);
        function levelMatchesOpening(lv, op) {
            if (!lv || !op || lv.category === 'base') return false;
            if (op.levelId === 'all' || op.levelId === 'all_floors_roofs') return lv.category === 'floor' || lv.category === 'roof';
            if (op.levelId === 'all_floors') return lv.category === 'floor';
            if (op.levelId === 'all_roofs') return lv.category === 'roof';
            return op.levelId === lv.id;
        }
        function distPointToSeg2D(px, pz, ax, az, bx, bz) {
            var dx = bx - ax, dz = bz - az;
            var l2 = dx * dx + dz * dz;
            if (l2 < 1e-12) return Math.hypot(px - ax, pz - az);
            var t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
            return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
        }
        function pointInPoly2D(px, pz, pts) {
            var inside = false;
            for (var i = 0, j = pts.length - 1; i < pts.length; j = i++) {
                var xi = pts[i].x, zi = pts[i].z;
                var xj = pts[j].x, zj = pts[j].z;
                var intersect = ((zi > pz) !== (zj > pz)) &&
                    (px < (xj - xi) * (pz - zi) / ((zj - zi) || 1e-12) + xi);
                if (intersect) inside = !inside;
            }
            return inside;
        }
        function pointInOpeningStrict(px, pz, op, eps) {
            var e = eps !== undefined ? eps : 0.02;
            if (px <= op.xMin + e || px >= op.xMax - e || pz <= op.zMin + e || pz >= op.zMax - e) return false;
            if (!op.isPoly) return true;
            if (!pointInPoly2D(px, pz, op.points)) return false;
            for (var i = 0; i < op.points.length; i++) {
                var a = op.points[i], b = op.points[(i + 1) % op.points.length];
                if (distPointToSeg2D(px, pz, a.x, a.z, b.x, b.z) <= e) return false;
            }
            return true;
        }
        function segSegIntersectT(ax, az, bx, bz, cx, cz, dx, dz) {
            var rX = bx - ax, rZ = bz - az;
            var sX = dx - cx, sZ = dz - cz;
            var denom = rX * sZ - rZ * sX;
            if (Math.abs(denom) < 1e-10) return null;
            var qpX = cx - ax, qpZ = cz - az;
            var t = (qpX * sZ - qpZ * sX) / denom;
            var u = (qpX * rZ - qpZ * rX) / denom;
            if (t >= -1e-6 && t <= 1 + 1e-6 && u >= -1e-6 && u <= 1 + 1e-6) {
                return Math.max(0, Math.min(1, t));
            }
            return null;
        }
        function segEntersRectInterior(x1, z1, x2, z2, op, eps) {
            var e = eps !== undefined ? eps : 0.02;
            if (op.isPoly) {
                // Collect all parameter cuts where segment crosses any polygon edge
                var ts = [0, 1];
                for (var pi = 0; pi < op.points.length; pi++) {
                    var pa = op.points[pi], pb = op.points[(pi + 1) % op.points.length];
                    var th = segSegIntersectT(x1, z1, x2, z2, pa.x, pa.z, pb.x, pb.z);
                    if (th !== null) ts.push(th);
                }
                ts.sort(function (u, v) { return u - v; });
                for (var ti = 0; ti < ts.length - 1; ti++) {
                    if (ts[ti + 1] - ts[ti] < 1e-4) continue;
                    var tm = (ts[ti] + ts[ti + 1]) * 0.5;
                    var mx = x1 + (x2 - x1) * tm;
                    var mz = z1 + (z2 - z1) * tm;
                    if (pointInOpeningStrict(mx, mz, op, e)) return true;
                }
                return false;
            }
            var rx1 = op.xMin + e, rx2 = op.xMax - e;
            var rz1 = op.zMin + e, rz2 = op.zMax - e;
            if (rx2 <= rx1 || rz2 <= rz1) return false;
            var dx = x2 - x1, dz = z2 - z1;
            var t0 = 0, t1 = 1;
            var checks = [
                [-dx, x1 - rx1],
                [ dx, rx2 - x1],
                [-dz, z1 - rz1],
                [ dz, rz2 - z1]
            ];
            for (var i = 0; i < 4; i++) {
                var p = checks[i][0], q = checks[i][1];
                if (Math.abs(p) < 1e-9) {
                    if (q < 0) return false;
                } else {
                    var t = q / p;
                    if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
                    else       { if (t < t0) return false; if (t < t1) t1 = t; }
                }
            }
            return t1 > t0 + 1e-6;
        }
        function clipSpanAgainstOpenings(isAlongZ, fixedCoord, cStart, cEnd, lvOpenings, extraSplits) {
            var cuts = [cStart, cEnd];
            if (Array.isArray(extraSplits)) {
                extraSplits.forEach(function (v) {
                    if (v > cStart + 1e-4 && v < cEnd - 1e-4) cuts.push(v);
                });
            }
            lvOpenings.forEach(function (op) {
                if (op.isPoly) {
                    var ax = isAlongZ ? fixedCoord : cStart, az = isAlongZ ? cStart : fixedCoord;
                    var bx = isAlongZ ? fixedCoord : cEnd,   bz = isAlongZ ? cEnd : fixedCoord;
                    for (var i = 0; i < op.points.length; i++) {
                        var p1 = op.points[i], p2 = op.points[(i + 1) % op.points.length];
                        // Collect exact crossings with polygon edges
                        var tc = segSegIntersectT(ax, az, bx, bz, p1.x, p1.z, p2.x, p2.z);
                        if (tc !== null) {
                            var cv = isAlongZ ? (cStart + (cEnd - cStart) * tc) : (cStart + (cEnd - cStart) * tc);
                            if (cv > cStart + 0.02 && cv < cEnd - 0.02) cuts.push(cv);
                        }
                        // Also split at collinear vertex lying on the beam line (for clean trimmer joints)
                        var perpDist = isAlongZ ? Math.abs(p1.x - fixedCoord) : Math.abs(p1.z - fixedCoord);
                        var alongV = isAlongZ ? p1.z : p1.x;
                        if (perpDist <= 0.02 && alongV > cStart + 0.02 && alongV < cEnd - 0.02) cuts.push(alongV);
                    }
                    return;
                }
                var perpTouches = isAlongZ
                    ? (fixedCoord >= op.xMin - 0.02 && fixedCoord <= op.xMax + 0.02)
                    : (fixedCoord >= op.zMin - 0.02 && fixedCoord <= op.zMax + 0.02);
                if (!perpTouches) return;
                var lo = isAlongZ ? op.zMin : op.xMin;
                var hi = isAlongZ ? op.zMax : op.xMax;
                if (lo > cStart + 0.02 && lo < cEnd - 0.02) cuts.push(lo);
                if (hi > cStart + 0.02 && hi < cEnd - 0.02) cuts.push(hi);
            });
            cuts = Array.from(new Set(cuts.map(function (v) { return r(v, 4); }))).sort(function (a, b) { return a - b; });
            var segs = [];
            for (var ci = 0; ci < cuts.length - 1; ci++) {
                var a0 = cuts[ci], b0 = cuts[ci + 1];
                if (b0 - a0 < 0.02) continue;
                var mid = (a0 + b0) * 0.5;
                var mx = isAlongZ ? fixedCoord : mid;
                var mz = isAlongZ ? mid : fixedCoord;
                var insideOp = lvOpenings.some(function (op) { return pointInOpeningStrict(mx, mz, op, 0.02); });
                if (!insideOp) segs.push([a0, b0]);
            }
            return segs;
        }
        function getColSpan(ix, iz) {
            var key = xLabels[ix] + '-' + zLabels[iz];
            var ov = colOvMap[key] || null;
            var defBase = activeLevels.length ? activeLevels[0].elevation : 0;
            var defTop = defBase;
            for (var li = activeLevels.length - 1; li >= 0; li--) {
                if (colAllowed(activeLevels[li], ix, iz)) { defTop = activeLevels[li].elevation; break; }
            }
            var baseY = (ov && ov.baseElev !== undefined && ov.baseElev !== null && ov.baseElev !== '' && isFinite(Number(ov.baseElev))) ? r(Number(ov.baseElev), 4) : defBase;
            var topY = (ov && ov.topElev !== undefined && ov.topElev !== null && ov.topElev !== '' && isFinite(Number(ov.topElev))) ? r(Number(ov.topElev), 4) : defTop;
            if (topY < baseY + 0.1) topY = r(baseY + 0.1, 4);
            var deleted = Boolean(ov && ov.deleted);
            return { baseY: baseY, topY: topY, defBase: defBase, defTop: defTop, deleted: deleted, hasOverride: Boolean(ov && (deleted || Math.abs(baseY - defBase) > 1e-4 || Math.abs(topY - defTop) > 1e-4)) };
        }
        function colCoversElev(ix, iz, y) {
            var sp = getColSpan(ix, iz);
            if (sp.deleted) return false;
            return y >= sp.baseY - 0.02 && y <= sp.topY + 0.02;
        }
        var colInfoList = [];

        // 1. Pre-create base support nodes (honoring per-column Base elevation overrides & deletions!)
        var baseLv = activeLevels[0];
        if (baseLv) {
            for (var ix0 = 0; ix0 < xCoords.length; ix0++) {
                for (var iz0 = 0; iz0 < zCoords.length; iz0++) {
                    var csp0 = getColSpan(ix0, iz0);
                    if (csp0.deleted) continue;
                    getNode(xCoords[ix0], csp0.baseY, zCoords[iz0], {
                        gridLabel: xLabels[ix0] + '-' + zLabels[iz0],
                        levelName: Math.abs(csp0.baseY - baseLv.elevation) < 1e-3 ? baseLv.name : ('Custom Base EL ' + csp0.baseY + 'm'),
                        isSupport: true
                    });
                }
            }
        }

        // 2. Columns across stories (per-column Base/Top overrides + deletions + split cleanly at all H-bracing elevations)
        for (var ix = 0; ix < xCoords.length; ix++) {
            for (var iz = 0; iz < zCoords.length; iz++) {
                var csp = getColSpan(ix, iz);
                var gLbl = xLabels[ix] + '-' + zLabels[iz];
                colInfoList.push({
                    key: gLbl, ix: ix, iz: iz, x: xCoords[ix], z: zCoords[iz],
                    baseY: csp.baseY, topY: csp.topY, defBase: csp.defBase, defTop: csp.defTop,
                    height: r(csp.topY - csp.baseY, 3), hasOverride: csp.hasOverride, deleted: csp.deleted
                });
                if (csp.deleted) continue;
                var yList = [csp.baseY, csp.topY];
                var colSteppedHere = isColStepped(ix, iz) && scStepElev > csp.baseY + 0.05 && scStepElev < csp.topY - 0.05;
                var offZStep = colSteppedHere ? getColStepOffZ(ix, iz) : 0;
                if (colSteppedHere) {
                    yList.push(scStepElev);
                    steppedColCount++;
                }
                for (var li = 1; li < activeLevels.length; li++) {
                    var lvT = activeLevels[li];
                    if (colAllowed(lvT, ix, iz) && lvT.elevation > csp.baseY + 1e-4 && lvT.elevation < csp.topY - 1e-4) {
                        yList.push(lvT.elevation);
                    }
                    var sMap = colSplitsByStory[li];
                    if (sMap && sMap[ix + '-' + iz]) {
                        sMap[ix + '-' + iz].forEach(function (yv) {
                            if (yv > csp.baseY + 1e-4 && yv < csp.topY - 1e-4) yList.push(yv);
                        });
                    }
                }
                yList = Array.from(new Set(yList.map(function (v) { return r(v, 4); }))).sort(function (a, b) { return a - b; });
                for (var ci = 0; ci < yList.length - 1; ci++) {
                    var y1 = yList[ci], y2 = yList[ci + 1];
                    if (y2 - y1 < 1e-4) continue;
                    var isUpperSeg = colSteppedHere && y1 >= scStepElev - 1e-4;
                    var zSeg = isUpperSeg ? r(zCoords[iz] + offZStep, 4) : zCoords[iz];
                    var segSec = isUpperSeg ? scUpperSec : secs.column;
                    var lvMatch = activeLevels.find(function (l) { return Math.abs(l.elevation - y2) < 0.05; });
                    var nS1 = getNode(xCoords[ix], y1, zSeg, { gridLabel: gLbl, levelName: ci === 0 ? 'Base' : (lvMatch ? lvMatch.name : 'Col Split'), isSupport: ci === 0 });
                    var nS2 = getNode(xCoords[ix], y2, zSeg, { gridLabel: gLbl, levelName: lvMatch ? lvMatch.name : ('EL ' + y2 + 'm') });
                    addMem(nS1, nS2, {
                        kind: isUpperSeg ? 'column_upper' : 'column',
                        levelName: lvMatch ? lvMatch.name : ('EL ' + y2 + 'm'),
                        gridInfo: gLbl + (isUpperSeg ? ' (Upper)' : (colSteppedHere ? ' (Lower)' : '')),
                        section: segSec, dMm: segSec.dMm, bfMm: segSec.bfMm, beta: segSec.beta || 0
                    });
                }
                // Rigid step cap-plate link connecting lower & shifted upper column shafts at stepElevM
                if (colSteppedHere && Math.abs(offZStep) > 0.005) {
                    var nStepLow = getNode(xCoords[ix], scStepElev, zCoords[iz], { gridLabel: gLbl, levelName: 'Step EL ' + scStepElev + 'm' });
                    var nStepUp = getNode(xCoords[ix], scStepElev, r(zCoords[iz] + offZStep, 4), { gridLabel: gLbl, levelName: 'Step EL ' + scStepElev + 'm' });
                    addMem(nStepLow, nStepUp, {
                        kind: 'column_step_link', dir: 'Z',
                        levelName: 'Step EL ' + scStepElev + 'm',
                        gridInfo: gLbl + ' (Step Cap)',
                        section: secs.column, dMm: secs.column.dMm, bfMm: secs.column.bfMm, beta: 0, isTruss: false
                    });
                }
            }
        }

        // 3. Beams, Secondary Beams, Deck Plates & Horizontal Plan Bracing
        var secDir = fr.secBeamDir || 'Z';
        var secEnabled = (fr.secBeamsEnabled !== undefined) ? Boolean(fr.secBeamsEnabled) : (secDir !== 'none');
        var secFallback = Math.max(0, parseInt(fr.secBeamsPerBay, 10) || 0);
        var secCntZ = (secEnabled && (secDir === 'Z' || secDir === 'both'))
            ? Math.max(0, parseInt(fr.secBeamsCountZ !== undefined ? fr.secBeamsCountZ : secFallback, 10) || 0)
            : 0;
        var secCntX = (secEnabled && (secDir === 'X' || secDir === 'both'))
            ? Math.max(0, parseInt(fr.secBeamsCountX !== undefined ? fr.secBeamsCountX : secFallback, 10) || 0)
            : 0;
        var hasAnySec = (secCntZ > 0 || secCntX > 0);

        // Identify target roof truss level early so Main Roof beams & slab are omitted when Roof Truss is enabled!
        var trussCfgEarly = project.truss || {};
        var trussTargetLv = null;
        if (trussCfgEarly.enabled && zCoords.length >= 2) {
            var roofCandsEarly = activeLevels.filter(function (l) { return l.category === 'roof'; });
            trussTargetLv = (trussCfgEarly.targetLevelId ? activeLevels.find(function (l) { return l.id === trussCfgEarly.targetLevelId; }) : null) ||
                            (roofCandsEarly.length ? roofCandsEarly[roofCandsEarly.length - 1] : activeLevels[activeLevels.length - 1]);
            if (trussTargetLv && trussTargetLv.category === 'base') trussTargetLv = null;
        }
        function isMainRoofTrussLevel(lv) {
            return Boolean(trussTargetLv && lv && lv.id === trussTargetLv.id && lv.category === 'roof' && lv.roofType !== 'other');
        }

        activeLevels.forEach(function (lv, lvIdx) {
            if (!lv.hasBeams || lvIdx === 0) return;
            // On Main Roof with Roof Truss enabled: omit roof beams, secondary beams & slab (purlins replace them over the truss!)
            if (isMainRoofTrussLevel(lv)) return;
            var rg = rangeFor(lv);
            var y = lv.elevation;
            var xSplits = xCoords.map(function () { return []; });
            var zSplits = zCoords.map(function () { return []; });

            // Precompute secondary stations inside each bay (supports Along X, Along Z, or Both X & Z)
            if (hasAnySec) {
                for (var bx = rg.x.min; bx < rg.x.max; bx++) {
                    for (var bz = rg.z.min; bz < rg.z.max; bz++) {
                        if (secCntZ > 0) {
                            for (var k = 1; k <= secCntZ; k++) {
                                var sx = r(xCoords[bx] + ((xCoords[bx + 1] - xCoords[bx]) * k) / (secCntZ + 1), 4);
                                zSplits[bz].push(sx); zSplits[bz + 1].push(sx);
                            }
                        }
                        if (secCntX > 0) {
                            for (var k2 = 1; k2 <= secCntX; k2++) {
                                var sz = r(zCoords[bz] + ((zCoords[bz + 1] - zCoords[bz]) * k2) / (secCntX + 1), 4);
                                xSplits[bx].push(sz); xSplits[bx + 1].push(sz);
                            }
                        }
                    }
                }
            }
            // Ensure main beam splits at mid-span for Chevron / V-bracing apex nodes (when apex lands on main beam)
            var fhbSplit = levelFrameHBrace[lvIdx];
            if (fr.verticalBracing === 'chevron' && braceBays.length > 0 && !(fhbSplit && fhbSplit.isDropped)) {
                braceBays.forEach(function (bi) {
                    if (bi < rg.x.min || bi >= rg.x.max) return;
                    var midX = r((xCoords[bi] + xCoords[bi + 1]) * 0.5, 4);
                    for (var rz = rg.z.min; rz <= rg.z.max; rz++) {
                        if (braceRowSet[rz] && colAllowed(lv, bi, rz) && colAllowed(lv, bi + 1, rz)) {
                            zSplits[rz].push(midX);
                        }
                    }
                });
            }

            var lvOpenings = activeOpenings.filter(function (op) { return levelMatchesOpening(lv, op); });

            // Compute surviving column lists per grid row (X) and column (Z) so deleting an interior
            // column merges the main beam continuously to the next surviving column, while deleting an
            // edge/corner column cleanly drops the unsupported outer bay.
            var survXByZ = {};
            var xCovered = []; // xCovered[iz][bx] = true if a main X-beam spans bay [bx, bx+1] along row iz
            for (var izC = 0; izC < zCoords.length; izC++) xCovered.push([]);
            var xMergedSpansByZ = {};
            for (var izS = rg.z.min; izS <= rg.z.max; izS++) {
                var sxList = [];
                for (var ixS = rg.x.min; ixS <= rg.x.max; ixS++) {
                    if (!isColDeleted(ixS, izS)) sxList.push(ixS);
                }
                survXByZ[izS] = sxList;
                var xSpans = [];
                for (var skX = 0; skX < sxList.length - 1; skX++) {
                    var iA = sxList[skX], iB = sxList[skX + 1];
                    xSpans.push([iA, iB]);
                    for (var cbX = iA; cbX < iB; cbX++) xCovered[izS][cbX] = true;
                }
                xMergedSpansByZ[izS] = xSpans;
            }

            var survZByX = {};
            var zCovered = []; // zCovered[ix][bz] = true if a main Z-beam spans bay [bz, bz+1] along grid ix
            for (var ixC = 0; ixC < xCoords.length; ixC++) zCovered.push([]);
            var zMergedSpansByX = {};
            for (var ixS2 = rg.x.min; ixS2 <= rg.x.max; ixS2++) {
                var szList = [];
                for (var izS2 = rg.z.min; izS2 <= rg.z.max; izS2++) {
                    if (!isColDeleted(ixS2, izS2)) szList.push(izS2);
                }
                survZByX[ixS2] = szList;
                var zSpans = [];
                for (var skZ = 0; skZ < szList.length - 1; skZ++) {
                    var jA = szList[skZ], jB = szList[skZ + 1];
                    zSpans.push([jA, jB]);
                    for (var cbZ = jA; cbZ < jB; cbZ++) zCovered[ixS2][cbZ] = true;
                }
                zMergedSpansByX[ixS2] = zSpans;
            }

            // A bay cell [px, px+1] x [pz, pz+1] is enclosed between surviving (or merged) main beams
            function isCellEnclosedByBeams(px, pz) {
                var xEnc = false;
                if (xCovered[pz][px] && xCovered[pz + 1][px]) {
                    var l = px;
                    while (l > rg.x.min && !zCovered[l][pz] && xCovered[pz][l - 1] && xCovered[pz + 1][l - 1]) l--;
                    var rt = px + 1;
                    while (rt < rg.x.max && !zCovered[rt][pz] && xCovered[pz][rt] && xCovered[pz + 1][rt]) rt++;
                    if (zCovered[l][pz] && zCovered[rt][pz]) xEnc = true;
                }
                var zEnc = false;
                if (zCovered[px][pz] && zCovered[px + 1][pz]) {
                    var u = pz;
                    while (u > rg.z.min && !xCovered[u][px] && zCovered[px][u - 1] && zCovered[px + 1][u - 1]) u--;
                    var dn = pz + 1;
                    while (dn < rg.z.max && !xCovered[dn][px] && zCovered[px][dn] && zCovered[px + 1][dn]) dn++;
                    if (xCovered[u][px] && xCovered[dn][px]) zEnc = true;
                }
                return xEnc || zEnc;
            }

            // Reset secondary splits so only ENCLOSED bays generate secondary beams & beam split nodes
            xSplits = xCoords.map(function () { return []; });
            zSplits = zCoords.map(function () { return []; });
            if (hasAnySec) {
                for (var bxE = rg.x.min; bxE < rg.x.max; bxE++) {
                    for (var bzE = rg.z.min; bzE < rg.z.max; bzE++) {
                        if (!isCellEnclosedByBeams(bxE, bzE)) continue;
                        if (secCntZ > 0) {
                            for (var ke = 1; ke <= secCntZ; ke++) {
                                var sxe = r(xCoords[bxE] + ((xCoords[bxE + 1] - xCoords[bxE]) * ke) / (secCntZ + 1), 4);
                                zSplits[bzE].push(sxe); zSplits[bzE + 1].push(sxe);
                            }
                        }
                        if (secCntX > 0) {
                            var bzLoE = getColZAtElev(bxE, bzE, y), bzHiE = getColZAtElev(bxE, bzE + 1, y);
                            for (var ke2 = 1; ke2 <= secCntX; ke2++) {
                                var sze = r(bzLoE + ((bzHiE - bzLoE) * ke2) / (secCntX + 1), 4);
                                xSplits[bxE].push(sze); xSplits[bxE + 1].push(sze);
                            }
                        }
                    }
                }
            }
            // Re-apply Chevron mid-span split on surviving non-dropped bays
            if (fr.verticalBracing === 'chevron' && braceBays.length > 0 && !(fhbSplit && fhbSplit.isDropped)) {
                braceBays.forEach(function (bi) {
                    if (bi < rg.x.min || bi >= rg.x.max) return;
                    var midX = r((xCoords[bi] + xCoords[bi + 1]) * 0.5, 4);
                    for (var rz = rg.z.min; rz <= rg.z.max; rz++) {
                        if (braceRowSet[rz] && xCovered[rz][bi] && colAllowed(lv, bi, rz) && colAllowed(lv, bi + 1, rz)) {
                            zSplits[rz].push(midX);
                        }
                    }
                });
            }
            // Ensure merged X and Z main beams crossing over a deleted interior column share an exact node
            for (var cxI = rg.x.min + 1; cxI < rg.x.max; cxI++) {
                for (var czI = rg.z.min + 1; czI < rg.z.max; czI++) {
                    if (!isColDeleted(cxI, czI)) continue;
                    var crossX = Boolean(xCovered[czI][cxI - 1] && xCovered[czI][cxI]);
                    var crossZ = Boolean(zCovered[cxI][czI - 1] && zCovered[cxI][czI]);
                    if (crossX && crossZ) {
                        zSplits[czI].push(xCoords[cxI]);
                        xSplits[cxI].push(zCoords[czI]);
                    }
                }
            }

            // Main Beams along X (merged continuously between surviving columns; follows stepped column Z above stepElevM!)
            for (var iz = rg.z.min; iz <= rg.z.max; iz++) {
                var mSpansX = xMergedSpansByZ[iz] || [];
                for (var msx = 0; msx < mSpansX.length; msx++) {
                    var ixA = mSpansX[msx][0], ixB = mSpansX[msx][1];
                    var z = getColZAtElev(ixA, iz, y);
                    var segsX = clipSpanAgainstOpenings(false, z, xCoords[ixA], xCoords[ixB], lvOpenings, zSplits[iz]);
                    var gLblX = zLabels[iz] + ':' + xLabels[ixA] + '-' + xLabels[ixB] + (ixB - ixA > 1 ? ' (merged)' : '');
                    for (var s = 0; s < segsX.length; s++) {
                        var na = getNode(segsX[s][0], y, z, { levelName: lv.name });
                        var nb = getNode(segsX[s][1], y, z, { levelName: lv.name });
                        addMem(na, nb, {
                            kind: 'main_beam', dir: 'X', levelName: lv.name, gridInfo: gLblX,
                            section: secs.mainBeamX, dMm: secs.mainBeamX.dMm, bfMm: secs.mainBeamX.bfMm, beta: 0
                        });
                    }
                }
            }
            // Main Beams along Z (merged continuously between surviving columns; follows stepped column Z above stepElevM!)
            for (var ix2 = rg.x.min; ix2 <= rg.x.max; ix2++) {
                var x = xCoords[ix2];
                var mSpansZ = zMergedSpansByX[ix2] || [];
                for (var msz = 0; msz < mSpansZ.length; msz++) {
                    var izA = mSpansZ[msz][0], izB = mSpansZ[msz][1];
                    var zStartEff = getColZAtElev(ix2, izA, y);
                    var zEndEff = getColZAtElev(ix2, izB, y);
                    var segsZ = clipSpanAgainstOpenings(true, x, zStartEff, zEndEff, lvOpenings, xSplits[ix2]);
                    var gLblZ = xLabels[ix2] + ':' + zLabels[izA] + '-' + zLabels[izB] + (izB - izA > 1 ? ' (merged)' : '');
                    for (var szIdx = 0; szIdx < segsZ.length; szIdx++) {
                        var naz = getNode(x, y, segsZ[szIdx][0], { levelName: lv.name });
                        var nbz = getNode(x, y, segsZ[szIdx][1], { levelName: lv.name });
                        addMem(naz, nbz, {
                            kind: 'main_beam', dir: 'Z', levelName: lv.name, gridInfo: gLblZ,
                            section: secs.mainBeamZ, dMm: secs.mainBeamZ.dMm, bfMm: secs.mainBeamZ.bfMm, beta: 0
                        });
                    }
                }
            }
            // Secondary Beams (optional; supports Along X, Along Z, or Both X & Z; clipped around openings & split at crossings!)
            function addClippedSecBeam(isAlongZ, fixedCoord, cStart, cEnd, gridInfo, extraSplits) {
                var segs = clipSpanAgainstOpenings(isAlongZ, fixedCoord, cStart, cEnd, lvOpenings, extraSplits || null);
                for (var ci = 0; ci < segs.length; ci++) {
                    var a0 = segs[ci][0], b0 = segs[ci][1];
                    var n1 = isAlongZ ? getNode(fixedCoord, y, a0, { levelName: lv.name }) : getNode(a0, y, fixedCoord, { levelName: lv.name });
                    var n2 = isAlongZ ? getNode(fixedCoord, y, b0, { levelName: lv.name }) : getNode(b0, y, fixedCoord, { levelName: lv.name });
                    addMem(n1, n2, {
                        kind: 'secondary_beam', dir: isAlongZ ? 'Z' : 'X', levelName: lv.name, gridInfo: gridInfo,
                        section: secs.secBeam, dMm: secs.secBeam.dMm, bfMm: secs.secBeam.bfMm, beta: 0,
                        releasePinned: Boolean(fr.releaseSecBeams)
                    });
                }
            }
            if (hasAnySec) {
                for (var sbX = rg.x.min; sbX < rg.x.max; sbX++) {
                    for (var sbZ = rg.z.min; sbZ < rg.z.max; sbZ++) {
                        if (!isCellEnclosedByBeams(sbX, sbZ)) continue;
                        var sbZLo = getColZAtElev(sbX, sbZ, y), sbZHi = getColZAtElev(sbX, sbZ + 1, y);
                        var bayXStations = [];
                        var bayZStations = [];
                        for (var sk = 1; sk <= secCntZ; sk++) {
                            bayXStations.push(r(xCoords[sbX] + ((xCoords[sbX + 1] - xCoords[sbX]) * sk) / (secCntZ + 1), 4));
                        }
                        for (var sk2 = 1; sk2 <= secCntX; sk2++) {
                            bayZStations.push(r(sbZLo + ((sbZHi - sbZLo) * sk2) / (secCntX + 1), 4));
                        }
                        bayXStations.forEach(function (xx) {
                            addClippedSecBeam(true, xx, sbZLo, sbZHi, 'SB-' + xLabels[sbX] + '-' + xLabels[sbX + 1], bayZStations);
                        });
                        bayZStations.forEach(function (zz) {
                            addClippedSecBeam(false, zz, xCoords[sbX], xCoords[sbX + 1], 'SB-' + zLabels[sbZ] + '-' + zLabels[sbZ + 1], bayXStations);
                        });
                    }
                }
            }
            // Opening trimmer edge beams (frame rectangular or arbitrary polygon cutout boundaries cleanly)
            var lvMinX = xCoords[rg.x.min], lvMaxX = xCoords[rg.x.max];
            var lvMinZ = zCoords[rg.z.min], lvMaxZ = zCoords[rg.z.max];
            lvOpenings.forEach(function (op) {
                if (!op.trimBeams) return;
                var trMeta = {
                    kind: 'secondary_beam', levelName: lv.name, gridInfo: 'TRIM ' + op.label,
                    section: secs.secBeam, dMm: secs.secBeam.dMm, bfMm: secs.secBeam.bfMm, beta: 0,
                    releasePinned: Boolean(fr.releaseSecBeams)
                };
                if (op.isPoly) {
                    for (var ei = 0; ei < op.points.length; ei++) {
                        var pa = op.points[ei], pb = op.points[(ei + 1) % op.points.length];
                        var ex1 = Math.max(lvMinX, Math.min(lvMaxX, pa.x));
                        var ez1 = Math.max(lvMinZ, Math.min(lvMaxZ, pa.z));
                        var ex2 = Math.max(lvMinX, Math.min(lvMaxX, pb.x));
                        var ez2 = Math.max(lvMinZ, Math.min(lvMaxZ, pb.z));
                        if (Math.hypot(ex2 - ex1, ez2 - ez1) < 0.05) continue;
                        var nA = getNode(ex1, y, ez1, { levelName: lv.name });
                        var nB = getNode(ex2, y, ez2, { levelName: lv.name });
                        var edgeDir = Math.abs(ex2 - ex1) >= Math.abs(ez2 - ez1) ? 'X' : 'Z';
                        addMem(nA, nB, Object.assign({ dir: edgeDir }, trMeta));
                    }
                    return;
                }
                var ox1 = Math.max(lvMinX, op.xMin), ox2 = Math.min(lvMaxX, op.xMax);
                var oz1 = Math.max(lvMinZ, op.zMin), oz2 = Math.min(lvMaxZ, op.zMax);
                if (ox2 - ox1 < 0.05 || oz2 - oz1 < 0.05) return;
                var c1 = getNode(ox1, y, oz1, { levelName: lv.name });
                var c2 = getNode(ox2, y, oz1, { levelName: lv.name });
                var c3 = getNode(ox2, y, oz2, { levelName: lv.name });
                var c4 = getNode(ox1, y, oz2, { levelName: lv.name });
                addMem(c1, c2, Object.assign({ dir: 'X' }, trMeta));
                addMem(c2, c3, Object.assign({ dir: 'Z' }, trMeta));
                addMem(c3, c4, Object.assign({ dir: 'X' }, trMeta));
                addMem(c4, c1, Object.assign({ dir: 'Z' }, trMeta));
            });
            // Deck / Composite Slab Plates (only inside enclosed beam bays; merges seamlessly when an edge column beam is dropped; split around openings!)
            if (fr.deckPlateEnabled && lv.hasDeck && Number(lv.deckThkMm) > 0) {
                var emittedCell = Object.create(null);
                for (var pz = rg.z.min; pz < rg.z.max; pz++) {
                    var px = rg.x.min;
                    while (px < rg.x.max) {
                        if (!isCellEnclosedByBeams(px, pz) || emittedCell[px + '-' + pz]) { px++; continue; }
                        // Merge horizontally across any missing internal Z-beam when no secondary beams split the bay
                        var pxEnd = px + 1;
                        if (!hasAnySec) {
                            while (pxEnd < rg.x.max && !zCovered[pxEnd][pz] && isCellEnclosedByBeams(pxEnd, pz)) {
                                pxEnd++;
                            }
                        }
                        // Merge vertically across any missing internal X-beam when no secondary beams split the bay
                        var pzEnd = pz + 1;
                        if (pxEnd === px + 1 && !hasAnySec) {
                            while (pzEnd < rg.z.max && !xCovered[pzEnd][px] && isCellEnclosedByBeams(px, pzEnd)) {
                                pzEnd++;
                            }
                        }
                        for (var mxC = px; mxC < pxEnd; mxC++) {
                            for (var mzC = pz; mzC < pzEnd; mzC++) emittedCell[mxC + '-' + mzC] = true;
                        }
                        var xLoP = xCoords[px], xHiP = xCoords[pxEnd];
                        var zLoP = getColZAtElev(px, pz, y), zHiP = getColZAtElev(px, pzEnd, y);
                        var subX = [xLoP, xHiP];
                        var subZ = [zLoP, zHiP];
                        if (secCntZ > 0) {
                            for (var pk = 1; pk <= secCntZ; pk++) subX.push(r(xLoP + ((xHiP - xLoP) * pk) / (secCntZ + 1), 4));
                        }
                        if (secCntX > 0) {
                            for (var pk2 = 1; pk2 <= secCntX; pk2++) subZ.push(r(zLoP + ((zHiP - zLoP) * pk2) / (secCntX + 1), 4));
                        }
                        lvOpenings.forEach(function (op) {
                            if (op.isPoly) {
                                op.points.forEach(function (pt) {
                                    if (pt.x > xLoP + 0.01 && pt.x < xHiP - 0.01) subX.push(pt.x);
                                    if (pt.z > zLoP + 0.01 && pt.z < zHiP - 0.01) subZ.push(pt.z);
                                });
                            } else {
                                if (op.xMin > xLoP + 0.01 && op.xMin < xHiP - 0.01) subX.push(op.xMin);
                                if (op.xMax > xLoP + 0.01 && op.xMax < xHiP - 0.01) subX.push(op.xMax);
                                if (op.zMin > zLoP + 0.01 && op.zMin < zHiP - 0.01) subZ.push(op.zMin);
                                if (op.zMax > zLoP + 0.01 && op.zMax < zHiP - 0.01) subZ.push(op.zMax);
                            }
                        });
                        subX = Array.from(new Set(subX.map(function (v) { return r(v, 4); }))).sort(function (a, b) { return a - b; });
                        subZ = Array.from(new Set(subZ.map(function (v) { return r(v, 4); }))).sort(function (a, b) { return a - b; });
                        for (var xi = 0; xi < subX.length - 1; xi++) {
                            for (var zi = 0; zi < subZ.length - 1; zi++) {
                                var cx = (subX[xi] + subX[xi + 1]) * 0.5;
                                var cz = (subZ[zi] + subZ[zi + 1]) * 0.5;
                                var inOpening = lvOpenings.some(function (op) {
                                    return pointInOpeningStrict(cx, cz, op, 0.01);
                                });
                                if (inOpening) continue;
                                var p1 = getNode(subX[xi], y, subZ[zi]);
                                var p2 = getNode(subX[xi], y, subZ[zi + 1]);
                                var p3 = getNode(subX[xi + 1], y, subZ[zi + 1]);
                                var p4 = getNode(subX[xi + 1], y, subZ[zi]);
                                var pgk = makePlateKey([p1, p2, p3, p4]);
                                if (removedPlates[pgk]) continue;
                                plates.push({ id: nextP++, geomKey: pgk, nodes: [p1.id, p2.id, p3.id, p4.id], thicknessMm: Number(lv.deckThkMm), levelName: lv.name, isRoof: lv.category === 'roof' });
                            }
                        }
                        px = pxEnd;
                    }
                }
            }
            // Horizontal Plan Bracing on Roof & Floor levels inside braced bays
            var hb = levelHBrace[lvIdx];
            if (hb) {
                var yH = hb.yH;
                var dropSuffix = hb.isDropped ? (' (-' + Math.round(hb.dropMm) + 'mm TOS)') : '';
                var tosOffMm = hb.isDropped ? -Math.round(hb.dropMm) : 0;
                braceBays.forEach(function (bi) {
                    if (bi < rg.x.min || bi >= rg.x.max) return;
                    for (var bz2 = rg.z.min; bz2 < rg.z.max; bz2++) {
                        if (!colAllowed(lv, bi, bz2) || !colAllowed(lv, bi + 1, bz2) ||
                            !colAllowed(lv, bi, bz2 + 1) || !colAllowed(lv, bi + 1, bz2 + 1)) continue;
                        var hx1 = xCoords[bi], hx2 = xCoords[bi + 1];
                        var hz1 = getColZAtElev(bi, bz2, yH), hz2 = getColZAtElev(bi + 1, bz2 + 1, yH);
                        var d1Blocked = lvOpenings.some(function (op) { return segEntersRectInterior(hx1, hz1, hx2, hz2, op, 0.02); });
                        var d2Blocked = lvOpenings.some(function (op) { return segEntersRectInterior(hx2, hz1, hx1, hz2, op, 0.02); });
                        if (d1Blocked && d2Blocked) continue;
                        var hbMeta = {
                            kind: 'bracing_horiz',
                            levelName: lv.name,
                            tosOffsetMm: tosOffMm,
                            gridInfo: 'H-BR ' + xLabels[bi] + '-' + xLabels[bi + 1] + dropSuffix,
                            section: secs.bracingHoriz,
                            dMm: secs.bracingHoriz.dMm,
                            bfMm: secs.bracingHoriz.bfMm,
                            isTruss: true
                        };
                        if (!d1Blocked) {
                            var h1 = getNode(hx1, yH, hz1, { levelName: lv.name });
                            var h2 = getNode(hx2, yH, hz2, { levelName: lv.name });
                            addMem(h1, h2, hbMeta);
                        }
                        if (!d2Blocked) {
                            var h3 = getNode(hx2, yH, hz1, { levelName: lv.name });
                            var h4 = getNode(hx1, yH, hz2, { levelName: lv.name });
                            addMem(h3, h4, hbMeta);
                        }
                    }
                });
            }
        });

        // 3B. Main Frame Horizontal Bracings (vertical X-Y elevation plane, ALL along building length).
        // Placed at ALL levels where vertical bracings meet (250 mm below floor TOS when V-bracing is between floors).
        // In V-braced bays without a main beam at that elevation, splits at midpoint with outer ends pinned
        // (START/END MY MZ) so the V-brace apex connects cleanly with full out-of-plane Z stiffness.
        var braceBaySet = Object.create(null);
        braceBays.forEach(function (b) { braceBaySet[b] = true; });

        Object.keys(levelFrameHBrace).forEach(function (idxStr) {
            var lvIdx = parseInt(idxStr, 10);
            var lv = activeLevels[lvIdx];
            var fhb = levelFrameHBrace[lvIdx];
            var rg = rangeFor(lv);
            var yF = fhb.yH;
            var dropSuffix = fhb.isDropped ? (' (-' + Math.round(fhb.dropMm) + 'mm TOS)') : '';
            var tosOffMm = fhb.isDropped ? -Math.round(fhb.dropMm) : 0;

            var lvFOpenings = activeOpenings.filter(function (op) { return levelMatchesOpening(lv, op); });
            for (var bi = 0; bi < xCoords.length - 1; bi++) {
                if (!hBraceBaySet[bi]) continue;
                for (var rz = 0; rz < zCoords.length; rz++) {
                    if (!hBraceRowSet[rz]) continue;
                    if (isColDeleted(bi, rz) || isColDeleted(bi + 1, rz)) continue;
                    if (!colAllowed(lv, bi, rz) || !colAllowed(lv, bi + 1, rz)) continue;
                    // Check if a main beam already spans this bay at the exact same elevation (e.g. non-dropped level with beams)
                    var hasBeamInBay = !fhb.isDropped && lv.hasBeams &&
                        bi >= rg.x.min && bi < rg.x.max &&
                        rz >= rg.z.min && rz <= rg.z.max;
                    if (hasBeamInBay) continue;

                    var fZ1 = getColZAtElev(bi, rz, yF), fZ2 = getColZAtElev(bi + 1, rz, yF);
                    var fMidX = (xCoords[bi] + xCoords[bi + 1]) * 0.5;
                    var fSplits = (fhb.splitBracedMid && braceBaySet[bi] && braceRowSet[rz]) ? [fMidX] : null;
                    var fSegs = clipSpanAgainstOpenings(false, fZ1, xCoords[bi], xCoords[bi + 1], lvFOpenings, fSplits);
                    if (!fSegs.length) continue;

                    var fLabel = 'MF-HBR ' + zLabels[rz] + ':' + xLabels[bi] + '-' + xLabels[bi + 1] + dropSuffix;
                    var baseFMeta = {
                        kind: 'bracing_horiz_frame',
                        dir: 'X',
                        row: zLabels[rz],
                        levelName: lv.name,
                        tosOffsetMm: tosOffMm,
                        gridInfo: fLabel,
                        section: secs.bracingHoriz,
                        dMm: secs.bracingHoriz.dMm,
                        bfMm: secs.bracingHoriz.bfMm,
                        isTruss: false
                    };
                    if (fSplits && fSegs.length === 2 && Math.abs(fSegs[0][0] - xCoords[bi]) < 0.02 && Math.abs(fSegs[1][1] - xCoords[bi + 1]) < 0.02) {
                        var nFL = getNode(xCoords[bi], yF, fZ1, { levelName: lv.name });
                        var nFMid = getNode(fMidX, yF, r((fZ1 + fZ2) * 0.5, 4), { levelName: lv.name });
                        var nFR = getNode(xCoords[bi + 1], yF, fZ2, { levelName: lv.name });
                        addMem(nFL, nFMid, Object.assign({}, baseFMeta, { releaseStart: 'MY MZ' }));
                        addMem(nFMid, nFR, Object.assign({}, baseFMeta, { releaseEnd: 'MY MZ' }));
                    } else {
                        for (var fsi = 0; fsi < fSegs.length; fsi++) {
                            var nfA = getNode(fSegs[fsi][0], yF, fZ1, { levelName: lv.name });
                            var nfB = getNode(fSegs[fsi][1], yF, fZ2, { levelName: lv.name });
                            addMem(nfA, nfB, Object.assign({}, baseFMeta, { releasePinned: true }));
                        }
                    }
                }
            }
        });

        // 3B-ii. Intermediate Main Frame Horizontal Bracings (Rule 3: keep vertical bracing within 30°–60°).
        Object.keys(midSplitByStory).forEach(function (idxStr) {
            var lvIdx = parseInt(idxStr, 10);
            var lvTop = activeLevels[lvIdx];
            var ms = midSplitByStory[lvIdx];
            ms.midYs.forEach(function (yM) {
                for (var bi = 0; bi < xCoords.length - 1; bi++) {
                    if (!hBraceBaySet[bi]) continue;
                    for (var rz = 0; rz < zCoords.length; rz++) {
                        if (!hBraceRowSet[rz]) continue;
                        if (isColDeleted(bi, rz) || isColDeleted(bi + 1, rz)) continue;
                        if (!colAllowed(lvTop, bi, rz) || !colAllowed(lvTop, bi + 1, rz)) continue;
                        var mZL = getColZAtElev(bi, rz, yM), mZR = getColZAtElev(bi + 1, rz, yM);
                        var nML = getNode(xCoords[bi], yM, mZL, { levelName: 'Mid H-BR EL ' + fmtNum(yM, 2) + 'm' });
                        var nMR = getNode(xCoords[bi + 1], yM, mZR, { levelName: 'Mid H-BR EL ' + fmtNum(yM, 2) + 'm' });
                        var mMeta = {
                            kind: 'bracing_horiz_frame',
                            dir: 'X',
                            row: zLabels[rz],
                            levelName: 'Mid H-BR (' + lvTop.name + ')',
                            tosOffsetMm: 0,
                            gridInfo: 'MID-HBR ' + zLabels[rz] + ':' + xLabels[bi] + '-' + xLabels[bi + 1] + ' (' + ms.subAngleDeg + '°)',
                            section: secs.bracingHoriz,
                            dMm: secs.bracingHoriz.dMm,
                            bfMm: secs.bracingHoriz.bfMm,
                            isTruss: false
                        };
                        if (ms.splitBracedMid && braceBaySet[bi] && braceRowSet[rz]) {
                            var nMMid = getNode((xCoords[bi] + xCoords[bi + 1]) * 0.5, yM, zCoords[rz], { levelName: 'Mid H-BR EL ' + fmtNum(yM, 2) + 'm' });
                            addMem(nML, nMMid, Object.assign({}, mMeta, { releaseStart: 'MY MZ' }));
                            addMem(nMMid, nMR, Object.assign({}, mMeta, { releaseEnd: 'MY MZ' }));
                        } else {
                            addMem(nML, nMR, Object.assign({}, mMeta, { releasePinned: true }));
                        }
                    }
                }
            });
        });

        // 4. Vertical Bracings (X-Brace or Chevron) in selected X-bays along every Z row.
        //    Connects node-to-node between horizontal bracing work lines (TOS − 250 mm for all floors & roofs).
        //    If a story exceeds braceAngleMaxDeg (default 60°), splits into equal sub-tiers within 30°–60°.
        if (fr.verticalBracing && fr.verticalBracing !== 'none' && braceBays.length > 0) {
            var offZ = Math.abs(Number(fr.bracingOffsetZ) || 0);
            for (var vli = 1; vli < activeLevels.length; vli++) {
                var lb = activeLevels[vli - 1], lt = activeLevels[vli];
                var msStory = midSplitByStory[vli];
                var storyBotY = braceWorkElev[vli - 1] !== undefined ? braceWorkElev[vli - 1] : lb.elevation;
                var storyTopY = braceWorkElev[vli] !== undefined ? braceWorkElev[vli] : lt.elevation;
                var yChain = msStory ? [storyBotY].concat(msStory.midYs).concat([storyTopY]) : [storyBotY, storyTopY];
                var tiers = [];
                for (var ty = 0; ty < yChain.length - 1; ty++) {
                    tiers.push({
                        y1: yChain[ty],
                        y2: yChain[ty + 1],
                        tierTag: yChain.length > 2 ? ('T' + (ty + 1)) : ''
                    });
                }

                tiers.forEach(function (tr) {
                    braceBays.forEach(function (bi) {
                        for (var ri = 0; ri < activeBraceRows.length; ri++) {
                            var rz = activeBraceRows[ri];
                            if (!colAllowed(lt, bi, rz) || !colAllowed(lt, bi + 1, rz)) continue;
                            if (!colCoversElev(bi, rz, tr.y1) || !colCoversElev(bi + 1, rz, tr.y1) ||
                                !colCoversElev(bi, rz, tr.y2) || !colCoversElev(bi + 1, rz, tr.y2)) continue;
                            var zBL = getColZAtElev(bi, rz, tr.y1), zBR = getColZAtElev(bi + 1, rz, tr.y1);
                            var zTL = getColZAtElev(bi, rz, tr.y2), zTR = getColZAtElev(bi + 1, rz, tr.y2);
                            var nBL = getNode(xCoords[bi], tr.y1, zBL);
                            var nBR = getNode(xCoords[bi + 1], tr.y1, zBR);
                            var nTL = getNode(xCoords[bi], tr.y2, zTL);
                            var nTR = getNode(xCoords[bi + 1], tr.y2, zTR);
                            var tagSuffix = tr.tierTag ? (' ' + tr.tierTag) : '';
                            if (fr.verticalBracing === 'x_brace') {
                                addMem(nBL, nTR, { kind: 'bracing_vert', row: zLabels[rz], levelName: lt.name, gridInfo: 'V-BR ' + zLabels[rz] + ':' + xLabels[bi] + '-' + xLabels[bi + 1] + tagSuffix, section: secs.bracingVert, dMm: secs.bracingVert.dMm, bfMm: secs.bracingVert.bfMm, isTruss: true, offsetZ: -offZ });
                                addMem(nBR, nTL, { kind: 'bracing_vert', row: zLabels[rz], levelName: lt.name, gridInfo: 'V-BR ' + zLabels[rz] + ':' + xLabels[bi] + '-' + xLabels[bi + 1] + tagSuffix, section: secs.bracingVert, dMm: secs.bracingVert.dMm, bfMm: secs.bracingVert.bfMm, isTruss: true, offsetZ: offZ });
                            } else {
                                var nMid = getNode((xCoords[bi] + xCoords[bi + 1]) * 0.5, tr.y2, r((zTL + zTR) * 0.5, 4));
                                addMem(nBL, nMid, { kind: 'bracing_vert', row: zLabels[rz], levelName: lt.name, gridInfo: 'CH-BR ' + zLabels[rz] + ':' + xLabels[bi] + '-' + xLabels[bi + 1] + tagSuffix, section: secs.bracingVert, dMm: secs.bracingVert.dMm, bfMm: secs.bracingVert.bfMm, isTruss: true, offsetZ: -offZ });
                                addMem(nBR, nMid, { kind: 'bracing_vert', row: zLabels[rz], levelName: lt.name, gridInfo: 'CH-BR ' + zLabels[rz] + ':' + xLabels[bi] + '-' + xLabels[bi + 1] + tagSuffix, section: secs.bracingVert, dMm: secs.bracingVert.dMm, bfMm: secs.bracingVert.bfMm, isTruss: true, offsetZ: offZ });
                            }
                        }
                    });
                });
            }
        }

        // 4B. Transverse Industrial Roof Trusses (along Z-direction — Top 5 Industrial Types:
        //     1. Howe  2. Pratt  3. Warren  4. Fink (Belgian)  5. Subdivided Warren)
        //     When enabled on Main Roof: omits roof beams & slab, adds sloped purlins spaced at purlinSpacingM!
        var trussCfg = project.truss || {};
        var trussSummary = { enabled: Boolean(trussCfg.enabled), type: trussCfg.type || 'howe', count: 0, members: 0, purlins: 0, levelName: '', isMainRoof: false, purlinSpacingM: Number(trussCfg.purlinSpacingM) || 1.5 };
        if (trussCfg.enabled && zCoords.length >= 2 && trussTargetLv) {
            var tLv = trussTargetLv;
            var tIsMainRoof = isMainRoofTrussLevel(tLv);
            var tRg = rangeFor(tLv);
            var yBot = tLv.elevation;
            var zA = getColZAtElev(tRg.x.min, tRg.z.min, yBot);
            var zB = getColZAtElev(tRg.x.min, tRg.z.max, yBot);
            var tSpan = zB - zA;
            var tRise = Math.max(0.5, Number(trussCfg.riseM) || 2.5);
            var tType = trussCfg.type || 'howe';
            if (['howe', 'pratt', 'warren', 'fink', 'subdivided_warren'].indexOf(tType) === -1) tType = 'howe';
            var purlSpacing = Math.max(0.4, Math.min(6, Number(trussCfg.purlinSpacingM) || 1.5));

            // Panel stations along Z: priority = customPanelSpacings -> memberSpacingM -> panels
            var zStations = null;
            var rawCustomSp = String(trussCfg.customPanelSpacings || '').trim();
            if (rawCustomSp && (tType === 'howe' || tType === 'pratt' || tType === 'warren')) {
                var spArr = rawCustomSp.split(/[\s,;]+/).map(Number).filter(function (v) { return isFinite(v) && v > 0.1; });
                if (spArr.length >= 2) {
                    var sumSp = spArr.reduce(function (s, v) { return s + v; }, 0);
                    var scaleSp = tSpan / sumSp; // normalize cleanly onto exact building Z span
                    zStations = [r(zA, 4)];
                    var accZ = zA;
                    for (var csi = 0; csi < spArr.length; csi++) {
                        accZ += spArr[csi] * scaleSp;
                        zStations.push(r(csi === spArr.length - 1 ? zB : accZ, 4));
                    }
                }
            }
            var rawPanels;
            if (zStations) {
                rawPanels = zStations.length - 1;
            } else {
                var memSp = Number(trussCfg.memberSpacingM);
                if (isFinite(memSp) && memSp >= 0.4) {
                    rawPanels = Math.max(4, Math.min(24, Math.round(tSpan / memSp)));
                } else {
                    rawPanels = Math.max(4, Math.min(24, parseInt(trussCfg.panels, 10) || 8));
                }
                if (rawPanels % 2 !== 0) rawPanels++;
                zStations = [];
                for (var pIdx = 0; pIdx <= rawPanels; pIdx++) {
                    zStations.push(r(zA + (tSpan * pIdx) / rawPanels, 4));
                }
            }

            var xUpper = xLabels.map(function (l) { return String(l).trim().toUpperCase(); });
            var rawTX = String(trussCfg.xGrids || '').trim();
            var activeTX = [];
            if (!rawTX) {
                for (var txi = tRg.x.min; txi <= tRg.x.max; txi++) activeTX.push(txi);
            } else if (rawTX.toUpperCase() !== 'NONE') {
                rawTX.split(/[\s,;]+/).map(function (s) { return s.trim().toUpperCase(); }).filter(Boolean).forEach(function (lbl) {
                    var idx = xUpper.indexOf(lbl);
                    if (idx !== -1 && activeTX.indexOf(idx) === -1) activeTX.push(idx);
                });
                activeTX.sort(function (a, b) { return a - b; });
            }

            var tBotPts = [];
            var tTopPts = [];
            var tTopMainPts = null; // optional subset of main top-chord nodes for truss-to-truss plan bracing
            var tWebPairs = [];
            var tLabelMap = { howe: 'HOWE', pratt: 'PRATT', warren: 'WARREN', fink: 'FINK', subdivided_warren: 'SUB-WARREN' };

            if (tType === 'howe' || tType === 'pratt') {
                var zMidHP = (zA + zB) * 0.5;
                var halfSpan = Math.max(tSpan * 0.5, 1e-6);
                for (var p = 0; p < zStations.length; p++) {
                    var zp = zStations[p];
                    var distFrac = Math.max(0, 1 - Math.abs(zp - zMidHP) / halfSpan);
                    var ypTop = r(yBot + tRise * distFrac, 4);
                    tBotPts.push([zp, yBot]);
                    tTopPts.push([zp, ypTop]);
                }
                var nP = zStations.length - 1;
                for (var pv = 1; pv < nP; pv++) {
                    tWebPairs.push([tBotPts[pv][0], tBotPts[pv][1], tTopPts[pv][0], tTopPts[pv][1]]);
                }
                for (var pd = 1; pd < nP - 1; pd++) {
                    var midSegZ = (tBotPts[pd][0] + tBotPts[pd + 1][0]) * 0.5;
                    var onLeft = (midSegZ <= zMidHP + 1e-4);
                    if (tType === 'howe') {
                        if (onLeft) tWebPairs.push([tBotPts[pd][0], tBotPts[pd][1], tTopPts[pd + 1][0], tTopPts[pd + 1][1]]);
                        else        tWebPairs.push([tTopPts[pd][0], tTopPts[pd][1], tBotPts[pd + 1][0], tBotPts[pd + 1][1]]);
                    } else {
                        if (onLeft) tWebPairs.push([tTopPts[pd][0], tTopPts[pd][1], tBotPts[pd + 1][0], tBotPts[pd + 1][1]]);
                        else        tWebPairs.push([tBotPts[pd][0], tBotPts[pd][1], tTopPts[pd + 1][0], tTopPts[pd + 1][1]]);
                    }
                }
            } else if (tType === 'warren') {
                for (var wp = 0; wp < zStations.length; wp++) {
                    var wz = zStations[wp];
                    tBotPts.push([wz, yBot]);
                    tTopPts.push([wz, r(yBot + tRise, 4)]);
                }
                var nWP = zStations.length - 1;
                tWebPairs.push([tBotPts[0][0], tBotPts[0][1], tTopPts[0][0], tTopPts[0][1]]);
                tWebPairs.push([tBotPts[nWP][0], tBotPts[nWP][1], tTopPts[nWP][0], tTopPts[nWP][1]]);
                for (var wd = 0; wd < nWP; wd++) {
                    if (wd % 2 === 0) tWebPairs.push([tBotPts[wd][0], tBotPts[wd][1], tTopPts[wd + 1][0], tTopPts[wd + 1][1]]);
                    else              tWebPairs.push([tTopPts[wd][0], tTopPts[wd][1], tBotPts[wd + 1][0], tBotPts[wd + 1][1]]);
                }
            } else if (tType === 'fink') {
                var zMid = r((zA + zB) * 0.5, 4);
                [0, 1 / 6, 1 / 3, 0.5, 2 / 3, 5 / 6, 1].forEach(function (f) { tBotPts.push([r(zA + tSpan * f, 4), yBot]); });
                [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1].forEach(function (f) {
                    var tf = f <= 0.5 ? (f / 0.5) : ((1 - f) / 0.5);
                    tTopPts.push([r(zA + tSpan * f, 4), r(yBot + tRise * tf, 4)]);
                });
                tWebPairs.push([tBotPts[1][0], yBot, tTopPts[1][0], tTopPts[1][1]]);
                tWebPairs.push([tBotPts[1][0], yBot, tTopPts[2][0], tTopPts[2][1]]);
                tWebPairs.push([tBotPts[2][0], yBot, tTopPts[2][0], tTopPts[2][1]]);
                tWebPairs.push([tBotPts[2][0], yBot, tTopPts[3][0], tTopPts[3][1]]);
                tWebPairs.push([tBotPts[2][0], yBot, tTopPts[4][0], tTopPts[4][1]]);
                tWebPairs.push([zMid, yBot, tTopPts[4][0], tTopPts[4][1]]);
                tWebPairs.push([tBotPts[4][0], yBot, tTopPts[4][0], tTopPts[4][1]]);
                tWebPairs.push([tBotPts[4][0], yBot, tTopPts[5][0], tTopPts[5][1]]);
                tWebPairs.push([tBotPts[4][0], yBot, tTopPts[6][0], tTopPts[6][1]]);
                tWebPairs.push([tBotPts[5][0], yBot, tTopPts[6][0], tTopPts[6][1]]);
                tWebPairs.push([tBotPts[5][0], yBot, tTopPts[7][0], tTopPts[7][1]]);
            } else if (tType === 'subdivided_warren') {
                // Parallel-chord Subdivided Warren truss (exact match to user's reference drawing):
                // Each main V-unit spans 4 equal top-chord sub-panels with full vertical at trough
                // and sub-vertical + sub-diagonal meeting the midpoint of each main diagonal.
                var nUnits = Math.max(1, Math.round(rawPanels / 2));
                var unitW = tSpan / nUnits;
                var subW = unitW * 0.25;
                var yTopSW = r(yBot + tRise, 4);
                var yMidSW = r(yBot + tRise * 0.5, 4);
                tBotPts.push([r(zA, 4), yBot]);
                tTopPts.push([r(zA, 4), yTopSW]);
                tTopMainPts = [[r(zA, 4), yTopSW]];
                // End verticals
                tWebPairs.push([r(zA, 4), yBot, r(zA, 4), yTopSW]);
                tWebPairs.push([r(zB, 4), yBot, r(zB, 4), yTopSW]);
                for (var u = 0; u < nUnits; u++) {
                    var uz0 = r(zA + u * unitW, 4);
                    var uz1 = r(uz0 + subW, 4);
                    var uz2 = r(uz0 + 2 * subW, 4);
                    var uz3 = r(uz0 + 3 * subW, 4);
                    var uz4 = r(u === nUnits - 1 ? zB : (uz0 + unitW), 4);
                    tBotPts.push([uz2, yBot], [uz4, yBot]);
                    tTopPts.push([uz1, yTopSW], [uz2, yTopSW], [uz3, yTopSW], [uz4, yTopSW]);
                    tTopMainPts.push([uz2, yTopSW], [uz4, yTopSW]);
                    // Left main diagonal split at midpoint M1 = (uz1, yMidSW)
                    tWebPairs.push([uz0, yTopSW, uz1, yMidSW]);
                    tWebPairs.push([uz1, yMidSW, uz2, yBot]);
                    // Left sub-vertical & sub-diagonal to top of full vertical
                    tWebPairs.push([uz1, yMidSW, uz1, yTopSW]);
                    tWebPairs.push([uz1, yMidSW, uz2, yTopSW]);
                    // Full vertical at V-trough
                    tWebPairs.push([uz2, yBot, uz2, yTopSW]);
                    // Right main diagonal split at midpoint M2 = (uz3, yMidSW)
                    tWebPairs.push([uz2, yBot, uz3, yMidSW]);
                    tWebPairs.push([uz3, yMidSW, uz4, yTopSW]);
                    // Right sub-vertical & sub-diagonal to top of full vertical
                    tWebPairs.push([uz3, yMidSW, uz3, yTopSW]);
                    tWebPairs.push([uz3, yMidSW, uz2, yTopSW]);
                }
            }

            // Build exact purlin-subdivided top-chord point list using user-defined purlinSpacingM along slope!
            var tTopSubPts = [tTopPts[0]];
            var purlinPts = [];
            if (trussCfg.includePurlins !== false) {
                for (var sc = 0; sc < tTopPts.length - 1; sc++) {
                    var paT = tTopPts[sc], pbT = tTopPts[sc + 1];
                    var segSlopeLen = Math.hypot(pbT[0] - paT[0], pbT[1] - paT[1]);
                    var nSub = Math.max(1, Math.round(segSlopeLen / purlSpacing));
                    for (var subI = 1; subI <= nSub; subI++) {
                        var frac = subI / nSub;
                        tTopSubPts.push([
                            r(paT[0] + (pbT[0] - paT[0]) * frac, 4),
                            r(paT[1] + (pbT[1] - paT[1]) * frac, 4)
                        ]);
                    }
                }
                purlinPts = tTopSubPts;
            } else {
                tTopSubPts = tTopPts;
            }

            var chordSec = secs.secBeam || secs.mainBeamZ;
            var webSec = secs.bracingVert || secs.bracingHoriz;
            var purlinSec = secs.purlin || secs.secBeam || secs.mainBeamX;
            var builtTrussX = [];
            var tBefore = members.length;
            var purlinCount = 0;

            activeTX.forEach(function (txi) {
                if (isColDeleted(txi, tRg.z.min) || isColDeleted(txi, tRg.z.max)) return;
                if (!colAllowed(tLv, txi, tRg.z.min) || !colAllowed(tLv, txi, tRg.z.max)) return;
                var tx = xCoords[txi];
                var tTag = 'TRUSS-' + (tLabelMap[tType] || tType.toUpperCase()) + ' ' + xLabels[txi];
                var chordMeta = {
                    kind: 'truss_chord', dir: 'Z', levelName: tLv.name, gridInfo: tTag + ' CHORD',
                    section: chordSec, dMm: chordSec.dMm, bfMm: chordSec.bfMm, beta: 0, isTruss: false
                };
                var webMeta = {
                    kind: 'truss_web', dir: 'Z', levelName: tLv.name, gridInfo: tTag + ' WEB',
                    section: webSec, dMm: webSec.dMm, bfMm: webSec.bfMm, beta: 0, isTruss: true
                };
                for (var bc = 0; bc < tBotPts.length - 1; bc++) {
                    var nb1 = getNode(tx, tBotPts[bc][1], tBotPts[bc][0], { levelName: tLv.name });
                    var nb2 = getNode(tx, tBotPts[bc + 1][1], tBotPts[bc + 1][0], { levelName: tLv.name });
                    addMem(nb1, nb2, chordMeta);
                }
                var tPurlNodes = [];
                for (var tc = 0; tc < tTopSubPts.length - 1; tc++) {
                    var nt1 = getNode(tx, tTopSubPts[tc][1], tTopSubPts[tc][0], { levelName: tLv.name });
                    var nt2 = getNode(tx, tTopSubPts[tc + 1][1], tTopSubPts[tc + 1][0], { levelName: tLv.name });
                    addMem(nt1, nt2, chordMeta);
                    if (tc === 0) tPurlNodes.push(nt1);
                    tPurlNodes.push(nt2);
                }
                tWebPairs.forEach(function (wp) {
                    var nw1 = getNode(tx, wp[1], wp[0], { levelName: tLv.name });
                    var nw2 = getNode(tx, wp[3], wp[2], { levelName: tLv.name });
                    addMem(nw1, nw2, webMeta);
                });
                var tTopMainNodes = (tTopMainPts || tTopPts).map(function (pt) {
                    return getNode(tx, pt[1], pt[0], { levelName: tLv.name });
                });
                var tBotMainNodes = tBotPts.map(function (pt) {
                    return getNode(tx, pt[1], pt[0], { levelName: tLv.name });
                });
                var eaveL = getNode(tx, yBot, zA, { levelName: tLv.name });
                var eaveR = getNode(tx, yBot, zB, { levelName: tLv.name });
                builtTrussX.push({ ix: txi, topNodes: tPurlNodes, topMainNodes: tTopMainNodes, botMainNodes: tBotMainNodes, eaveL: eaveL, eaveR: eaveR });
            });

            if (trussCfg.includePurlins !== false && builtTrussX.length >= 2) {
                var purlMeta = {
                    kind: 'truss_purlin', dir: 'X', levelName: tLv.name, gridInfo: 'PURLIN ' + (tLabelMap[tType] || '') + ' (@' + fmtNum(purlSpacing, 2) + 'm)',
                    section: purlinSec, dMm: purlinSec.dMm, bfMm: purlinSec.bfMm, beta: 0,
                    releasePinned: true, isTruss: false
                };
                for (var bti = 0; bti < builtTrussX.length - 1; bti++) {
                    var tA = builtTrussX[bti], tB = builtTrussX[bti + 1];
                    for (var pni = 0; pni < tA.topNodes.length && pni < tB.topNodes.length; pni++) {
                        var naP = tA.topNodes[pni], nbP = tB.topNodes[pni];
                        // Never place purlins at the bottom/eave elevation of the truss
                        if (Math.abs(naP.y - yBot) < 0.02 && Math.abs(nbP.y - yBot) < 0.02) continue;
                        if (addMem(naP, nbP, purlMeta)) purlinCount++;
                    }
                }
            }

            // Truss-to-Truss Plan Bracings along building length (X), connected at MAIN truss panel points:
            //   - Independent toggles for Top/Bottom Chord X-Bracings and Top/Bottom Chord Horizontal Ties
            //   - Horizontal longitudinal ties run between ALL trusses along the full length
            //   - Diagonal cross (X) bracings go in Braced X-Bays only (unless user selects 'all')
            var legacyPM = (trussCfg.planBracing !== undefined) ? String(trussCfg.planBracing) : 'top';
            var addTopX   = (trussCfg.xBraceTop !== undefined) ? Boolean(trussCfg.xBraceTop) : (legacyPM === 'top' || legacyPM === 'both');
            var addBotX   = (trussCfg.xBraceBot !== undefined) ? Boolean(trussCfg.xBraceBot) : (legacyPM === 'bottom' || legacyPM === 'both');
            var addTopTie = (trussCfg.tieTop    !== undefined) ? Boolean(trussCfg.tieTop)    : (legacyPM === 'top' || legacyPM === 'both');
            var addBotTie = (trussCfg.tieBot    !== undefined) ? Boolean(trussCfg.tieBot)    : (legacyPM === 'bottom' || legacyPM === 'both');
            var trPlanBays = (trussCfg.planBracingBays !== undefined) ? String(trussCfg.planBracingBays) : 'braced';
            var planBraceCount = 0;
            var planTieCount = 0;
            if ((addTopX || addBotX || addTopTie || addBotTie) && builtTrussX.length >= 2) {
                var pBrSec = secs.bracingHoriz || secs.bracingVert;
                for (var pbi = 0; pbi < builtTrussX.length - 1; pbi++) {
                    var pTA = builtTrussX[pbi], pTB = builtTrussX[pbi + 1];
                    var bayLbl = xLabels[pTA.ix] + '-' + xLabels[pTB.ix];
                    var isBracedBay = (trPlanBays === 'all');
                    if (!isBracedBay) {
                        for (var chkBi = pTA.ix; chkBi < pTB.ix; chkBi++) {
                            if (braceBays.indexOf(chkBi) !== -1) { isBracedBay = true; break; }
                        }
                    }
                    var tmA = pTA.topMainNodes, tmB = pTB.topMainNodes;
                    var bmA = pTA.botMainNodes, bmB = pTB.botMainNodes;
                    if (addTopTie) {
                        // Horizontal longitudinal top-chord ties between ALL trusses along length (auto-skips if purlin exists)
                        for (var tt = 0; tt < tmA.length && tt < tmB.length; tt++) {
                            if (Math.abs(tmA[tt].y - yBot) < 0.02 && Math.abs(tmB[tt].y - yBot) < 0.02) continue;
                            var topTieMeta = {
                                kind: 'bracing_horiz', dir: 'X', levelName: tLv.name,
                                gridInfo: 'TR-TIE TOP ' + bayLbl + ' P' + (tt + 1),
                                section: pBrSec, dMm: pBrSec.dMm, bfMm: pBrSec.bfMm, beta: 0, isTruss: true
                            };
                            if (addMem(tmA[tt], tmB[tt], topTieMeta)) { planBraceCount++; planTieCount++; }
                        }
                    }
                    if (addTopX && isBracedBay) {
                        for (var ti = 0; ti < tmA.length - 1 && ti < tmB.length - 1; ti++) {
                            var topPBMeta = {
                                kind: 'bracing_horiz', levelName: tLv.name,
                                gridInfo: 'TR-PBR TOP ' + bayLbl + ' P' + (ti + 1),
                                section: pBrSec, dMm: pBrSec.dMm, bfMm: pBrSec.bfMm, beta: 0, isTruss: true
                            };
                            if (addMem(tmA[ti], tmB[ti + 1], topPBMeta)) planBraceCount++;
                            if (addMem(tmB[ti], tmA[ti + 1], topPBMeta)) planBraceCount++;
                        }
                    }
                    if (addBotTie) {
                        // Horizontal longitudinal bottom-chord ties between ALL trusses along full building length
                        for (var bt2 = 1; bt2 < bmA.length - 1 && bt2 < bmB.length - 1; bt2++) {
                            var tieMeta = {
                                kind: 'bracing_horiz', dir: 'X', levelName: tLv.name,
                                gridInfo: 'TR-TIE BOT ' + bayLbl + ' P' + bt2,
                                section: pBrSec, dMm: pBrSec.dMm, bfMm: pBrSec.bfMm, beta: 0, isTruss: true
                            };
                            if (addMem(bmA[bt2], bmB[bt2], tieMeta)) { planBraceCount++; planTieCount++; }
                        }
                    }
                    if (addBotX && isBracedBay) {
                        for (var bi2 = 0; bi2 < bmA.length - 1 && bi2 < bmB.length - 1; bi2++) {
                            var botPBMeta = {
                                kind: 'bracing_horiz', levelName: tLv.name,
                                gridInfo: 'TR-PBR BOT ' + bayLbl + ' P' + (bi2 + 1),
                                section: pBrSec, dMm: pBrSec.dMm, bfMm: pBrSec.bfMm, beta: 0, isTruss: true
                            };
                            if (addMem(bmA[bi2], bmB[bi2 + 1], botPBMeta)) planBraceCount++;
                            if (addMem(bmB[bi2], bmA[bi2 + 1], botPBMeta)) planBraceCount++;
                        }
                    }
                }
            }
            var activePurlinLines = purlinPts.filter(function (pt) { return pt[1] > yBot + 0.02; }).length;
            trussSummary = {
                enabled: true,
                type: tType,
                count: builtTrussX.length,
                members: members.length - tBefore,
                purlins: purlinCount,
                purlinLines: activePurlinLines,
                planBraces: planBraceCount,
                planXBraces: planBraceCount - planTieCount,
                planTies: planTieCount,
                xBraceTop: addTopX,
                xBraceBot: addBotX,
                tieTop: addTopTie,
                tieBot: addBotTie,
                planBracingBays: trPlanBays,
                purlinSpacingM: purlSpacing,
                panels: rawPanels,
                isMainRoof: tIsMainRoof,
                levelName: tLv.name
            };
        }

        // 5. Apply User Split Points (for orthogonal T-junction snaps onto beams)
        if (splitPoints.length > 0) {
            splitPoints.forEach(function (sp) {
                if (!sp || !sp.coord || sp.coord.length < 3) return;
                var sx = r(sp.coord[0], 4), sy = r(sp.coord[1], 4), sz = r(sp.coord[2], 4);
                var targetIdx = -1;
                if (sp.memberGeomKey) {
                    targetIdx = members.findIndex(function (m) { return m.geomKey === sp.memberGeomKey; });
                }
                if (targetIdx === -1) {
                    // Geometric fallback: find beam segment containing (sx,sy,sz) strictly inside
                    targetIdx = members.findIndex(function (m) {
                        if (m.kind === 'column' || m.isTruss) return false;
                        var a = nodeById[m.n1], b = nodeById[m.n2];
                        if (!a || !b) return false;
                        var abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
                        var ab2 = abx * abx + aby * aby + abz * abz;
                        if (ab2 < 1e-6) return false;
                        var t = ((sx - a.x) * abx + (sy - a.y) * aby + (sz - a.z) * abz) / ab2;
                        if (t <= 0.01 || t >= 0.99) return false;
                        var px = a.x + abx * t, py = a.y + aby * t, pz = a.z + abz * t;
                        return Math.hypot(sx - px, sy - py, sz - pz) < 0.04;
                    });
                }
                if (targetIdx === -1) return;
                var tm = members[targetIdx];
                var nA = nodeById[tm.n1], nB = nodeById[tm.n2];
                if (!nA || !nB) return;
                var nS = getNode(sx, sy, sz, { levelName: tm.levelName });
                if (nS.id === nA.id || nS.id === nB.id) return;
                // Remove old pair & member
                var oldPk = tm.n1 < tm.n2 ? (tm.n1 + '-' + tm.n2) : (tm.n2 + '-' + tm.n1);
                delete pairSet[oldPk];
                members.splice(targetIdx, 1);
                var baseMeta = {
                    kind: tm.kind, dir: tm.dir, levelName: tm.levelName, gridInfo: tm.gridInfo + ' (split)',
                    section: tm.section, dMm: tm.dMm, bfMm: tm.bfMm, beta: tm.beta,
                    releasePinned: tm.releasePinned, isTruss: tm.isTruss, offsetZ: tm.offsetZ, isCustom: tm.isCustom
                };
                addMem(nA, nS, baseMeta);
                addMem(nS, nB, baseMeta);
            });
        }

        // 6. Custom 2-Node Members (Beams / Bracings added from 3D Preview)
        customMembers.forEach(function (cm, idx) {
            if (!cm || !cm.n1Coord || !cm.n2Coord) return;
            // Skip custom horizontal members lying strictly inside any opening at that elevation
            if (Math.abs(Number(cm.n1Coord[1]) - Number(cm.n2Coord[1])) < 0.05 && activeOpenings.length > 0) {
                var cY = Number(cm.n1Coord[1]);
                var blockedByOp = activeLevels.some(function (lv, lvI) {
                    if (lv.category === 'base') return false;
                    var fhbC = levelFrameHBrace[lvI];
                    var hbC = levelHBrace[lvI];
                    var onLv = Math.abs(cY - lv.elevation) < 0.05 || (fhbC && Math.abs(cY - fhbC.yH) < 0.05) || (hbC && Math.abs(cY - hbC.yH) < 0.05);
                    if (!onLv) return false;
                    return activeOpenings.some(function (op) {
                        return levelMatchesOpening(lv, op) && segEntersRectInterior(Number(cm.n1Coord[0]), Number(cm.n1Coord[2]), Number(cm.n2Coord[0]), Number(cm.n2Coord[2]), op, 0.02);
                    });
                });
                if (blockedByOp) return;
            }
            var n1 = getNode(cm.n1Coord[0], cm.n1Coord[1], cm.n1Coord[2], { levelName: cm.levelName || 'Custom' });
            var n2 = getNode(cm.n2Coord[0], cm.n2Coord[1], cm.n2Coord[2], { levelName: cm.levelName || 'Custom' });
            if (n1.id === n2.id) return;
            var cKind = cm.kind || 'additional_beam';
            var dx = Math.abs(n2.x - n1.x), dz = Math.abs(n2.z - n1.z);
            var cDir = dx >= dz ? 'X' : 'Z';
            var cSec = (cKind === 'main_beam') ? (cDir === 'X' ? secs.mainBeamX : secs.mainBeamZ)
                : (cKind === 'bracing_vert') ? secs.bracingVert
                : (cKind === 'bracing_horiz') ? secs.bracingHoriz
                : secs.secBeam;
            var cIsTruss = (cm.isTruss !== undefined) ? Boolean(cm.isTruss) : (cKind === 'bracing_vert' || cKind === 'bracing_horiz');
            var cRel = (cm.releasePinned !== undefined) ? Boolean(cm.releasePinned) : (cKind === 'additional_beam' || cKind === 'secondary_beam');
            var cgk = 'custom_mem:' + (cm.id || ('cm_' + idx));
            if (removedMembers[cgk]) return;
            addMem(n1, n2, {
                geomKey: cgk,
                customMemberId: cm.id || ('cm_' + idx),
                isCustom: true,
                kind: cKind,
                dir: cDir,
                levelName: cm.levelName || ('EL ' + r((n1.y + n2.y) * 0.5, 2) + ' m'),
                gridInfo: cm.label || ('Custom ' + cKind.replace('_', ' ')),
                section: cSec,
                dMm: cSec.dMm,
                bfMm: cSec.bfMm,
                beta: Number(cm.beta) || 0,
                releasePinned: cIsTruss ? false : cRel,
                isTruss: cIsTruss
            });
        });

        // 7. Custom 4-Node Deck Plates (added from 3D Preview)
        customPlates.forEach(function (cp, idx) {
            if (!cp || !Array.isArray(cp.coords) || cp.coords.length !== 4) return;
            var pNodes = cp.coords.map(function (c) { return getNode(c[0], c[1], c[2], { levelName: cp.levelName || 'Custom' }); });
            var cpgk = 'custom_plate:' + (cp.id || ('cp_' + idx));
            if (removedPlates[cpgk]) return;
            plates.push({
                id: nextP++,
                geomKey: cpgk,
                customPlateId: cp.id || ('cp_' + idx),
                isCustom: true,
                nodes: pNodes.map(function (n) { return n.id; }),
                thicknessMm: Number(cp.thicknessMm) || 150,
                levelName: cp.levelName || ('EL ' + r(pNodes[0].y, 2) + ' m'),
                isRoof: Boolean(cp.isRoof)
            });
        });

        // Re-index plates cleanly after members so IDs never collide
        var plateOffset = nextM;
        plates.forEach(function (pl, idx) { pl.id = plateOffset + idx; });

        // Build UPT .TXT files from UPT-mode sections (Wide-Flange I and Welded Box)
        var uptFiles = [];
        ['column', 'columnUpper', 'mainBeamX', 'mainBeamZ', 'secBeam', 'bracingVert', 'bracingHoriz', 'purlin'].forEach(function (sk) {
            var sc = secs[sk];
            if (sc && (sc.mode === 'upt' || sc.mode === 'upt_box') && typeof SteelSections !== 'undefined') {
                var isBox = (sc.mode === 'upt_box' || sc.kind === 'box');
                var prop = isBox
                    ? SteelSections.calcBuiltUpBox(sc.dMm, sc.bfMm, sc.tfMm, sc.twMm, sc.name)
                    : SteelSections.calcBuiltUpI(sc.dMm, sc.bfMm, sc.tfMm, sc.twMm, sc.name);
                if (prop) {
                    var fname = prop.name + '.TXT';
                    var txt = isBox ? SteelSections.formatGeneralUptFile([prop]) : SteelSections.formatUptFile([prop]);
                    uptFiles.push({ table: sc.uptTable || (uptFiles.length + 1), fileName: fname, profName: prop.name, content: txt, prop: prop });
                }
            }
        });

        // Compute all loads
        var dlCalc = SteelLoads.calcDeadLoads(project.loads.dead);
        var cladCalc = SteelLoads.calcCladding(project.loads.cladding, xSp, zSp, xLabels, zLabels);
        var monoCalc = SteelLoads.calcMonorails(project.loads.monorails);
        var craneCalc = SteelLoads.calcCrane(project.loads.crane);
        var windCalc = SteelLoads.calcWind(project.loads.wind, totalX, totalZ, totalH);
        var seisCalc = SteelLoads.calcSeismic(project.loads.seismic, totalH);
        var combos = SteelLoads.buildCombinations(project.loads.combos);

        // Emit STAAD.Pro .STD text (matching Gypsum Dewatering reference structure!)
        var out = [];
        out.push('STAAD SPACE');
        out.push('START JOB INFORMATION');
        out.push('ENGINEER DATE ' + new Date().toISOString().slice(0, 10));
        out.push('JOB NAME ' + (project.projectName || 'Steel Building'));
        if (project.clientName) out.push('JOB CLIENT ' + project.clientName);
        if (project.docNo) out.push('JOB NO ' + project.docNo);
        out.push('END JOB INFORMATION');
        out.push('INPUT WIDTH 79');
        out.push('UNIT ' + (project.lengthUnit || 'METER') + ' ' + (project.forceUnit || 'MTON'));

        out.push('JOINT COORDINATES');
        for (var ni = 0; ni < nodes.length; ni += 4) {
            out.push(nodes.slice(ni, ni + 4).map(function (n) {
                return n.id + ' ' + fmtNum(n.x, 3) + ' ' + fmtNum(n.y, 3) + ' ' + fmtNum(n.z, 3);
            }).join('; ') + ';');
        }

        out.push('MEMBER INCIDENCES');
        for (var mi = 0; mi < members.length; mi += 4) {
            out.push(members.slice(mi, mi + 4).map(function (m) {
                return m.id + ' ' + m.n1 + ' ' + m.n2;
            }).join('; ') + ';');
        }
        if (plates.length > 0) {
            out.push('ELEMENT INCIDENCES SHELL');
            for (var pi = 0; pi < plates.length; pi += 3) {
                out.push(plates.slice(pi, pi + 3).map(function (pl) {
                    return pl.id + ' ' + pl.nodes.join(' ');
                }).join('; ') + ';');
            }
        }

        if (uptFiles.length > 0) {
            out.push('*******************************************************************************');
            out.push('START USER TABLE');
            uptFiles.forEach(function (uf) {
                out.push('TABLE ' + uf.table + ' ' + uf.fileName);
            });
            out.push('END');
        }

        if (plates.length > 0) {
            out.push('ELEMENT PROPERTY');
            var byThk = Object.create(null);
            plates.forEach(function (pl) {
                var tk = (pl.thicknessMm / 1000).toFixed(3);
                if (!byThk[tk]) byThk[tk] = [];
                byThk[tk].push(pl.id);
            });
            Object.keys(byThk).forEach(function (tk) {
                out.push(wrapStaadList(byThk[tk]) + ' THICKNESS ' + tk);
            });
        }

        var relStartIds = members.filter(function (m) { return m.releasePinned || m.releaseStart; }).map(function (m) { return m.id; });
        var relEndIds = members.filter(function (m) { return m.releasePinned || m.releaseEnd; }).map(function (m) { return m.id; });
        if (relStartIds.length > 0 || relEndIds.length > 0) {
            out.push('MEMBER RELEASE');
            if (relStartIds.length > 0) out.push(wrapStaadList(relStartIds) + ' START MY MZ');
            if (relEndIds.length > 0) out.push(wrapStaadList(relEndIds) + ' END MY MZ');
        }

        var offNegIds = members.filter(function (m) { return m.offsetZ && m.offsetZ < 0; }).map(function (m) { return m.id; });
        var offPosIds = members.filter(function (m) { return m.offsetZ && m.offsetZ > 0; }).map(function (m) { return m.id; });
        if (offNegIds.length > 0 || offPosIds.length > 0) {
            out.push('MEMBER OFFSET');
            var oz = Math.abs(Number(fr.bracingOffsetZ) || 0.5);
            if (offNegIds.length > 0) {
                out.push(wrapStaadList(offNegIds) + ' START 0 0 -' + oz);
                out.push(wrapStaadList(offNegIds) + ' END 0 0 -' + oz);
            }
            if (offPosIds.length > 0) {
                out.push(wrapStaadList(offPosIds) + ' START 0 0 ' + oz);
                out.push(wrapStaadList(offPosIds) + ' END 0 0 ' + oz);
            }
        }

        var trussIds = members.filter(function (m) { return m.isTruss; }).map(function (m) { return m.id; });
        if (trussIds.length > 0) {
            if (droppedHBraceInfo.length > 0) {
                out.push('* Horizontal Bracing below floor/roof TOS: ' +
                    droppedHBraceInfo.map(function (d) {
                        return d.levelName + (d.isPartial ? ' [partial]' : '') + ' [EL ' + fmtNum(d.braceElev, 3) + ' m, -' + d.dropMm + ' mm from TOS ' + fmtNum(d.tosElev, 3) + ' m]';
                    }).join('; '));
            }
            if (midSplitInfo.length > 0) {
                out.push('* Mid-story Horizontal Bracing (vertical bracing > ' + braceAngleMaxDeg + ' deg split to 30-60 deg range): ' +
                    midSplitInfo.map(function (ms) {
                        return ms.story + ' [EL ' + ms.midYs.map(function (v) { return fmtNum(v, 3); }).join('/') + ' m, ' + ms.tiers + ' tiers: ' + ms.origAngleDeg + ' -> ' + ms.subAngleDeg + ' deg]';
                    }).join('; '));
            }
            if (bracingAngleReport.length > 0) {
                out.push('* Vertical Bracing Angle Rule (' + braceAngleMinDeg + '-' + braceAngleMaxDeg + ' deg, ~45 deg preferred):');
                bracingAngleReport.forEach(function (ar) {
                    out.push('*   ' + ar.story + ' | H=' + ar.heightM + 'm, W=' + ar.bayWM + 'm | ' + ar.finalAngleDeg + ' deg (' + ar.tiers + ' tier) — ' + ar.note);
                });
            }
            out.push('MEMBER TRUSS');
            out.push(wrapStaadList(trussIds));
        }

        var mat = project.materials || {};
        out.push('DEFINE MATERIAL START');
        out.push('ISOTROPIC STEEL');
        out.push('E ' + Number(mat.steelE || 2.1e7).toExponential(2));
        out.push('POISSON ' + (mat.steelPoisson || 0.3));
        out.push('DENSITY ' + (mat.steelDensity || 7.85));
        out.push('ALPHA ' + Number(mat.steelAlpha || 1.2e-5).toExponential(2));
        out.push('DAMP ' + (mat.steelDamp || 0.02));
        out.push('ISOTROPIC ZEROCONCRETE');
        out.push('E ' + Number(mat.zeroConcE || 2.5e6).toExponential(2));
        out.push('POISSON ' + (mat.zeroConcPoisson || 0.17));
        out.push('DENSITY ' + (mat.zeroConcDensity || 0.01));
        out.push('ALPHA 1e-05');
        out.push('DAMP 0.05');
        out.push('END DEFINE MATERIAL');

        // Member properties grouped by database / section
        var roleMap = {
            column: secs.column, column_upper: scUpperSec, column_step_link: secs.column,
            main_beam_X: secs.mainBeamX, main_beam_Z: secs.mainBeamZ,
            secondary_beam: secs.secBeam, additional_beam: secs.secBeam,
            bracing_vert: secs.bracingVert, bracing_horiz: secs.bracingHoriz,
            bracing_horiz_frame: secs.bracingHoriz,
            truss_chord: secs.secBeam || secs.mainBeamZ,
            truss_web: secs.bracingVert || secs.bracingHoriz,
            truss_purlin: secs.purlin || secs.secBeam || secs.mainBeamX
        };
        var idsByRole = Object.create(null);
        members.forEach(function (m) {
            var rk = m.kind === 'main_beam' ? ('main_beam_' + m.dir) : m.kind;
            if (!idsByRole[rk]) idsByRole[rk] = [];
            idsByRole[rk].push(m.id);
        });
        Object.keys(idsByRole).forEach(function (rk) {
            var sc = roleMap[rk];
            if (!sc || idsByRole[rk].length === 0) return;
            var isUpt = (sc.mode === 'upt' || sc.mode === 'upt_box');
            var db = isUpt ? 'INDIAN' : (sc.db || 'INDIAN');
            var propCmd = sc.staad;
            if (isUpt) {
                var matchedUpt = uptFiles.find(function (u) { return u.table === sc.uptTable; });
                if (matchedUpt) propCmd = 'UPTABLE ' + matchedUpt.table + ' ' + matchedUpt.profName;
            }
            out.push('MEMBER PROPERTY ' + db);
            out.push(wrapStaadList(idsByRole[rk]) + ' ' + propCmd);
        });

        out.push('CONSTANTS');
        var byBeta = Object.create(null);
        members.forEach(function (m) {
            var b = r(Number(m.beta) || 0, 2);
            if (Math.abs(b) > 0.01) {
                var bk = String(b);
                if (!byBeta[bk]) byBeta[bk] = [];
                byBeta[bk].push(m.id);
            }
        });
        Object.keys(byBeta).sort(function (a, b) { return Number(a) - Number(b); }).forEach(function (bk) {
            out.push('BETA ' + bk + ' MEMB ' + wrapStaadList(byBeta[bk]));
        });
        var steelIds = members.map(function (m) { return m.id; });
        if (steelIds.length > 0) out.push('MATERIAL STEEL MEMB ' + wrapStaadList(steelIds));
        if (plates.length > 0) out.push('MATERIAL ZEROCONCRETE MEMB ' + wrapStaadList(plates.map(function (pl) { return pl.id; })));

        var supIds = nodes.filter(function (n) { return n.isSupport; }).map(function (n) { return n.id; });
        var rawSupType = String(fr.supportType || 'ENFORCED BUT MZ').trim().toUpperCase();
        var validDofs = ['FX', 'FY', 'FZ', 'MX', 'MY', 'MZ'];
        var relDofs = Array.isArray(fr.supportReleases)
            ? fr.supportReleases.map(function (d) { return String(d).trim().toUpperCase(); }).filter(function (d) { return validDofs.indexOf(d) !== -1; })
            : [];
        var uniqueRelDofs = validDofs.filter(function (d) { return relDofs.indexOf(d) !== -1; });
        var effectiveSupportCmd = rawSupType;
        if (rawSupType === 'FIXED BUT' || rawSupType === 'ENFORCED BUT') {
            effectiveSupportCmd = uniqueRelDofs.length > 0
                ? (rawSupType + ' ' + uniqueRelDofs.join(' '))
                : (rawSupType === 'ENFORCED BUT' ? 'FIXED' : 'FIXED');
        }
        if (supIds.length > 0) {
            out.push('SUPPORTS');
            out.push(wrapStaadList(supIds) + ' ' + effectiveSupportCmd);
        }

        var unitForceScale = (project.forceUnit === 'KN') ? 9.81 : 1.0;

        // LOAD 1: DEAD LOAD
        out.push('*******************************************************************************');
        out.push('LOAD 1 LOADTYPE Dead TITLE DEAD LOAD (DL)');
        out.push('SELFWEIGHT Y -1');
        var roofLevels = activeLevels.filter(function (l) { return l.category === 'roof'; });
        var floorLevels = activeLevels.filter(function (l) { return l.category === 'floor'; });
        function formatFloorLoadRange(lv) {
            var rg = rangeFor(lv);
            var parts = ['YRANGE ' + (lv.elevation - 0.1).toFixed(2) + ' ' + (lv.elevation + 0.1).toFixed(2)];
            if (rg.x.min > 0 || rg.x.max < xCoords.length - 1) {
                parts.push('XRANGE ' + xCoords[rg.x.min].toFixed(2) + ' ' + xCoords[rg.x.max].toFixed(2));
            }
            if (rg.z.min > 0 || rg.z.max < zCoords.length - 1) {
                parts.push('ZRANGE ' + zCoords[rg.z.min].toFixed(2) + ' ' + zCoords[rg.z.max].toFixed(2));
            }
            return parts.join(' ');
        }
        if (floorLevels.length > 0 && dlCalc.floorTotalTM2 > 0) {
            out.push('FLOOR LOAD');
            floorLevels.forEach(function (fl) {
                out.push(formatFloorLoadRange(fl) + ' FLOAD -' + (dlCalc.floorTotalTM2 * unitForceScale).toFixed(3) + ' GY');
            });
        }
        if (roofLevels.length > 0 && dlCalc.roofTotalTM2 > 0) {
            out.push('FLOOR LOAD');
            roofLevels.forEach(function (rf) {
                out.push(formatFloorLoadRange(rf) + ' FLOAD -' + (dlCalc.roofTotalTM2 * unitForceScale).toFixed(3) + ' GY');
            });
        }
        // Cladding Zone member loads (applied ONLY on perimeter beams within [fromLevel, toLevel])
        var cladCfg = project.loads.cladding || {};
        var cladEnabled = cladCfg.enabled !== false;
        var cladFromLv = activeLevels.find(function (l) { return l.id === cladCfg.fromLevelId; }) || activeLevels[Math.min(1, activeLevels.length - 1)] || activeLevels[0];
        var cladToLv = activeLevels.find(function (l) { return l.id === cladCfg.toLevelId; }) || activeLevels[activeLevels.length - 1];
        var cladMinY = cladFromLv ? Math.min(cladFromLv.elevation, cladToLv.elevation) : 0;
        var cladMaxY = cladToLv ? Math.max(cladFromLv.elevation, cladToLv.elevation) : 0;
        var cladZoneLoads = [];
        var cladTotalMemCount = 0;
        if (cladEnabled && cladCalc.totalTM2 > 0 && cladMaxY > cladMinY + 1e-4) {
            var perimBeamsInZone = members.filter(function (m) {
                if (m.kind !== 'main_beam') return false;
                var a = nodeById[m.n1], b = nodeById[m.n2];
                if (!a || !b || Math.abs(a.y - b.y) > 0.01) return false;
                var y = a.y;
                if (y < cladMinY - 0.01 || y > cladMaxY + 0.01) return false;
                var onPerimX = (Math.abs(a.x) < 0.01 && Math.abs(b.x) < 0.01) || (Math.abs(a.x - totalX) < 0.01 && Math.abs(b.x - totalX) < 0.01);
                var onPerimZ = (Math.abs(a.z) < 0.01 && Math.abs(b.z) < 0.01) || (Math.abs(a.z - totalZ) < 0.01 && Math.abs(b.z - totalZ) < 0.01);
                return onPerimX || onPerimZ;
            });
            var zoneElevs = Array.from(new Set(perimBeamsInZone.map(function (m) { return r(nodeById[m.n1].y, 3); }))).sort(function (a, b) { return a - b; });
            zoneElevs.forEach(function (ye, zi) {
                var lowBound = zi === 0 ? cladMinY : (zoneElevs[zi - 1] + ye) * 0.5;
                var highBound = zi === zoneElevs.length - 1 ? cladMaxY : (ye + zoneElevs[zi + 1]) * 0.5;
                var hTrib = Math.max(0, highBound - lowBound);
                var ids = perimBeamsInZone.filter(function (m) { return Math.abs(nodeById[m.n1].y - ye) < 0.02; }).map(function (m) { return m.id; });
                if (!ids.length || hTrib <= 1e-4) return;
                var udlTM = r(cladCalc.totalTM2 * hTrib, 4);
                var lvMatch = activeLevels.find(function (l) { return Math.abs(l.elevation - ye) < 0.05; });
                cladZoneLoads.push({
                    levelName: lvMatch ? lvMatch.name : ('EL ' + ye + ' m'),
                    elev: ye,
                    hTrib: r(hTrib, 3),
                    udlTM: udlTM,
                    udlKNM: r(udlTM * 9.81, 3),
                    memberIds: ids
                });
                cladTotalMemCount += ids.length;
            });
        }
        var claddingZone = {
            enabled: cladEnabled,
            fromLevelId: cladFromLv ? cladFromLv.id : '',
            toLevelId: cladToLv ? cladToLv.id : '',
            fromLevelName: cladFromLv ? cladFromLv.name : '',
            toLevelName: cladToLv ? cladToLv.name : '',
            minY: r(cladMinY, 3),
            maxY: r(cladMaxY, 3),
            totalH: r(Math.max(0, cladMaxY - cladMinY), 3),
            memberCount: cladTotalMemCount,
            levelLoads: cladZoneLoads
        };

        // Cladding member loads (ONLY within selected cladding zone!)
        if (cladZoneLoads.length > 0) {
            out.push('* External Cladding DL = ' + cladCalc.totalKgM2 + ' kg/m2 (' + cladCalc.totalTM2 + ' T/m2) | Zone: EL ' + fmtNum(cladMinY, 3) + ' m to EL ' + fmtNum(cladMaxY, 3) + ' m (H=' + fmtNum(cladMaxY - cladMinY, 2) + ' m)');
            out.push('MEMBER LOAD');
            cladZoneLoads.forEach(function (cz) {
                var wUse = (cz.udlTM * unitForceScale).toFixed(3);
                out.push(wrapStaadList(cz.memberIds) + ' UNI GY -' + wUse);
            });
        } else {
            out.push('* Cladding DL = ' + cladCalc.totalKgM2 + ' kg/m2 (' + cladCalc.totalTM2 + ' T/m2) [disabled or empty zone], Parapet = ' + dlCalc.parapetTM + ' T/m');
        }

        // LOAD 2: LIVE LOAD
        out.push('LOAD 2 LOADTYPE Live TITLE LIVE LOAD (LL)');
        if (floorLevels.length > 0 || roofLevels.length > 0) {
            out.push('FLOOR LOAD');
            floorLevels.forEach(function (fl) {
                out.push(formatFloorLoadRange(fl) + ' FLOAD -' + ((Number(project.loads.live.floorTM2) || 0.5) * unitForceScale).toFixed(3) + ' GY');
            });
            roofLevels.forEach(function (rf) {
                out.push(formatFloorLoadRange(rf) + ' FLOAD -' + ((Number(project.loads.live.roofTM2) || 0.15) * unitForceScale).toFixed(3) + ' GY');
            });
        }
        monoCalc.forEach(function (mc) {
            out.push('* Monorail: ' + mc.name + ' = ' + mc.loadT + ' T (' + mc.loadKN + ' kN) incl. ' + mc.impactPct + '% impact');
        });

        // LOAD 3: EQUIPMENT / EOT CRANE LOAD
        if (project.loads.combos.includeEql) {
            out.push('LOAD 3 LOADTYPE None TITLE EQUIPMENT / CRANE LOAD (EQL)');
            if (project.loads.crane.enabled) {
                out.push('* Max Crane Wheel Near = ' + craneCalc.maxWheelNearT + ' T, Far = ' + craneCalc.maxWheelFarT + ' T, Trans Surge = ' + craneCalc.items[3].valT + ' T, Long Surge = ' + craneCalc.items[6].valT + ' T');
            }
        }

        // LOAD 4–11: WIND (IS 875 Part 3:2015)
        if (project.loads.combos.includeWind && project.loads.wind.enabled) {
            ['WLZ1 (+Z,+Cpi)', 'WLZ2 (+Z,-Cpi)', 'WLZ3 (-Z,+Cpi)', 'WLZ4 (-Z,-Cpi)', 'WLX1 (+X,+Cpi)', 'WLX2 (+X,-Cpi)', 'WLX3 (-X,+Cpi)', 'WLX4 (-X,-Cpi)'].forEach(function (lbl, idx) {
                out.push('LOAD ' + (4 + idx) + ' LOADTYPE Wind TITLE ' + lbl);
                out.push('* Pd = ' + windCalc.pdKN + ' kN/m2 (' + windCalc.pdT + ' T/m2) | Vz = ' + windCalc.vz + ' m/s | Dynamic=' + (windCalc.dynamicRequired ? 'YES' : 'NO'));
            });
        }

        // LOAD 12: TEMPERATURE
        if (project.loads.combos.includeTemp && project.loads.temperature.enabled) {
            var dT = Number(project.loads.temperature.deltaT) || 20;
            out.push('LOAD 12 LOADTYPE Temperature TITLE TEMPERATURE LOAD (TL)');
            out.push('TEMPERATURE LOAD');
            out.push(wrapStaadList(steelIds) + ' TEMP ' + dT);
        }

        // LOAD 13–15: SEISMIC (IS 1893:2016)
        if (project.loads.combos.includeSeis && project.loads.seismic.enabled) {
            out.push('CUT OFF MODE SHAPE 100');
            out.push('LOAD 13 LOADTYPE Seismic TITLE SEISMIC LONGITUDINAL (SLX)');
            out.push('SELFWEIGHT X 1'); out.push('SELFWEIGHT Z 1'); out.push('SELFWEIGHT Y 1');
            out.push('SPECTRUM CQC X ' + seisCalc.enhX + ' ACC DAMP ' + (seisCalc.dampPct / 100).toFixed(2));
            out.push(seisCalc.spectrumPairs.map(function (pt) { return pt[0] + ' ' + pt[1]; }).join('; ') + ';');
            out.push('LOAD 14 LOADTYPE Seismic TITLE SEISMIC TRANSVERSE (SLZ)');
            out.push('SPECTRUM CQC Z ' + seisCalc.enhZ + ' ACC DAMP ' + (seisCalc.dampPct / 100).toFixed(2));
            out.push(seisCalc.spectrumPairs.map(function (pt) { return pt[0] + ' ' + pt[1]; }).join('; ') + ';');
            out.push('LOAD 15 LOADTYPE Seismic TITLE SEISMIC VERTICAL (SLY)');
            out.push('SPECTRUM CQC Y ' + seisCalc.enhY + ' ACC DAMP ' + (seisCalc.dampPct / 100).toFixed(2));
            out.push(seisCalc.spectrumPairs.map(function (pt) { return pt[0] + ' ' + pt[1]; }).join('; ') + ';');
        }

        // LOAD COMBINATIONS
        out.push('*******************************************************************************');
        out.push('* LOAD COMBINATIONS (' + combos.length + ' generated)');
        combos.forEach(function (cb) {
            out.push('LOAD COMB ' + cb.num + ' ' + cb.title);
            out.push(cb.terms.map(function (t) { return t[0] + ' ' + r(t[1], 3); }).join(' '));
        });

        out.push('PERFORM ANALYSIS PRINT STATICS CHECK');
        out.push('*******************************************************************************');
        out.push('PARAMETER 1');
        out.push('CODE INDIAN');
        var allNonBrIds = members.filter(function (m) { return !m.isTruss; }).map(function (m) { return m.id; });
        var allBeamIds = members.filter(function (m) { return m.kind === 'main_beam' || m.kind === 'secondary_beam' || m.kind === 'additional_beam'; }).map(function (m) { return m.id; });
        if (allNonBrIds.length > 0) out.push('BEAM 1 MEMB ' + wrapStaadList(allNonBrIds));
        out.push('CMZ ' + (fr.cmz || 0.85) + ' MEMB ' + wrapStaadList(steelIds));
        out.push('TRACK ' + (fr.track !== undefined ? fr.track : 0) + ' MEMB ' + wrapStaadList(steelIds));
        if (allBeamIds.length > 0) out.push('DFF ' + (fr.dffBeams || 325) + ' MEMB ' + wrapStaadList(allBeamIds));

        // Continuous physical beam chains for LZ, DJ1 & DJ2 (handles beams split by intersections / custom nodes)
        function isDesignBeam(mem) {
            return mem.kind === 'main_beam' || mem.kind === 'secondary_beam' || mem.kind === 'additional_beam';
        }
        var supIdSet = Object.create(null);
        supIds.forEach(function (id) { supIdSet[id] = true; });
        var nodeInc = Object.create(null);
        members.forEach(function (m) {
            if (!nodeInc[m.n1]) nodeInc[m.n1] = [];
            if (!nodeInc[m.n2]) nodeInc[m.n2] = [];
            nodeInc[m.n1].push(m);
            nodeInc[m.n2].push(m);
        });
        function nodeHasCol(nid) {
            var inc = nodeInc[nid] || [];
            for (var i = 0; i < inc.length; i++) {
                if (inc[i].kind === 'column' || inc[i].kind === 'column_upper' || inc[i].kind === 'column_step_link') return true;
            }
            return false;
        }
        function nodeHasMainBeam(nid) {
            var inc = nodeInc[nid] || [];
            for (var i = 0; i < inc.length; i++) {
                if (inc[i].kind === 'main_beam') return true;
            }
            return false;
        }
        function isTrimmerBeam(m) {
            return m.kind === 'secondary_beam' && /^TRIM\b/.test(String(m.gridInfo || ''));
        }
        function secKeyOf(m) {
            var s = m.section || {};
            return String(s.staad || s.name || '');
        }
        function unitVecFrom(m, fromId) {
            var a = nodeById[fromId];
            var otherId = (m.n1 === fromId) ? m.n2 : m.n1;
            var b = nodeById[otherId];
            if (!a || !b) return null;
            var dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
            var len = Math.hypot(dx, dy, dz);
            if (len < 1e-6) return null;
            return [dx / len, dy / len, dz / len];
        }
        function canContinueAtNode(m, viaNodeId) {
            if (supIdSet[viaNodeId]) return null;
            if (nodeHasCol(viaNodeId)) return null;
            if (m.kind !== 'main_beam' && nodeHasMainBeam(viaNodeId)) return null;
            var uCur = unitVecFrom(m, viaNodeId);
            if (!uCur) return null;
            var inc = nodeInc[viaNodeId] || [];
            var mSec = secKeyOf(m);
            var mTrim = isTrimmerBeam(m);
            var cands = [];
            for (var i = 0; i < inc.length; i++) {
                var o = inc[i];
                if (o.id === m.id) continue;
                if (o.kind !== m.kind) continue;
                if (o.levelName !== m.levelName) continue;
                if (secKeyOf(o) !== mSec) continue;
                if (isTrimmerBeam(o) !== mTrim) continue;
                var uOth = unitVecFrom(o, viaNodeId);
                if (!uOth) continue;
                var dot = uCur[0] * uOth[0] + uCur[1] * uOth[1] + uCur[2] * uOth[2];
                if (dot <= -0.999) cands.push(o);
            }
            return cands.length === 1 ? cands[0] : null;
        }
        var visitedBeam = Object.create(null);
        var beamChains = [];
        var brokenChains = [];
        var byLz = Object.create(null);
        members.forEach(function (m) {
            if (!isDesignBeam(m) || visitedBeam[m.id]) return;
            var chain = [m];
            visitedBeam[m.id] = true;
            var cur = m, curEnd = m.n2;
            while (true) {
                var nxt = canContinueAtNode(cur, curEnd);
                if (!nxt || visitedBeam[nxt.id]) break;
                visitedBeam[nxt.id] = true;
                chain.push(nxt);
                curEnd = (nxt.n1 === curEnd) ? nxt.n2 : nxt.n1;
                cur = nxt;
            }
            var endNodeId = curEnd;
            cur = m;
            var curStart = m.n1;
            while (true) {
                var prv = canContinueAtNode(cur, curStart);
                if (!prv || visitedBeam[prv.id]) break;
                visitedBeam[prv.id] = true;
                chain.unshift(prv);
                curStart = (prv.n1 === curStart) ? prv.n2 : prv.n1;
                cur = prv;
            }
            var startNodeId = curStart;
            var nA = nodeById[startNodeId], nB = nodeById[endNodeId];
            if (nA && nB) {
                var shouldSwap = (nB.y < nA.y - 1e-4) ||
                    (Math.abs(nB.y - nA.y) <= 1e-4 && (nB.x < nA.x - 1e-4 || (Math.abs(nB.x - nA.x) <= 1e-4 && nB.z < nA.z - 1e-4)));
                if (shouldSwap) {
                    var tmpN = startNodeId; startNodeId = endNodeId; endNodeId = tmpN;
                    nA = nodeById[startNodeId]; nB = nodeById[endNodeId];
                }
            }
            var totalLen = (nA && nB)
                ? r(Math.hypot(nB.x - nA.x, nB.y - nA.y, nB.z - nA.z), 3)
                : r(chain.reduce(function (s, seg) { return s + seg.length; }, 0), 3);
            var segIds = chain.map(function (seg) { return seg.id; });
            var isBroken = segIds.length > 1;
            var chObj = { dj1: startNodeId, dj2: endNodeId, lz: totalLen, memberIds: segIds, isBroken: isBroken, kind: m.kind, levelName: m.levelName };
            beamChains.push(chObj);
            if (isBroken) brokenChains.push(chObj);
            var lzKey = fmtNum(totalLen, 3);
            if (!byLz[lzKey]) byLz[lzKey] = [];
            chain.forEach(function (seg) {
                seg.designLz = totalLen;
                seg.designDj1 = startNodeId;
                seg.designDj2 = endNodeId;
                seg.chainMembers = segIds;
                seg.isSplitChain = isBroken;
                byLz[lzKey].push(seg.id);
            });
        });
        var lzKeys = Object.keys(byLz).sort(function (a, b) { return Number(a) - Number(b); });
        if (lzKeys.length > 0) {
            out.push('* Effective major-axis length (LZ) based on continuous beam span');
            lzKeys.forEach(function (lk) {
                out.push('LZ ' + lk + ' MEMB ' + wrapStaadList(byLz[lk]));
            });
        }
        if (brokenChains.length > 0) {
            out.push('* Split/broken beam deflection reference joints (DJ1 & DJ2 across intersections)');
            brokenChains.forEach(function (ch) {
                var listStr = wrapStaadList(ch.memberIds);
                out.push('DJ1 ' + ch.dj1 + ' MEMB ' + listStr);
                out.push('DJ2 ' + ch.dj2 + ' MEMB ' + listStr);
            });
        }
        var brokenMemberCount = brokenChains.reduce(function (s, ch) { return s + ch.memberIds.length; }, 0);

        // FYLD per role
        var byFy = Object.create(null);
        members.forEach(function (m) {
            var fy = Number(m.section && m.section.fyld) || 25000;
            if (!byFy[fy]) byFy[fy] = [];
            byFy[fy].push(m.id);
        });
        Object.keys(byFy).forEach(function (fy) {
            var fyUse = (project.forceUnit === 'KN') ? Number(fy) * 10 : Number(fy);
            out.push('FYLD ' + fyUse + ' MEMB ' + wrapStaadList(byFy[fy]));
        });

        out.push('CHECK CODE ALL');
        out.push('STEEL TAKE OFF ALL');
        out.push('FINISH');

        return {
            xCoords: xCoords, zCoords: zCoords, xLabels: xLabels, zLabels: zLabels,
            totalX: totalX, totalZ: totalZ, totalH: r(totalH, 3),
            activeLevels: activeLevels,
            nodes: nodes, nodeById: nodeById,
            members: members, plates: plates,
            uptFiles: uptFiles,
            calcs: { dead: dlCalc, cladding: cladCalc, monorails: monoCalc, crane: craneCalc, wind: windCalc, seismic: seisCalc },
            combos: combos,
            stdText: out.join('\r\n') + '\r\n',
            stats: {
                nodes: nodes.length,
                columns: members.filter(function (m) { return m.kind === 'column'; }).length,
                mainBeams: members.filter(function (m) { return m.kind === 'main_beam'; }).length,
                secBeams: members.filter(function (m) { return m.kind === 'secondary_beam'; }).length,
                addBeams: members.filter(function (m) { return m.kind === 'additional_beam'; }).length,
                bracings: members.filter(function (m) { return m.isTruss || m.kind === 'bracing_horiz_frame'; }).length,
                vertBracings: members.filter(function (m) { return m.kind === 'bracing_vert'; }).length,
                horizBracings: members.filter(function (m) { return m.kind === 'bracing_horiz'; }).length,
                frameHorizBracings: members.filter(function (m) { return m.kind === 'bracing_horiz_frame'; }).length,
                droppedHBraceLevels: droppedHBraceInfo.length,
                midSplitLevels: midSplitInfo.length,
                plates: plates.length,
                supports: supIds.length,
                combos: combos.length
            },
            bracingLevelsSummary: bracingLevelsSummary,
            bracingAngleReport: bracingAngleReport,
            beamDesignParams: { totalChains: beamChains.length, brokenChains: brokenChains.length, brokenMembers: brokenMemberCount },
            trussSummary: trussSummary,
            steppedSummary: { enabled: scEnabled, count: steppedColCount, stepElevM: scStepElev, eccMm: r(scEccMm, 1), side: scSide },
            claddingZone: claddingZone,
            supportCmd: effectiveSupportCmd,
            openings: activeOpenings,
            columnsMeta: colInfoList
        };
    };

    global.SteelModelGen = SteelModelGen;
})(typeof window !== 'undefined' ? window : globalThis);
