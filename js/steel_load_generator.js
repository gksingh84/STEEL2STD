/*
 * steel_load_generator.js — Complete Industrial Steel Building Load Calculations
 * Exact formulas verified against uploaded reference workbooks:
 *   - DEAD LOAD & LIVE LOAD_R0.xlsx (Roof deck, floor, grating, parapet, monorail)
 *   - CLADDING LOAD_R0.xlsx (Sheet + fittings + runners + vertical posts + supporting beams + eccentric moments)
 *   - B-C BAY CARNE LOAD (EOT crane wheel loads, impact, transverse & longitudinal surge)
 *   - WIND LOAD_R0.xls (IS 875 Part 3:2015 dynamic effect check + Pz/Pd)
 *   - SEISMIC LOAD_R0.xls (IS 1893 Part 1:2016 & Part 4:2005 for steel frames, 2% damping)
 */
(function (global) {
    'use strict';

    var SteelLoads = {};

    function r(v, d) {
        var p = Math.pow(10, d === undefined ? 3 : d);
        return Math.round((Number(v) || 0) * p) / p;
    }

    // 1. DEAD LOAD (Roof composite deck, Floor slab, Grating, Parapet wall) — values in T/m² (or converted to kN/m²)
    SteelLoads.calcDeadLoads = function (cfg) {
        var c = cfg || {};
        var roof = [
            { name: 'Concrete', thkMm: Number(c.roofConcThk) || 0, dens: Number(c.roofConcDens) || 2.5 },
            { name: 'Concrete inside deck trough', thkMm: Number(c.roofTroughThk) || 0, dens: Number(c.roofConcDens) || 2.5 },
            { name: 'Waterproofing membrane', thkMm: Number(c.roofWpThk) || 0, dens: Number(c.roofWpDens) || 0.0014 },
            { name: 'Screed (average thickness)', thkMm: Number(c.roofScreedThk) || 0, dens: Number(c.roofScreedDens) || 2.5 },
            { name: 'Cement plaster', thkMm: Number(c.roofPlasterThk) || 0, dens: Number(c.roofPlasterDens) || 2.1 },
            { name: 'Cement sand mortar', thkMm: Number(c.roofMortarThk) || 0, dens: Number(c.roofMortarDens) || 2.1 },
            { name: 'Precast pressed concrete tiles', thkMm: Number(c.roofTileThk) || 0, dens: Number(c.roofTileDens) || 2.4 }
        ].map(function (it) {
            return { name: it.name, thkMm: it.thkMm, dens: it.dens, loadTM2: (it.thkMm / 1000) * it.dens };
        });
        var deckSheetLoad = Number(c.roofDeckSheetTM2) || 0;
        var roofMiscLoad = Number(c.roofMiscTM2) || 0;
        roof.push({ name: 'Metal deck sheet', thkMm: Number(c.roofDeckThkMm) || 0.8, dens: 0, loadTM2: deckSheetLoad });
        if (roofMiscLoad !== 0) roof.push({ name: 'Misc / services DL', thkMm: 0, dens: 0, loadTM2: roofMiscLoad });
        var roofTotalTM2 = roof.reduce(function (s, it) { return s + it.loadTM2; }, 0);

        var floorConc = (Number(c.floorConcThk) || 0) / 1000 * (Number(c.floorConcDens) || 2.5);
        var floorFin = (Number(c.floorFinThk) || 0) / 1000 * (Number(c.floorFinDens) || 2.4);
        var floorMisc = Number(c.floorMiscTM2) || 0;
        var floorRows = [
            { name: 'Concrete slab', thkMm: Number(c.floorConcThk) || 0, dens: Number(c.floorConcDens) || 2.5, loadTM2: floorConc },
            { name: 'Floor finishing', thkMm: Number(c.floorFinThk) || 0, dens: Number(c.floorFinDens) || 2.4, loadTM2: floorFin }
        ];
        if (floorMisc !== 0) floorRows.push({ name: 'Misc / services DL', thkMm: 0, dens: 0, loadTM2: floorMisc });
        var floorTotalTM2 = floorConc + floorFin + floorMisc;

        var gratingTM2 = Number(c.gratingTM2) || 0;
        var parapetTM = (Number(c.parapetThkMm) || 0) / 1000 * (Number(c.parapetH) || 0) * (Number(c.parapetDens) || 2.5);

        return {
            roofRows: roof,
            roofTotalTM2: r(roofTotalTM2, 4),
            floorRows: floorRows,
            floorTotalTM2: r(floorTotalTM2, 4),
            gratingTM2: r(gratingTM2, 4),
            parapetTM: r(parapetTM, 4)
        };
    };

    // 2. EXTERNAL CLADDING LOAD (matches CLADDING LOAD_R0.xlsx exactly: 141.69 kg/m² = 0.142 T/m²)
    SteelLoads.calcCladding = function (cfg, xSpacings, zSpacings, xLabels, zLabels) {
        var c = cfg || {};
        var sheetKgM2 = Number(c.sheetKgM2) || 0;
        var fittingsKgM2 = Number(c.fittingsKgM2) || 0;
        var runnerKgM = Number(c.runnerKgM) || 0;
        var runnerSp = Math.max(0.1, Number(c.runnerSpacing) || 1.35);
        var postKgM = Number(c.postKgM) || 0;
        var postSp = Math.max(0.1, Number(c.postSpacing) || 2.5);
        var beamKgM = Number(c.supportBeamKgM) || 0;
        var beamSp = Math.max(0.1, Number(c.supportBeamSpacing) || 2.5);
        var cladH = Number(c.claddingHeight) || 3.5;
        var ecc = Number(c.eccentricity) || 0.8;

        var runnersKgM2 = runnerKgM / runnerSp;
        var postsKgM2 = postKgM / postSp;
        var beamsKgM2 = beamKgM / beamSp;
        var totalKgM2 = sheetKgM2 + fittingsKgM2 + runnersKgM2 + postsKgM2 + beamsKgM2;
        var totalTM2 = totalKgM2 / 1000;

        function buildInfluenceRows(spacings, labels) {
            var rows = [];
            for (var i = 0; i < labels.length; i++) {
                var left = i > 0 ? (Number(spacings[i - 1]) || 0) * 0.5 : 0;
                var right = i < spacings.length ? (Number(spacings[i]) || 0) * 0.5 : 0;
                var inflW = left + right;
                var loadT = inflW * cladH * totalTM2;
                var momTm = loadT * ecc;
                rows.push({ label: labels[i], inflW: r(inflW, 2), loadT: r(loadT, 3), ecc: ecc, momentTm: r(momTm, 3) });
            }
            return rows;
        }

        return {
            runnersKgM2: r(runnersKgM2, 2),
            postsKgM2: r(postsKgM2, 2),
            beamsKgM2: r(beamsKgM2, 2),
            totalKgM2: r(totalKgM2, 2),
            totalTM2: r(totalTM2, 4),
            claddingHeight: cladH,
            eccentricity: ecc,
            rowsAlongX: (xLabels && xSpacings) ? buildInfluenceRows(xSpacings, xLabels) : [],
            rowsAlongZ: (zLabels && zSpacings) ? buildInfluenceRows(zSpacings, zLabels) : []
        };
    };

    // 3. MONORAIL HOIST LOADS (matches MONO RAIL LOAD_R0.xlsx & LIVE LOAD sheet)
    SteelLoads.calcMonorails = function (items) {
        return (items || []).map(function (it) {
            var capT = Number(it.capacityT) || 0;
            var impPct = Number(it.impactPct);
            if (!isFinite(impPct)) impPct = 25;
            var loadT = capT * (1 + impPct / 100);
            return {
                name: it.name || 'Monorail',
                levelName: it.levelName || '',
                capacityT: capT,
                impactPct: impPct,
                loadT: r(loadT, 3),
                loadKN: r(loadT * 9.81, 2)
            };
        });
    };

    // 4. EOT CRANE LOAD (exact formulas from B-C BAY CARNE LOAD sheet!)
    SteelLoads.calcCrane = function (cfg) {
        var c = cfg || {};
        var wcb = Number(c.craneWtT) || 0;        // Self weight of crane bridge (T)
        var wct = Number(c.crabWtT) || 0;         // Weight of crab/trolley (T)
        var wc = Number(c.liftedLoadT) || 0;      // Lifted capacity (T)
        var a = Number(c.distA) || 0;             // Min hook approach "a" (m)
        var b = Number(c.distB) || 0;             // Distance "b" (m)
        var lc = Math.max(0.5, Number(c.spanLc) || 10.5); // Crane span Lc (m)
        var n = Math.max(1, parseInt(c.wheelsPerSide, 10) || 2);
        var wheelSp = Number(c.wheelSpacing) || 1.0;
        var imp = Number(c.impactFactor) || 1.25;

        var cbWithImp = imp * (wcb / 2) / n;
        var ctLNear = imp * (((wc + wct) * (lc - a) / lc) / n);
        var ctLFar = imp * (((wc + wct) * a / lc) / n);
        var surgeTrans = 0.10 * (wc + wct) / n;
        var cbNoImp = (wcb / 2) / n;
        var ctEmptyCenter = imp * (wct / 2) / n;
        var surgeLong = 0.05 * (((wcb / 2) + (wc + wct) * (lc - a) / lc) / n);

        return {
            wheelSpacing: wheelSp,
            maxWheelNearT: r(cbWithImp + ctLNear, 3),
            maxWheelFarT: r(cbWithImp + ctLFar, 3),
            items: [
                { code: '[CB] I',       desc: 'Dead load of Crane Bridge with impact',                  valT: r(cbWithImp, 3),     formula: imp + ' × (Wcb/2) / N' },
                { code: '[CT][L] NEAR', desc: 'Crab + Lifted Load on near rail, with impact',           valT: r(ctLNear, 3),       formula: imp + ' × ((Wc+Wct)×(Lc−a)/Lc) / N' },
                { code: '[CT][L] FAR',  desc: 'Crab + Lifted Load on far rail, with impact',            valT: r(ctLFar, 3),        formula: imp + ' × ((Wc+Wct)×a/Lc) / N' },
                { code: '[CS][L] T',    desc: 'Transverse surge due to Lifted Load (horizontal)',       valT: r(surgeTrans, 3),    formula: '0.10 × (Wc+Wct) / N' },
                { code: '[CB]',         desc: 'Dead load of Crane Bridge without impact',               valT: r(cbNoImp, 3),       formula: '(Wcb/2) / N' },
                { code: '[CT][C]',      desc: 'Empty Crab/Trolley at center, with impact',              valT: r(ctEmptyCenter, 3), formula: imp + ' × (Wct/2) / N' },
                { code: '[CS][L] L',    desc: 'Longitudinal surge / braking (tied along rail columns)', valT: r(surgeLong, 3),     formula: '0.05 × ((Wcb/2)+(Wc+Wct)(Lc−a)/Lc) / N' }
            ]
        };
    };

    // 5. WIND LOAD — IS 875 (Part 3):2015 + Dynamic Effect Check (Cl. 9.1)
    SteelLoads.calcWind = function (cfg, totalX, totalZ, buildH) {
        var c = cfg || {};
        var vb = Number(c.vb) || 39;
        var k1 = Number(c.k1) || 1.0;
        var k2 = Number(c.k2) || 1.1;
        var k3 = Number(c.k3) || 1.0;
        var k4 = Number(c.k4) || 1.0;
        var kd = Number(c.kd) || 0.9;
        var ka = Number(c.ka) || 0.8;
        var kc = Number(c.kc) || 0.9;
        var cpi = Number(c.cpi) || 0.2;
        var h = Math.max(1, Number(buildH) || 15);
        var bx = Math.max(1, Number(totalX) || 30);
        var bz = Math.max(1, Number(totalZ) || 15);

        var vz = vb * k1 * k2 * k3 * k4;
        var pzKN = 0.6 * vz * vz / 1000;
        var pdKN = Math.max(0.7 * pzKN, pzKN * kd * ka * kc);
        var pdT = pdKN / 9.81;

        var ta = 0.085 * Math.pow(h, 0.75); // Steel frame IS 1893 Cl. 7.6.2
        var fa = 1 / ta;
        var hbX = h / bx;
        var hbZ = h / bz;
        var dynamicRequired = (hbX > 5 || hbZ > 5 || fa < 1.0);

        return {
            vb: vb, k1: k1, k2: k2, k3: k3, k4: k4,
            vz: r(vz, 2),
            pzKN: r(pzKN, 3),
            pzT: r(pzKN / 9.81, 4),
            pdKN: r(pdKN, 3),
            pdT: r(pdT, 4),
            cpi: cpi,
            ta: r(ta, 3),
            fa: r(fa, 4),
            hbX: r(hbX, 3),
            hbZ: r(hbZ, 3),
            dynamicRequired: dynamicRequired,
            note: dynamicRequired
                ? 'Dynamic effects of wind must be considered (fa = ' + r(fa, 4) + ' Hz < 1.0 Hz or h/b > 5).'
                : 'Static wind procedure suffices (fa = ' + r(fa, 4) + ' Hz ≥ 1.0 Hz and h/b ≤ 5).'
        };
    };

    // 6. SEISMIC LOAD — IS 1893 (Part 1:2016 & Part 4:2005) for Steel Framed Building (2% damping)
    SteelLoads.calcSeismic = function (cfg, totalH) {
        var c = cfg || {};
        var z = Number(c.zoneFactor) || 0.10;
        var imp = Number(c.importance) || 1.5;
        var rx = Number(c.rx) || 5;
        var rz = Number(c.rz) || 5;
        var soil = c.soilType || 'medium'; // 'rock' | 'medium' | 'soft'
        var dampPct = Number(c.dampingPct) || 2;
        var h = Math.max(1, Number(totalH) || 15);
        var wT = Number(c.seismicWeightT) || 0;
        var vbxStaad = Number(c.staadVbxT) || 0;
        var vbzStaad = Number(c.staadVbzT) || 0;

        // Damping multiplier per IS 1893 Table 3 (2% -> 1.40, 5% -> 1.00)
        var dampFactor = dampPct <= 2 ? 1.40 : (dampPct <= 3 ? 1.25 : (dampPct <= 5 ? 1.00 : 0.80));
        var ta = 0.085 * Math.pow(h, 0.75);
        var saBase;
        if (soil === 'rock') saBase = ta <= 0.40 ? 2.5 : Math.min(2.5, 1.00 / ta);
        else if (soil === 'soft') saBase = ta <= 0.67 ? 2.5 : Math.min(2.5, 1.67 / ta);
        else saBase = ta <= 0.55 ? 2.5 : Math.min(2.5, 1.36 / ta);
        var sag = Math.min(3.67, saBase * dampFactor);

        var ahX = (z / 2) * (imp / rx) * sag;
        var ahZ = (z / 2) * (imp / rz) * sag;
        var ahY = (2 / 3) * Math.max(ahX, ahZ);

        var vbxReq = ahX * wT;
        var vbzReq = ahZ * wT;
        var vbyReq = ahY * wT;

        var enhX = (vbxStaad > 0 && vbxReq > 0) ? (vbxReq / vbxStaad) : 1.0;
        var enhZ = (vbzStaad > 0 && vbzReq > 0) ? (vbzReq / vbzStaad) : 1.0;
        var enhY = (2 / 3) * Math.max(enhX, enhZ);

        return {
            z: z, imp: imp, rx: rx, rz: rz, soil: soil, dampPct: dampPct,
            dampFactor: dampFactor,
            ta: r(ta, 3),
            sag: r(sag, 3),
            zIBy2R_X: r((z * imp) / (2 * rx), 4),
            zIBy2R_Z: r((z * imp) / (2 * rz), 4),
            ahX: r(ahX, 4),
            ahZ: r(ahZ, 4),
            ahY: r(ahY, 4),
            vbxReqT: r(vbxReq, 2),
            vbzReqT: r(vbzReq, 2),
            vbyReqT: r(vbyReq, 2),
            enhX: r(enhX, 3),
            enhZ: r(enhZ, 3),
            enhY: r(enhY, 3),
            // Exact 2% damping Response Spectrum table (matches Gypsum Dewatering STAAD file!)
            spectrumPairs: [
                [0.0, 3.67], [0.1, 3.67], [0.2, 3.67], [0.3, 3.67], [0.4, 3.67],
                [0.45, 3.111], [0.5, 2.80], [0.6, 2.333], [0.7, 2.00], [0.8, 1.75],
                [0.9, 1.556], [1.0, 1.40], [1.1, 1.273], [1.2, 1.167], [1.3, 1.077],
                [1.4, 1.00], [1.5, 0.933], [1.6, 0.875], [1.8, 0.778], [2.0, 0.70],
                [2.2, 0.636], [2.4, 0.583], [2.6, 0.538], [2.8, 0.50], [3.0, 0.467], [3.5, 0.40]
            ]
        };
    };

    // 7. LOAD COMBINATIONS (WSM 0.75/1.0 matching Gypsum ref + IS 800:2007 LSM 1.5/1.2/0.9!)
    SteelLoads.buildCombinations = function (opts) {
        var o = opts || {};
        var hasEql = Boolean(o.includeEql);
        var hasWind = Boolean(o.includeWind);
        var hasTemp = Boolean(o.includeTemp);
        var hasSeis = Boolean(o.includeSeis);
        var scheme = o.scheme || 'both'; // 'wsm' | 'lsm' | 'both'
        var combs = [];
        var cNum = 101;

        function pushComb(title, terms) {
            combs.push({ num: cNum++, title: title, terms: terms.filter(function (t) { return Math.abs(t[1]) > 1e-6; }) });
        }

        function addTempVariants(baseTitle, baseTerms, tFac) {
            if (!hasTemp) { pushComb(baseTitle, baseTerms); return; }
            pushComb(baseTitle + '+TL', baseTerms.concat([[12, tFac]]));
            pushComb(baseTitle + '-TL', baseTerms.concat([[12, -tFac]]));
        }

        var windCases = [
            [4, 'WLZ1'], [5, 'WLZ2'], [6, 'WLZ3'], [7, 'WLZ4'],
            [8, 'WLX1'], [9, 'WLX2'], [10, 'WLX3'], [11, 'WLX4']
        ];

        // Steel Design WSM / 0.75 Factor Set (matches Gypsum Dewatering LOAD COMB 101–194)
        if (scheme === 'wsm' || scheme === 'both') {
            var baseG = [[1, 1.0], [2, 1.0]]; if (hasEql) baseG.push([3, 1.0]);
            addTempVariants('DEAD+LIVE' + (hasEql ? '+EQL' : ''), baseG, 1.0);
            if (hasWind) {
                windCases.forEach(function (wc) {
                    var bt = [[1, 0.75], [2, 0.75]]; if (hasEql) bt.push([3, 0.75]); bt.push([wc[0], 0.75]);
                    addTempVariants('0.75(DL+LL' + (hasEql ? '+EQL' : '') + '+' + wc[1] + ')', bt, 0.75);
                });
                windCases.forEach(function (wc) {
                    addTempVariants('0.9DL+0.75' + wc[1], [[1, 0.9], [wc[0], 0.75]], 0.75);
                });
            }
            if (hasSeis) {
                [[1, 'SLX', 1, 0.3], [-1, '-SLX', -1, 0.3], [1, 'SLZ', 0.3, 1], [-1, '-SLZ', 0.3, -1]].forEach(function (sc) {
                    var sx = sc[1].indexOf('Z') >= 0 ? sc[2] : sc[0];
                    var sz = sc[1].indexOf('Z') >= 0 ? sc[0] : sc[3];
                    var bt = [[1, 0.75], [2, 0.375]]; if (hasEql) bt.push([3, 0.75]);
                    bt.push([13, 0.75 * sx], [14, 0.75 * sz], [15, 0.225]);
                    addTempVariants('0.75(DL+0.5LL' + (hasEql ? '+EQL' : '') + '+' + sc[1] + '+0.3Y)', bt, 0.75);
                });
            }
        }

        // IS 800:2007 Limit State / Factored Set (starts at 201)
        if (scheme === 'lsm' || scheme === 'both') {
            cNum = Math.max(cNum, 201);
            var lsmG = [[1, 1.5], [2, 1.5]]; if (hasEql) lsmG.push([3, 1.5]);
            addTempVariants('1.5(DL+LL' + (hasEql ? '+EQL' : '') + ')', lsmG, 1.5);
            if (hasWind) {
                windCases.forEach(function (wc) {
                    var bt = [[1, 1.2], [2, 1.2]]; if (hasEql) bt.push([3, 1.2]); bt.push([wc[0], 1.2]);
                    addTempVariants('1.2(DL+LL' + (hasEql ? '+EQL' : '') + '+' + wc[1] + ')', bt, 1.2);
                });
                windCases.forEach(function (wc) {
                    addTempVariants('1.5DL+1.5' + wc[1], [[1, 1.5], [wc[0], 1.5]], 1.5);
                    addTempVariants('0.9DL+1.5' + wc[1], [[1, 0.9], [wc[0], 1.5]], 1.5);
                });
            }
            if (hasSeis) {
                [[1, 0.3, '+SLX+0.3SLZ'], [-1, 0.3, '-SLX+0.3SLZ'], [0.3, 1, '+0.3SLX+SLZ'], [0.3, -1, '+0.3SLX-SLZ']].forEach(function (sc) {
                    var bt = [[1, 1.2], [2, 0.6]]; if (hasEql) bt.push([3, 1.2]);
                    bt.push([13, 1.2 * sc[0]], [14, 1.2 * sc[1]], [15, 0.36]);
                    addTempVariants('1.2(DL+0.5LL' + (hasEql ? '+EQL' : '') + sc[2] + '+0.3SLY)', bt, 1.2);
                });
                [[1, 0.3, '+SLX+0.3SLZ'], [-1, 0.3, '-SLX+0.3SLZ'], [0.3, 1, '+0.3SLX+SLZ'], [0.3, -1, '+0.3SLX-SLZ']].forEach(function (sc) {
                    addTempVariants('0.9DL+1.5(' + sc[2].replace(/^\+/, '') + ')', [[1, 0.9], [13, 1.5 * sc[0]], [14, 1.5 * sc[1]], [15, 0.45]], 1.5);
                });
            }
        }

        // Foundation / Base Plate Unfactored Set (301+)
        if (o.includeService !== false) {
            cNum = Math.max(cNum, 301);
            var sv = [[1, 1.0], [2, 1.0]]; if (hasEql) sv.push([3, 1.0]);
            pushComb('SERV: DL+LL' + (hasEql ? '+EQL' : ''), sv);
            if (hasWind) {
                windCases.forEach(function (wc) {
                    var bt = [[1, 1.0], [2, 1.0]]; if (hasEql) bt.push([3, 1.0]); bt.push([wc[0], 1.0]);
                    pushComb('SERV: DL+LL' + (hasEql ? '+EQL' : '') + '+' + wc[1], bt);
                });
            }
        }

        return combs;
    };

    global.SteelLoads = SteelLoads;
})(typeof window !== 'undefined' ? window : globalThis);
