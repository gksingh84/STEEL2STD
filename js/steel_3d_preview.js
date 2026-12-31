/*
 * steel_3d_preview.js — Full Interactive Offline Three.js 3D Steel Building Viewer
 * Feature-parity with RCCBldgStaad's ThreePreview:
 *   - Extruded Sections & Centerline Wireframe render modes
 *   - Orbit / Pan / Zoom + Alt-orbit + Marquee Box Selection (Window L->R, Crossing R->L)
 *   - Tools: Inspect, Multi-Select, Select Node, Remove Member, Remove Deck,
 *            Pick 2 Nodes (with live Orthogonal Beam T-junction snap), Pick 4 Nodes (Deck), Measure
 *   - Live Axis Gizmo + Bold 3D Global Axes Triad + Grid/Level/Node/Col/Beam/Brace/Plate HUD Labels
 *   - Wind Load Overlay (+X, -X, +Z, -Z pressure/suction faces + arrows)
 *   - Tekla-style 3D Clip Box (X, Y, Z hardware GPU clipping + wireframe box + clip-aware picking/labels)
 *   - Selection preserved across regenerations via deterministic geomKey + PNG Snapshot capture
 */
(function (global) {
    'use strict';

    var Steel3D = {
        initialized: false,
        scene: null,
        camera: null,
        renderer: null,
        container: null,
        labelLayer: null,
        groups: {},
        pickables: [],
        labelsData: { nodes: [], members: [], plates: [], grids: [], axes: [], measure: null },
        state: {
            mode: 'extruded', // 'extruded' | 'wireframe'
            interactionMode: 'inspect', // 'inspect'|'multi'|'select_node'|'delete'|'delete_slab'|'pick_nodes'|'pick_beam'|'measure'
            visibility: {
                columns: true,
                mainBeams: true,
                secBeams: true,
                addBeams: true,
                bracingsVert: true,
                bracingsHoriz: true,
                bracingsFrameHoriz: true,
                plates: true,
                supports: true,
                grid: true,
                levels: true,
                axes: true,
                wind: false,
                nodeLabels: false,
                colLabels: false,
                beamLabels: false,
                braceLabels: false,
                plateLabels: false,
                memberLabels: false,
                gridLabels: true,
                floorLabels: true
            },
            windDirection: 'off' // 'off'|'+X'|'-X'|'+Z'|'-Z'
        },
        orbit: { theta: 0.72, phi: 1.05, radius: 75, target: { x: 28, y: 14, z: 13 } },
        bounds: null,
        clip: {
            enabled: false,
            showBox: true,
            xMin: 0, xMax: 1,
            yMin: 0, yMax: 1,
            zMin: 0, zMax: 1,
            baseMinX: 0, baseMaxX: 1,
            baseMinY: 0, baseMaxY: 1,
            baseMinZ: 0, baseMaxZ: 1,
            _planes: null,
            _activeOnMats: false,
            _userAdjusted: false
        },
        onClipBoundsChange: null,
        ptr: { down: false, btn: 0, shift: false, x: 0, y: 0, moved: false },
        selectedHighlight: null,
        selectedKeys: {},
        selectedMap: {},
        selectedNodeIds: {},
        selectedNodeMap: {},
        pickedNodes: [],
        pickedNodeIds: {},
        beamNodes: [],
        beamNodeIds: {},
        measureNodes: [],
        measureNodeIds: {},
        hoverHighlight: null,
        lastModel: null,
        callbacks: {}
    };

    var COLORS = {
        column:          0x1d4ed8, // Deep Steel Blue
        column_upper:    0x3b82f6, // Lighter Steel Blue (Stepped Upper Column)
        column_step_link:0x334155, // Slate Step Cap-Plate Link
        main_beam:       0xd97706, // Amber Girder
        secondary_beam:  0x059669, // Emerald Secondary
        additional_beam: 0xa855f7, // Purple Custom Beam
        bracing_vert:        0xdc2626, // Red Vertical Bracing
        bracing_horiz:       0x7c3aed, // Violet Floor Plan H-Bracing
        bracing_horiz_frame: 0x0d9488, // Teal Main Frame H-Bracing
        truss_chord:         0x0f766e, // Deep Teal Roof Truss Chords
        truss_web:           0xe11d48, // Rose-Crimson Roof Truss Webs
        truss_purlin:        0x475569, // Slate Longitudinal Roof Purlins
        plate:               0x0ea5e9, // Sky Deck Plate
        support_fixed:   0x334155,
        support_pinned:  0xfb7185,
        grid:            0x94a3b8,
        level:           0x64748b,
        highlight:       0x027502
    };

    var CLIP_TARGET_GROUPS = [
        'columns', 'main_beams', 'sec_beams', 'add_beams',
        'bracings_vert', 'bracings_horiz', 'bracings_frame_horiz', 'trusses', 'plates', 'supports', 'nodes', 'grid', 'levels'
    ];

    function disposeGroup(g) {
        if (!g) return;
        var seenGeom = typeof Set !== 'undefined' ? new Set() : null;
        while (g.children.length > 0) {
            var c = g.children.pop();
            if (c.geometry && c.geometry.dispose && !c.userData.sharedGeom) {
                if (!seenGeom || !seenGeom.has(c.geometry)) {
                    if (seenGeom) seenGeom.add(c.geometry);
                    c.geometry.dispose();
                }
            }
            if (c.material) {
                if (Array.isArray(c.material)) c.material.forEach(function (m) { if (m && m.dispose) m.dispose(); });
                else if (c.material.dispose) c.material.dispose();
            }
        }
    }

    var _profileGeomCache = Object.create(null);
    function clearProfileGeomCache() {
        Object.keys(_profileGeomCache).forEach(function (k) {
            var g = _profileGeomCache[k];
            if (g && g.dispose) g.dispose();
        });
        _profileGeomCache = Object.create(null);
    }

    // Parse section designation & dimensions to select exact 3D structural steel cross-section
    function detectSectionProfile(m) {
        var sec = m.section || {};
        var staad = String(sec.staad || '').toUpperCase();
        var name = String(sec.name || '').toUpperCase();
        var raw = staad + ' ' + name;
        var dMm = Number(m.dMm || sec.dMm || 0);
        var bfMm = Number(m.bfMm || sec.bfMm || 0);
        var tfMm = Number(sec.tfMm || 0);
        var twMm = Number(sec.twMm || 0);

        // Extract dims from ISA designation e.g. ISA150X150X16
        var isaMatch = raw.match(/ISA\s*(\d+)\s*X\s*(\d+)\s*X\s*(\d+(?:\.\d+)?)/);
        if (isaMatch) {
            var l1 = Number(isaMatch[1]), l2 = Number(isaMatch[2]), lt = Number(isaMatch[3]);
            var isDouble = /\bLD\b/.test(staad) || /\bSD\b/.test(staad) || m.isTruss || m.kind === 'bracing_vert' || m.kind === 'bracing_horiz' || m.kind === 'bracing_horiz_frame';
            return {
                type: isDouble ? 'double_angle' : 'single_angle',
                d: l1 / 1000,
                bf: l2 / 1000,
                t: Math.max(0.008, lt / 1000),
                gap: 0.012
            };
        }

        // Hollow circular pipe / CHS / tube
        if (/\b(CHS|PIPE|TUBE|CIRC)/.test(raw)) {
            var od = Math.max(0.10, (dMm || 200) / 1000);
            var pt = Math.min(od * 0.35, Math.max(0.008, (tfMm || twMm || 10) / 1000));
            return { type: 'pipe', d: od, t: pt };
        }

        // Welded Box / RHS / SHS / Front-to-Front double channel (TABLE FR ISMC...)
        if (sec.mode === 'upt_box' || sec.kind === 'box' || /\b(BOX|PGBOX|SHS|RHS|HOLLOW)/.test(raw) || /\bFR\s+IS[MJLC]C/.test(raw)) {
            var bd = Math.max(0.14, (dMm || 400) / 1000);
            var bb = Math.max(0.12, (bfMm || dMm || 300) / 1000);
            var btf = Math.min(bd * 0.32, Math.max(0.010, (tfMm || bd * 60) / 1000));
            var btw = Math.min(bb * 0.32, Math.max(0.010, (twMm || bb * 60) / 1000));
            return { type: 'box', d: bd, bf: bb, tf: btf, tw: btw };
        }

        // Channel (single C-section: TABLE ST ISMC / ISLC / ISJC / PFC / UPN)
        if (/\b(ISMC|ISLC|ISJC|PFC|UPN|CHANNEL)/.test(raw)) {
            var cd = Math.max(0.12, (dMm || 300) / 1000);
            var cb = Math.max(0.075, (bfMm || 100) / 1000);
            var ctf = Math.min(cd * 0.2, Math.max(0.010, (tfMm || 13) / 1000));
            var ctw = Math.min(cb * 0.25, Math.max(0.008, (twMm || 8) / 1000));
            return { type: 'channel', d: cd, bf: cb, tf: ctf, tw: ctw };
        }

        // Tee section
        if (/\b(ISNT|ISHT|ISST|TEE)/.test(raw)) {
            var td = Math.max(0.10, (dMm || 200) / 1000);
            var tb = Math.max(0.10, (bfMm || 150) / 1000);
            var ttf = Math.min(td * 0.25, Math.max(0.010, (tfMm || 12) / 1000));
            var ttw = Math.min(tb * 0.25, Math.max(0.008, (twMm || 9) / 1000));
            return { type: 'tee', d: td, bf: tb, tf: ttf, tw: ttw };
        }

        // Default: Wide-Flange I-Section (Built-Up UPT I, Jindal NPB, ISMB, ISWB, UB, UC, etc.)
        var id = Math.max(0.18, (dMm || (m.kind === 'column' ? 600 : 500)) / 1000);
        var ib = Math.max(0.12, (bfMm || (m.kind === 'column' ? 350 : 220)) / 1000);
        var itf = Math.min(id * 0.24, Math.max(0.012, (tfMm > 0 ? tfMm : (id * 35)) / 1000));
        var itw = Math.min(ib * 0.24, Math.max(0.010, (twMm > 0 ? twMm : (ib * 35)) / 1000));
        return { type: 'i_section', d: id, bf: ib, tf: itf, tw: itw };
    }

    // Build Three.js Shape(s) centered at (0,0) in 2D plane:
    //   - For beams/bracings: shape Y = vertical depth D, shape X = horizontal width BF
    //   - For columns: rotated so shape X = D (along global X at BETA=0), shape Y = BF
    function buildProfileShapes(prof, swapXY) {
        function pt(x, y) { return swapXY ? [y, x] : [x, y]; }
        function makePoly(coords) {
            var s = new THREE.Shape();
            var p0 = pt(coords[0][0], coords[0][1]);
            s.moveTo(p0[0], p0[1]);
            for (var i = 1; i < coords.length; i++) {
                var pi = pt(coords[i][0], coords[i][1]);
                s.lineTo(pi[0], pi[1]);
            }
            s.closePath();
            return s;
        }
        function makePath(coords) {
            var h = new THREE.Path();
            var p0 = pt(coords[0][0], coords[0][1]);
            h.moveTo(p0[0], p0[1]);
            for (var i = 1; i < coords.length; i++) {
                var pi = pt(coords[i][0], coords[i][1]);
                h.lineTo(pi[0], pi[1]);
            }
            h.closePath();
            return h;
        }

        if (prof.type === 'i_section') {
            var hw = prof.bf * 0.5, hd = prof.d * 0.5, htw = prof.tw * 0.5, tf = prof.tf;
            return [makePoly([
                [-hw, -hd], [hw, -hd], [hw, -hd + tf], [htw, -hd + tf],
                [htw, hd - tf], [hw, hd - tf], [hw, hd], [-hw, hd],
                [-hw, hd - tf], [-htw, hd - tf], [-htw, -hd + tf], [-hw, -hd + tf]
            ])];
        }
        if (prof.type === 'box') {
            var bhw = prof.bf * 0.5, bhd = prof.d * 0.5;
            var ihw = Math.max(0.01, bhw - prof.tw), ihd = Math.max(0.01, bhd - prof.tf);
            var boxS = makePoly([[-bhw, -bhd], [bhw, -bhd], [bhw, bhd], [-bhw, bhd]]);
            boxS.holes.push(makePath([[-ihw, -ihd], [-ihw, ihd], [ihw, ihd], [ihw, -ihd]]));
            return [boxS];
        }
        if (prof.type === 'channel') {
            var chw = prof.bf * 0.5, chd = prof.d * 0.5, ctf = prof.tf, ctw = prof.tw;
            return [makePoly([
                [-chw, -chd], [chw, -chd], [chw, -chd + ctf], [-chw + ctw, -chd + ctf],
                [-chw + ctw, chd - ctf], [chw, chd - ctf], [chw, chd], [-chw, chd]
            ])];
        }
        if (prof.type === 'tee') {
            var thw = prof.bf * 0.5, thd = prof.d * 0.5, thtw = prof.tw * 0.5, ttf = prof.tf;
            return [makePoly([
                [-thtw, -thd], [thtw, -thd], [thtw, thd - ttf], [thw, thd - ttf],
                [thw, thd], [-thw, thd], [-thw, thd - ttf], [-thtw, thd - ttf]
            ])];
        }
        if (prof.type === 'single_angle') {
            var ah = prof.d * 0.5, ab = prof.bf * 0.5, at = prof.t;
            return [makePoly([
                [-ab, -ah], [ab, -ah], [ab, -ah + at], [-ab + at, -ah + at],
                [-ab + at, ah], [-ab, ah]
            ])];
        }
        if (prof.type === 'double_angle') {
            var dh = prof.d * 0.5, db = prof.bf, dt = prof.t, hg = prof.gap * 0.5;
            var rightL = makePoly([
                [hg, -dh], [hg + db, -dh], [hg + db, -dh + dt], [hg + dt, -dh + dt],
                [hg + dt, dh], [hg, dh]
            ]);
            var leftL = makePoly([
                [-hg - db, -dh], [-hg, -dh], [-hg, dh], [-hg - dt, dh],
                [-hg - dt, -dh + dt], [-hg - db, -dh + dt]
            ]);
            return [leftL, rightL];
        }
        if (prof.type === 'pipe') {
            var ro = prof.d * 0.5, ri = Math.max(0.01, ro - prof.t);
            var ps = new THREE.Shape();
            ps.absarc(0, 0, ro, 0, Math.PI * 2, false);
            var ph = new THREE.Path();
            ph.absarc(0, 0, ri, 0, Math.PI * 2, true);
            ps.holes.push(ph);
            return [ps];
        }
        return [makePoly([[-0.1, -0.1], [0.1, -0.1], [0.1, 0.1], [-0.1, 0.1]])];
    }

    function getExtrudedProfileGeometry(prof, len, isColumn) {
        var lenKey = len.toFixed(3);
        var key = [
            prof.type, isColumn ? 'C' : 'B',
            (prof.d || 0).toFixed(3), (prof.bf || 0).toFixed(3),
            (prof.tf || prof.t || 0).toFixed(3), (prof.tw || 0).toFixed(3),
            lenKey
        ].join('|');
        if (_profileGeomCache[key]) return _profileGeomCache[key];

        var shapes = buildProfileShapes(prof, isColumn);
        var geom = new THREE.ExtrudeGeometry(shapes, {
            depth: len,
            bevelEnabled: false,
            curveSegments: prof.type === 'pipe' ? 12 : 1,
            steps: 1
        });
        // Center extrusion along local Z (-len/2 .. +len/2)
        geom.translate(0, 0, -len * 0.5);
        if (isColumn) {
            // Rotate extrusion axis (+Z) straight UP (+Y); shape X stays along global X at BETA=0
            geom.rotateX(-Math.PI / 2);
        }
        geom.computeVertexNormals();
        _profileGeomCache[key] = geom;
        return geom;
    }

    function setInfo(msg) {
        var el = document.getElementById('viewer-selection-info');
        if (el) el.textContent = msg;
    }

    function isPointInClip(pt, eps) {
        var c = Steel3D.clip;
        if (!c || !c.enabled || !pt) return true;
        var e = eps || 0;
        return pt.x >= c.xMin - e && pt.x <= c.xMax + e &&
               pt.y >= c.yMin - e && pt.y <= c.yMax + e &&
               pt.z >= c.zMin - e && pt.z <= c.zMax + e;
    }

    Steel3D.init = function (containerEl, callbacks) {
        if (Steel3D.initialized) return true;
        if (!containerEl || typeof global.THREE === 'undefined') return false;
        Steel3D.container = containerEl;
        Steel3D.labelLayer = document.getElementById('three-labels');
        if (typeof callbacks === 'function') {
            Steel3D.callbacks = { onSelect: callbacks };
        } else {
            Steel3D.callbacks = callbacks || {};
        }

        var w = Math.max(320, containerEl.clientWidth || 800);
        var h = Math.max(260, containerEl.clientHeight || 520);
        var scene = new THREE.Scene();
        scene.background = new THREE.Color(0xf1f5f9);
        Steel3D.scene = scene;

        var cam = new THREE.PerspectiveCamera(42, w / h, 0.2, 5000);
        Steel3D.camera = cam;

        var ren;
        try {
            ren = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
        } catch (err) {
            containerEl.innerHTML = '<div style="padding:20px;color:#b91c1c;">WebGL unavailable: ' + err.message + '</div>';
            return false;
        }
        ren.setSize(w, h);
        ren.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        ren.localClippingEnabled = true;
        if (Steel3D.labelLayer) containerEl.insertBefore(ren.domElement, Steel3D.labelLayer);
        else containerEl.appendChild(ren.domElement);
        Steel3D.renderer = ren;

        scene.add(new THREE.AmbientLight(0xffffff, 0.78));
        var d1 = new THREE.DirectionalLight(0xffffff, 0.68); d1.position.set(60, 100, 70); scene.add(d1);
        var d2 = new THREE.DirectionalLight(0x93c5fd, 0.28); d2.position.set(-50, 30, -40); scene.add(d2);

        [
            'grid', 'levels', 'plates', 'columns', 'main_beams', 'sec_beams', 'add_beams',
            'bracings_vert', 'bracings_horiz', 'bracings_frame_horiz', 'trusses', 'supports', 'nodes', 'axes',
            'measure', 'beam_pick', 'wind', 'clip_box'
        ].forEach(function (k) {
            var g = new THREE.Group();
            Steel3D.groups[k] = g;
            scene.add(g);
        });

        bindInteractionEvents(ren.domElement);
        window.addEventListener('resize', Steel3D.resize);
        Steel3D.initialized = true;
        return true;
    };

    function bindInteractionEvents(dom) {
        dom.addEventListener('contextmenu', function (e) { e.preventDefault(); });

        // Marquee rubber-band overlay (L->R blue Window, R->L green dashed Crossing)
        var boxEl = document.createElement('div');
        boxEl.style.cssText = 'position:absolute;pointer-events:none;z-index:25;display:none;box-sizing:border-box;border-radius:2px;';
        var boxTag = document.createElement('span');
        boxTag.style.cssText = 'position:absolute;right:4px;bottom:2px;font-size:10px;font-weight:700;padding:0 4px;border-radius:2px;font-family:sans-serif;';
        boxEl.appendChild(boxTag);
        if (Steel3D.container) Steel3D.container.appendChild(boxEl);

        var marquee = { active: false, startX: 0, startY: 0, curX: 0, curY: 0 };
        function hideMarquee() { marquee.active = false; boxEl.style.display = 'none'; }
        function updateMarqueeVisual() {
            var rect = dom.getBoundingClientRect();
            var x1 = Math.max(0, Math.min(rect.width, marquee.startX));
            var y1 = Math.max(0, Math.min(rect.height, marquee.startY));
            var x2 = Math.max(0, Math.min(rect.width, marquee.curX));
            var y2 = Math.max(0, Math.min(rect.height, marquee.curY));
            var w = Math.abs(x2 - x1), h = Math.abs(y2 - y1);
            var isCrossing = x2 < x1;
            boxEl.style.left = Math.min(x1, x2) + 'px';
            boxEl.style.top = Math.min(y1, y2) + 'px';
            boxEl.style.width = w + 'px';
            boxEl.style.height = h + 'px';
            boxEl.style.display = (w > 2 || h > 2) ? 'block' : 'none';
            if (isCrossing) {
                boxEl.style.border = '1.5px dashed #027502';
                boxEl.style.background = 'rgba(2, 117, 2, 0.14)';
                boxTag.textContent = 'Crossing';
                boxTag.style.background = 'rgba(2, 117, 2, 0.85)';
                boxTag.style.color = '#fff';
            } else {
                boxEl.style.border = '1.5px solid #2563eb';
                boxEl.style.background = 'rgba(37, 99, 235, 0.13)';
                boxTag.textContent = 'Window';
                boxTag.style.background = 'rgba(37, 99, 235, 0.85)';
                boxTag.style.color = '#fff';
            }
        }
        function shouldBoxSelect(e) {
            if (e.button !== 0 || e.altKey || e.shiftKey) return false;
            var mode = Steel3D.state.interactionMode;
            if (mode === 'multi' || mode === 'select_node') return true;
            if ((e.ctrlKey || e.metaKey) && mode === 'inspect') return true;
            return false;
        }

        dom.addEventListener('pointerdown', function (e) {
            Steel3D.ptr = { down: true, btn: e.button, shift: e.shiftKey, x: e.clientX, y: e.clientY, moved: false };
            if (shouldBoxSelect(e)) {
                var rect = dom.getBoundingClientRect();
                marquee.active = true;
                marquee.startX = e.clientX - rect.left;
                marquee.startY = e.clientY - rect.top;
                marquee.curX = marquee.startX;
                marquee.curY = marquee.startY;
            } else {
                hideMarquee();
            }
            try { dom.setPointerCapture(e.pointerId); } catch (err) {}
        });

        dom.addEventListener('pointermove', function (e) {
            if (!Steel3D.ptr.down) {
                updateHoverHighlight(e);
                return;
            }
            var dx = e.clientX - Steel3D.ptr.x, dy = e.clientY - Steel3D.ptr.y;
            if (Math.abs(dx) + Math.abs(dy) > 3) Steel3D.ptr.moved = true;
            Steel3D.ptr.x = e.clientX; Steel3D.ptr.y = e.clientY;
            if (marquee.active) {
                var rect = dom.getBoundingClientRect();
                marquee.curX = e.clientX - rect.left;
                marquee.curY = e.clientY - rect.top;
                if (Math.abs(marquee.curX - marquee.startX) > 4 || Math.abs(marquee.curY - marquee.startY) > 4) {
                    Steel3D.ptr.moved = true;
                    updateMarqueeVisual();
                }
                return;
            }
            if (Steel3D.ptr.btn === 2 || Steel3D.ptr.btn === 1 || e.shiftKey || Steel3D.ptr.shift) {
                var sc = Steel3D.orbit.radius * 0.0014;
                var right = new THREE.Vector3(), up = new THREE.Vector3();
                Steel3D.camera.matrix.extractBasis(right, up, new THREE.Vector3());
                Steel3D.orbit.target.x += (-right.x * dx + up.x * dy) * sc;
                Steel3D.orbit.target.y += (-right.y * dx + up.y * dy) * sc;
                Steel3D.orbit.target.z += (-right.z * dx + up.z * dy) * sc;
            } else {
                Steel3D.orbit.theta -= dx * 0.0075;
                Steel3D.orbit.phi = Math.max(0.05, Math.min(Math.PI - 0.05, Steel3D.orbit.phi - dy * 0.0075));
            }
            updateCam();
        });

        dom.addEventListener('pointerup', function (e) {
            var wasMarquee = marquee.active && Steel3D.ptr.moved &&
                (Math.abs(marquee.curX - marquee.startX) > 5 || Math.abs(marquee.curY - marquee.startY) > 5);
            var sx = marquee.startX, sy = marquee.startY, ex = marquee.curX, ey = marquee.curY;
            hideMarquee();
            var wasClick = Steel3D.ptr.down && !Steel3D.ptr.moved && Steel3D.ptr.btn === 0;
            Steel3D.ptr.down = false;
            if (wasMarquee) applyMarqueeSelection(sx, sy, ex, ey);
            else if (wasClick) pickEntity(e);
        });

        dom.addEventListener('pointercancel', function () { hideMarquee(); Steel3D.ptr.down = false; });

        dom.addEventListener('dblclick', function (e) {
            if (!Steel3D.callbacks.onDoubleClick) return;
            var hit = raycastPick(e, 'Member');
            if (hit && hit.object.userData && hit.object.userData.entity) {
                Steel3D.callbacks.onDoubleClick(hit.object.userData.entity, e);
            }
        });

        dom.addEventListener('wheel', function (e) {
            e.preventDefault();
            Steel3D.orbit.radius = Math.max(1.5, Math.min(1000, Steel3D.orbit.radius * (e.deltaY > 0 ? 1.12 : 0.89)));
            updateCam();
        }, { passive: false });
    }

    function updateCam() {
        if (!Steel3D.camera || !Steel3D.renderer) return;
        var o = Steel3D.orbit;
        var sp = Math.sin(o.phi);
        Steel3D.camera.position.set(
            o.target.x + o.radius * sp * Math.sin(o.theta),
            o.target.y + o.radius * Math.cos(o.phi),
            o.target.z + o.radius * sp * Math.cos(o.theta)
        );
        Steel3D.camera.lookAt(o.target.x, o.target.y, o.target.z);
        Steel3D.camera.updateMatrixWorld();
        Steel3D.render();
    }

    function updateAxisGizmo() {
        var gizmo = document.getElementById('three-axis-gizmo');
        if (!gizmo || !Steel3D.camera) return;
        gizmo.style.display = Steel3D.state.visibility.axes === false ? 'none' : 'block';
        if (Steel3D.state.visibility.axes === false) return;

        var right = new THREE.Vector3(), up = new THREE.Vector3(), fwd = new THREE.Vector3();
        Steel3D.camera.matrix.extractBasis(right, up, fwd);
        var axes = [
            { name: 'X', vec: new THREE.Vector3(1, 0, 0), color: '#ef4444' },
            { name: 'Y', vec: new THREE.Vector3(0, 1, 0), color: '#22c55e' },
            { name: 'Z', vec: new THREE.Vector3(0, 0, 1), color: '#3b82f6' }
        ].map(function (a) {
            return { name: a.name, color: a.color, sx: a.vec.dot(right), sy: -a.vec.dot(up), depth: a.vec.dot(fwd) };
        }).sort(function (a, b) { return a.depth - b.depth; });

        var cx = 42, cy = 42, len = 25;
        var svg = ['<svg width="84" height="84" viewBox="0 0 84 84" style="display:block;font-family:monospace;">'];
        axes.forEach(function (a) {
            var x2 = cx + a.sx * len, y2 = cy + a.sy * len;
            var lx = cx + a.sx * (len + 10), ly = cy + a.sy * (len + 10);
            svg.push('<line x1="' + cx + '" y1="' + cy + '" x2="' + x2.toFixed(1) + '" y2="' + y2.toFixed(1) + '" stroke="' + a.color + '" stroke-width="2.6" stroke-linecap="round"/>');
            svg.push('<circle cx="' + x2.toFixed(1) + '" cy="' + y2.toFixed(1) + '" r="2.4" fill="' + a.color + '"/>');
            svg.push('<text x="' + lx.toFixed(1) + '" y="' + (ly + 3.5).toFixed(1) + '" text-anchor="middle" font-size="11" font-weight="bold" fill="' + a.color + '">' + a.name + '</text>');
        });
        svg.push('<circle cx="' + cx + '" cy="' + cy + '" r="2.8" fill="#334155"/></svg>');
        gizmo.innerHTML = svg.join('');
    }

    function updateHudLabels() {
        var layer = Steel3D.labelLayer;
        if (!layer || !Steel3D.camera || !Steel3D.renderer) return;
        layer.innerHTML = '';
        var vis = Steel3D.state.visibility;
        var anyMem = Boolean(vis.memberLabels || vis.colLabels || vis.beamLabels || vis.braceLabels);
        if (!vis.nodeLabels && !anyMem && !vis.plateLabels && !vis.gridLabels && !vis.floorLabels && vis.axes === false && !Steel3D.labelsData.measure) return;

        var w = Steel3D.renderer.domElement.clientWidth;
        var h = Steel3D.renderer.domElement.clientHeight;
        var cam = Steel3D.camera;
        var frag = document.createDocumentFragment();

        function projectLabel(pt, text, cls) {
            if (cls !== 'measure-lbl' && cls !== 'grid-lbl' && cls.indexOf('axis-') === -1 && !isPointInClip(pt, 0.08)) return;
            var v = new THREE.Vector3(pt.x, pt.y, pt.z).project(cam);
            if (v.z < -1 || v.z > 1) return;
            var sx = (v.x * 0.5 + 0.5) * w, sy = (-v.y * 0.5 + 0.5) * h;
            if (sx < -20 || sx > w + 20 || sy < -20 || sy > h + 20) return;
            var el = document.createElement('div');
            el.className = 'viewer-hud-label ' + cls;
            el.textContent = text;
            el.style.left = sx.toFixed(1) + 'px';
            el.style.top = sy.toFixed(1) + 'px';
            frag.appendChild(el);
        }

        if (Steel3D.labelsData.measure) {
            projectLabel(Steel3D.labelsData.measure, Steel3D.labelsData.measure.text, 'measure-lbl');
        }
        if (vis.axes !== false) {
            (Steel3D.labelsData.axes || []).forEach(function (a) { projectLabel(a, a.text, a.cls); });
        }
        if (vis.gridLabels || vis.floorLabels) {
            var clipOn = Boolean(Steel3D.clip && Steel3D.clip.enabled);
            (Steel3D.labelsData.grids || []).forEach(function (g) {
                if (g.isLevelLabel) {
                    if (vis.floorLabels && !clipOn) projectLabel(g, g.text, 'grid-lbl');
                } else {
                    if (vis.gridLabels) projectLabel(g, g.text, 'grid-lbl');
                }
            });
        }
        if (vis.nodeLabels) {
            (Steel3D.labelsData.nodes || []).forEach(function (n) { projectLabel(n, n.text, 'node-lbl'); });
        }
        if (anyMem) {
            (Steel3D.labelsData.members || []).forEach(function (ml) {
                if (ml.group === 'col' && (vis.memberLabels || vis.colLabels)) projectLabel(ml, ml.text, 'col-lbl');
                else if (ml.group === 'beam' && (vis.memberLabels || vis.beamLabels)) projectLabel(ml, ml.text, 'beam-lbl');
                else if (ml.group === 'brace' && (vis.memberLabels || vis.braceLabels)) projectLabel(ml, ml.text, 'brace-lbl');
            });
        }
        if (vis.plateLabels) {
            (Steel3D.labelsData.plates || []).forEach(function (p) { projectLabel(p, p.text, 'plate-lbl'); });
        }
        layer.appendChild(frag);
    }

    Steel3D.render = function () {
        if (!Steel3D.renderer || !Steel3D.scene || !Steel3D.camera) return;
        Steel3D.renderer.render(Steel3D.scene, Steel3D.camera);
        updateHudLabels();
        updateAxisGizmo();
    };

    Steel3D.resize = function () {
        if (!Steel3D.initialized || !Steel3D.container || !Steel3D.renderer) return;
        var w = Math.max(260, Steel3D.container.clientWidth || 800);
        var h = Math.max(240, Steel3D.container.clientHeight || 500);
        Steel3D.camera.aspect = w / h;
        Steel3D.camera.updateProjectionMatrix();
        Steel3D.renderer.setSize(w, h);
        Steel3D.render();
    };

    var _nodeCircleTex = null;
    function getNodeCircleTexture() {
        if (_nodeCircleTex) return _nodeCircleTex;
        if (typeof document === 'undefined' || !document.createElement) return null;
        var c = document.createElement('canvas');
        c.width = 64;
        c.height = 64;
        var ctx = c.getContext('2d');
        if (!ctx) return null;
        ctx.clearRect(0, 0, 64, 64);
        ctx.beginPath();
        ctx.arc(32, 32, 23, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.lineWidth = 6;
        ctx.strokeStyle = '#334155';
        ctx.stroke();
        _nodeCircleTex = new THREE.CanvasTexture(c);
        return _nodeCircleTex;
    }

    function getBaseColorForObject(obj) {
        var ent = obj && obj.userData && obj.userData.entity;
        if (ent && ent.type === 'Node') {
            if (Steel3D.selectedNodeIds[ent.id]) return COLORS.highlight;
            if (Steel3D.beamNodeIds[ent.id]) return 0xf59e0b;
            if (Steel3D.measureNodeIds[ent.id]) return 0x2dd4bf;
            if (Steel3D.pickedNodeIds[ent.id]) return COLORS.highlight;
            if (Steel3D.state.interactionMode === 'select_node') return 0xffffff;
        }
        if (ent && ent.geomKey && Steel3D.selectedKeys[ent.geomKey]) return COLORS.highlight;
        return (obj && obj.userData && obj.userData.origColor !== undefined) ? obj.userData.origColor : 0xffffff;
    }

    function refreshAllSelectionColors() {
        var mode = Steel3D.state.interactionMode;
        var isNodeMode = (mode === 'select_node' || mode === 'pick_nodes' || mode === 'pick_beam' || mode === 'measure');
        Steel3D.pickables.forEach(function (obj) {
            var ent = obj.userData && obj.userData.entity;
            if (obj.material && obj.material.color) obj.material.color.setHex(getBaseColorForObject(obj));
            if (ent && ent.type === 'Plate' && obj.material) {
                var sel = Boolean((Steel3D.selectedHighlight && Steel3D.selectedHighlight.obj === obj) || (ent.geomKey && Steel3D.selectedKeys[ent.geomKey]));
                obj.material.opacity = sel ? 0.68 : 0.28;
            }
            if (ent && ent.type === 'Node') {
                var hi = Boolean(Steel3D.pickedNodeIds[ent.id] || Steel3D.beamNodeIds[ent.id] || Steel3D.measureNodeIds[ent.id] || Steel3D.selectedNodeIds[ent.id]);
                var baseDia = obj.userData.baseDia || 0.26;
                var mult = isNodeMode ? (hi ? 1.35 : 1.0) : (hi ? 1.25 : 0.8);
                var d = baseDia * mult;
                obj.scale.set(d, d, 1);
                if (obj.material) obj.material.depthTest = !isNodeMode;
                obj.renderOrder = isNodeMode ? 12 : 0;
            }
        });
        Steel3D.render();
    }

    function clearHoverHighlight() {
        if (!Steel3D.hoverHighlight || !Steel3D.hoverHighlight.obj) return;
        var h = Steel3D.hoverHighlight;
        var ent = h.obj.userData && h.obj.userData.entity;
        if (h.obj.material && h.obj.material.color) h.obj.material.color.setHex(getBaseColorForObject(h.obj));
        if (h.obj.material && ent && ent.type === 'Plate') {
            var sel = Boolean((Steel3D.selectedHighlight && Steel3D.selectedHighlight.obj === h.obj) || (ent.geomKey && Steel3D.selectedKeys[ent.geomKey]));
            h.obj.material.opacity = sel ? 0.68 : 0.28;
        } else if (h.obj.material && h.origOpacity !== undefined) {
            h.obj.material.opacity = h.origOpacity;
        }
        Steel3D.hoverHighlight = null;
        Steel3D.render();
    }

    function raycastPick(event, filterType) {
        if (!Steel3D.renderer || !Steel3D.camera || !Steel3D.pickables.length) return null;
        var rect = Steel3D.renderer.domElement.getBoundingClientRect();
        var mouse = new THREE.Vector2(
            ((event.clientX - rect.left) / rect.width) * 2 - 1,
            -((event.clientY - rect.top) / rect.height) * 2 + 1
        );
        var rc = new THREE.Raycaster();
        rc.params.Line = { threshold: 0.45 };
        rc.setFromCamera(mouse, Steel3D.camera);
        var hits = rc.intersectObjects(Steel3D.pickables, false);
        return hits.find(function (h) {
            if (!h.object.visible || !h.object.parent || !h.object.parent.visible) return false;
            var ent = h.object.userData && h.object.userData.entity;
            if (!ent) return false;
            if (!isPointInClip(h.point, 0.06)) return false;
            if (filterType === 'Member') return ent.type === 'Member';
            if (filterType === 'MemberOrPlate') return ent.type === 'Member' || ent.type === 'Plate';
            if (filterType === 'Plate') return ent.type === 'Plate';
            if (filterType === 'Node') return ent.type === 'Node';
            return true;
        }) || null;
    }

    function computeOrthoBeamSnap(node1Ent, beamEnt) {
        if (!node1Ent || !beamEnt || beamEnt.type !== 'Member' || beamEnt.kind === 'column' || beamEnt.isTruss) return null;
        var m = Steel3D.lastModel;
        if (!m || !m.nodeById) return null;
        var n1 = m.nodeById[node1Ent.id];
        var mem = m.members.find(function (x) { return x.id === beamEnt.id; });
        if (!n1 || !mem) return null;
        var a = m.nodeById[mem.n1], b = m.nodeById[mem.n2];
        if (!a || !b) return null;
        var dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
        var len2XZ = dx * dx + dz * dz;
        if (len2XZ < 1e-8) return null;
        var t = Math.max(0, Math.min(1, ((n1.x - a.x) * dx + (n1.z - a.z) * dz) / len2XZ));
        var sx = a.x + dx * t, sy = a.y + dy * t, sz = a.z + dz * t;
        var endNode = null;
        if (Math.hypot(sx - a.x, sy - a.y, sz - a.z) <= 0.01) endNode = a;
        else if (Math.hypot(sx - b.x, sy - b.y, sz - b.z) <= 0.01) endNode = b;
        var lenM = Math.hypot(sx - n1.x, sy - n1.y, sz - n1.z);
        if (lenM < 0.01) return null;
        return { beamMem: mem, beamEnt: beamEnt, node1: n1, snap: { x: sx, y: sy, z: sz }, t: t, endSnapNode: endNode, lenM: lenM };
    }

    function updateOrthoBeamPreview(snap) {
        disposeGroup(Steel3D.groups.beam_pick);
        if (!snap) return;
        var p1 = new THREE.Vector3(snap.node1.x, snap.node1.y, snap.node1.z);
        var p2 = new THREE.Vector3(snap.snap.x, snap.snap.y, snap.snap.z);
        var ln = new THREE.Line(
            new THREE.BufferGeometry().setFromPoints([p1, p2]),
            new THREE.LineDashedMaterial({ color: 0x027502, dashSize: 0.4, gapSize: 0.2 })
        );
        ln.computeLineDistances();
        Steel3D.groups.beam_pick.add(ln);
        var dot = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 12), new THREE.MeshBasicMaterial({ color: 0x027502 }));
        dot.position.copy(p2);
        Steel3D.groups.beam_pick.add(dot);
    }

    function rebuildBeamPickVisual() {
        disposeGroup(Steel3D.groups.beam_pick);
        var bn = Steel3D.beamNodes;
        if (bn.length !== 2 || !Steel3D.lastModel) return;
        var a = Steel3D.lastModel.nodeById[bn[0].id], b = Steel3D.lastModel.nodeById[bn[1].id];
        if (!a || !b) return;
        Steel3D.groups.beam_pick.add(new THREE.Line(
            new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(a.x, a.y, a.z), new THREE.Vector3(b.x, b.y, b.z)]),
            new THREE.LineBasicMaterial({ color: 0xf59e0b })
        ));
    }

    function rebuildMeasureVisual() {
        disposeGroup(Steel3D.groups.measure);
        Steel3D.labelsData.measure = null;
        var mn = Steel3D.measureNodes;
        if (mn.length !== 2 || !Steel3D.lastModel) return;
        var a = Steel3D.lastModel.nodeById[mn[0].id], b = Steel3D.lastModel.nodeById[mn[1].id];
        if (!a || !b) return;
        var p1 = new THREE.Vector3(a.x, a.y, a.z), p2 = new THREE.Vector3(b.x, b.y, b.z);
        Steel3D.groups.measure.add(new THREE.Line(
            new THREE.BufferGeometry().setFromPoints([p1, p2]),
            new THREE.LineBasicMaterial({ color: 0x2dd4bf })
        ));
        var dist = p1.distanceTo(p2);
        var mid = p1.clone().add(p2).multiplyScalar(0.5);
        Steel3D.labelsData.measure = { x: mid.x, y: mid.y, z: mid.z, text: dist.toFixed(3) + ' m' };
    }

    function updateHoverHighlight(event) {
        var mode = Steel3D.state.interactionMode;
        var isDel = mode === 'delete', isDelPlate = mode === 'delete_slab';
        var isPickNodes = mode === 'pick_nodes', isPickBeam = mode === 'pick_beam';
        var isMeasure = mode === 'measure', isSelNode = mode === 'select_node';
        var isMulti = mode === 'multi';
        var hasOneBeam = isPickBeam && Steel3D.beamNodes.length === 1;
        var filter = isDelPlate ? 'Plate'
            : ((isPickNodes || isMeasure || isSelNode) ? 'Node'
            : (isPickBeam ? (hasOneBeam ? false : 'Node')
            : (isMulti ? 'MemberOrPlate' : false)));
        var hit = raycastPick(event, filter);
        if (hasOneBeam && hit && hit.object.userData && hit.object.userData.entity) {
            var he = hit.object.userData.entity;
            if (he.type === 'Plate' || (he.type === 'Member' && (he.kind === 'column' || he.isTruss))) {
                var nHit = raycastPick(event, 'Node');
                var bHit = raycastPick(event, 'Member');
                hit = nHit || (bHit && bHit.object.userData.entity.kind !== 'column' && !bHit.object.userData.entity.isTruss ? bHit : null);
            }
        }
        var hitObj = hit ? hit.object : null;
        if (hasOneBeam && hitObj && hitObj.userData.entity.type === 'Member') {
            var snap = computeOrthoBeamSnap(Steel3D.beamNodes[0], hitObj.userData.entity);
            updateOrthoBeamPreview(snap);
            Steel3D.render();
            if (snap) {
                setInfo((snap.endSnapNode ? 'SNAP END NODE #' + snap.endSnapNode.id : 'ORTHO SNAP ON BEAM #' + snap.beamMem.id + ' (' + snap.snap.x.toFixed(2) + ', ' + snap.snap.y.toFixed(2) + ', ' + snap.snap.z.toFixed(2) + ')') + ' · L=' + snap.lenM.toFixed(3) + ' m — Click to add & split!');
            }
        } else if (hasOneBeam && !hitObj) {
            rebuildBeamPickVisual();
            Steel3D.render();
        }
        if (Steel3D.hoverHighlight && Steel3D.hoverHighlight.obj === hitObj) return;
        clearHoverHighlight();
        if (!hitObj || !hitObj.material || !hitObj.material.color) return;
        var ent = hitObj.userData.entity;
        Steel3D.hoverHighlight = { obj: hitObj, origOpacity: hitObj.material.opacity };
        hitObj.material.color.setHex((isDel || isDelPlate) ? 0xef4444 : 0x22d3ee);
        if (ent.type === 'Plate') hitObj.material.opacity = isDelPlate ? 0.72 : 0.56;
        Steel3D.render();

        if (isDelPlate) setInfo('CLICK TO REMOVE DECK: Plate #' + ent.id + ' (' + ent.thickness + ', ' + ent.level + ')');
        else if (isDel) setInfo('CLICK TO REMOVE: Member #' + ent.id + ' (' + ent.kind + ', ' + ent.gridInfo + ')');
        else if (isMeasure) setInfo('CLICK TO MEASURE (' + (Steel3D.measureNodes.length === 1 ? '2/2' : '1/2') + '): Node #' + ent.id + ' (' + ent.coords + ')');
        else if (isPickNodes) setInfo('PICK DECK NODE (' + (Steel3D.pickedNodes.length + 1) + '/4): Node #' + ent.id + ' (' + ent.coords + ')');
        else if (isPickBeam && ent.type === 'Node') setInfo('PICK BEAM NODE (' + (Steel3D.beamNodes.length + 1) + '/2): Node #' + ent.id + ' (' + ent.coords + ')');
        else if (ent.type === 'Plate') setInfo('Plate #' + ent.id + ' (' + ent.thickness + ', ' + ent.level + ')');
        else if (ent.type === 'Node' || ent.type === 'Support Node') setInfo(ent.type + ' #' + ent.id + ' (' + ent.coords + ')');
        else setInfo('Member #' + ent.id + ' (' + ent.kind + ', ' + ent.gridInfo + ', BETA=' + ent.beta + '°' + (ent.tosOffsetMm ? ', TOS ' + ent.tosOffsetMm + 'mm' : '') + ')');
    }

    function notifyMulti() {
        if (!Steel3D.callbacks.onMultiSelect) return;
        Steel3D.callbacks.onMultiSelect(Steel3D.getSelectedItems());
    }
    function notifyMeasure() {
        rebuildMeasureVisual();
        if (!Steel3D.callbacks.onMeasure) return;
        var mn = Steel3D.measureNodes;
        if (mn.length === 2 && Steel3D.lastModel) {
            var a = Steel3D.lastModel.nodeById[mn[0].id], b = Steel3D.lastModel.nodeById[mn[1].id];
            if (a && b) {
                var dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
                Steel3D.callbacks.onMeasure({ n1: a, n2: b, dx: dx, dy: dy, dz: dz, plan: Math.hypot(dx, dz), dist: Math.hypot(dx, dy, dz) });
                return;
            }
        }
        Steel3D.callbacks.onMeasure(mn.length === 1 ? { pendingNode: mn[0] } : null);
    }
    function notifyBeamNodes() {
        rebuildBeamPickVisual();
        if (Steel3D.callbacks.onPickBeamNodes) Steel3D.callbacks.onPickBeamNodes(Steel3D.beamNodes.slice());
    }
    function notifyPickedNodes() {
        if (Steel3D.callbacks.onPickNodes) Steel3D.callbacks.onPickNodes(Steel3D.pickedNodes.slice());
    }

    function toggleBeamNode(ent) {
        if (Steel3D.beamNodeIds[ent.id]) {
            delete Steel3D.beamNodeIds[ent.id];
            Steel3D.beamNodes = Steel3D.beamNodes.filter(function (n) { return n.id !== ent.id; });
        } else {
            if (Steel3D.beamNodes.length >= 2) { Steel3D.beamNodes = [ent]; Steel3D.beamNodeIds = {}; }
            Steel3D.beamNodeIds[ent.id] = true;
            Steel3D.beamNodes.push(ent);
        }
        notifyBeamNodes();
        refreshAllSelectionColors();
    }

    function pickEntity(event) {
        var mode = Steel3D.state.interactionMode;
        var isMulti = (mode === 'multi') || Boolean(event && (event.ctrlKey || event.metaKey || event.shiftKey) && mode === 'inspect');

        if (mode === 'select_node') {
            clearHoverHighlight();
            var sn = raycastPick(event, 'Node');
            if (sn) {
                var se = sn.object.userData.entity;
                if (event.ctrlKey || event.metaKey) {
                    if (Steel3D.selectedNodeIds[se.id]) { delete Steel3D.selectedNodeIds[se.id]; delete Steel3D.selectedNodeMap[se.id]; }
                    else { Steel3D.selectedNodeIds[se.id] = true; Steel3D.selectedNodeMap[se.id] = se; }
                } else {
                    Steel3D.selectedNodeIds = {}; Steel3D.selectedNodeMap = {};
                    Steel3D.selectedNodeIds[se.id] = true; Steel3D.selectedNodeMap[se.id] = se;
                }
                refreshAllSelectionColors();
                if (Steel3D.callbacks.onSelect) Steel3D.callbacks.onSelect(se);
            } else {
                Steel3D.selectedNodeIds = {}; Steel3D.selectedNodeMap = {};
                refreshAllSelectionColors();
                if (Steel3D.callbacks.onSelect) Steel3D.callbacks.onSelect(null);
            }
            return;
        }
        if (mode === 'pick_beam') {
            clearHoverHighlight();
            var bHit = raycastPick(event, 'Node');
            if (bHit) { toggleBeamNode(bHit.object.userData.entity); return; }
            if (Steel3D.beamNodes.length === 1 && Steel3D.callbacks.onPickBeamOrtho) {
                var bm = raycastPick(event, 'Member');
                var be = bm && bm.object.userData.entity;
                if (be && be.kind !== 'column' && !be.isTruss) {
                    var snap = computeOrthoBeamSnap(Steel3D.beamNodes[0], be);
                    if (snap) {
                        if (snap.endSnapNode) toggleBeamNode({ type: 'Node', id: snap.endSnapNode.id, coords: snap.endSnapNode.x + ', ' + snap.endSnapNode.y + ', ' + snap.endSnapNode.z });
                        else Steel3D.callbacks.onPickBeamOrtho(Steel3D.beamNodes[0], snap);
                    }
                }
            }
            return;
        }
        if (mode === 'measure') {
            clearHoverHighlight();
            var mh = raycastPick(event, 'Node');
            if (mh) {
                var me = mh.object.userData.entity;
                if (Steel3D.measureNodes.length >= 2) { Steel3D.measureNodes = [me]; Steel3D.measureNodeIds = {}; Steel3D.measureNodeIds[me.id] = true; }
                else if (Steel3D.measureNodeIds[me.id]) { Steel3D.measureNodes = []; Steel3D.measureNodeIds = {}; }
                else { Steel3D.measureNodes.push(me); Steel3D.measureNodeIds[me.id] = true; }
                notifyMeasure();
                refreshAllSelectionColors();
            }
            return;
        }
        if (mode === 'delete_slab') {
            clearHoverHighlight();
            var ph = raycastPick(event, 'Plate');
            if (ph && Steel3D.callbacks.onDeletePlate) Steel3D.callbacks.onDeletePlate(ph.object.userData.entity);
            return;
        }
        if (mode === 'pick_nodes') {
            clearHoverHighlight();
            var nh = raycastPick(event, 'Node');
            if (nh) {
                var ne = nh.object.userData.entity;
                if (Steel3D.pickedNodeIds[ne.id]) {
                    delete Steel3D.pickedNodeIds[ne.id];
                    Steel3D.pickedNodes = Steel3D.pickedNodes.filter(function (n) { return n.id !== ne.id; });
                } else if (Steel3D.pickedNodes.length < 4) {
                    Steel3D.pickedNodeIds[ne.id] = true;
                    Steel3D.pickedNodes.push(ne);
                } else {
                    setInfo('4 nodes already picked. Unselect one or click Add Deck.');
                    return;
                }
                refreshAllSelectionColors();
                notifyPickedNodes();
                if (Steel3D.callbacks.onSelect) Steel3D.callbacks.onSelect(ne);
            }
            return;
        }
        if (mode === 'delete') {
            clearHoverHighlight();
            var dh = raycastPick(event, 'Member');
            if (dh && Steel3D.callbacks.onDeleteMember) Steel3D.callbacks.onDeleteMember(dh.object.userData.entity);
            return;
        }

        var hit = raycastPick(event, isMulti ? 'MemberOrPlate' : false);
        if (isMulti) {
            clearHoverHighlight();
            if (hit) {
                var entM = hit.object.userData.entity;
                if (entM.geomKey) {
                    if (Steel3D.selectedKeys[entM.geomKey]) { delete Steel3D.selectedKeys[entM.geomKey]; delete Steel3D.selectedMap[entM.geomKey]; }
                    else { Steel3D.selectedKeys[entM.geomKey] = true; Steel3D.selectedMap[entM.geomKey] = entM; }
                    refreshAllSelectionColors();
                    notifyMulti();
                    if (Steel3D.callbacks.onSelect) Steel3D.callbacks.onSelect(entM);
                }
            }
            return;
        }

        // Single inspect mode
        Steel3D.selectedKeys = {};
        Steel3D.selectedMap = {};
        Steel3D.selectedHighlight = null;
        if (hit) {
            var ent = hit.object.userData.entity;
            if ((ent.type === 'Member' || ent.type === 'Plate') && ent.geomKey) {
                Steel3D.selectedKeys[ent.geomKey] = true;
                Steel3D.selectedMap[ent.geomKey] = ent;
            }
            Steel3D.selectedHighlight = { obj: hit.object };
            refreshAllSelectionColors();
            notifyMulti();
            if (Steel3D.callbacks.onSelect) Steel3D.callbacks.onSelect(ent);
        } else {
            refreshAllSelectionColors();
            notifyMulti();
            if (Steel3D.callbacks.onSelect) Steel3D.callbacks.onSelect(null);
        }
    }

    function segIntersectsRect(x1, y1, x2, y2, rx1, ry1, rx2, ry2) {
        function code(x, y) {
            var c = 0;
            if (x < rx1) c |= 1; else if (x > rx2) c |= 2;
            if (y < ry1) c |= 4; else if (y > ry2) c |= 8;
            return c;
        }
        var c1 = code(x1, y1), c2 = code(x2, y2);
        for (var i = 0; i < 8; i++) {
            if ((c1 | c2) === 0) return true;
            if ((c1 & c2) !== 0) return false;
            var co = c1 || c2, x = 0, y = 0;
            if (co & 8) { x = x1 + (x2 - x1) * (ry2 - y1) / (y2 - y1 || 1e-9); y = ry2; }
            else if (co & 4) { x = x1 + (x2 - x1) * (ry1 - y1) / (y2 - y1 || 1e-9); y = ry1; }
            else if (co & 2) { y = y1 + (y2 - y1) * (rx2 - x1) / (x2 - x1 || 1e-9); x = rx2; }
            else if (co & 1) { y = y1 + (y2 - y1) * (rx1 - x1) / (x2 - x1 || 1e-9); x = rx1; }
            if (co === c1) { x1 = x; y1 = y; c1 = code(x1, y1); }
            else { x2 = x; y2 = y; c2 = code(x2, y2); }
        }
        return false;
    }

    function applyMarqueeSelection(sx, sy, ex, ey) {
        var m = Steel3D.lastModel;
        if (!Steel3D.camera || !Steel3D.renderer || !m) return;
        var rect = Steel3D.renderer.domElement.getBoundingClientRect();
        var W = rect.width, H = rect.height;
        var rx1 = Math.min(sx, ex), rx2 = Math.max(sx, ex);
        var ry1 = Math.min(sy, ey), ry2 = Math.max(sy, ey);
        var isCrossing = ex < sx;
        var isNodeBox = Steel3D.state.interactionMode === 'select_node';

        function proj(v) {
            var p = v.clone().project(Steel3D.camera);
            return { x: (p.x * 0.5 + 0.5) * W, y: (-p.y * 0.5 + 0.5) * H, z: p.z };
        }
        function inside(p) { return p.z >= -1 && p.z <= 1 && p.x >= rx1 && p.x <= rx2 && p.y >= ry1 && p.y <= ry2; }

        if (isNodeBox) {
            Steel3D.pickables.forEach(function (obj) {
                var ent = obj.userData && obj.userData.entity;
                if (!ent || ent.type !== 'Node' || !obj.visible || !obj.parent.visible) return;
                if (!isPointInClip(obj.position, 0.01)) return;
                if (inside(proj(obj.position))) {
                    Steel3D.selectedNodeIds[ent.id] = true;
                    Steel3D.selectedNodeMap[ent.id] = ent;
                }
            });
            refreshAllSelectionColors();
            notifyMulti();
            return;
        }

        var memById = {}, plById = {};
        m.members.forEach(function (x) { memById[x.id] = x; });
        m.plates.forEach(function (x) { plById[x.id] = x; });
        var lastEnt = null;

        Steel3D.pickables.forEach(function (obj) {
            var ent = obj.userData && obj.userData.entity;
            if (!ent || (ent.type !== 'Member' && ent.type !== 'Plate') || !ent.geomKey) return;
            if (!obj.visible || !obj.parent.visible) return;
            var hit = false;
            if (ent.type === 'Member') {
                var mem = memById[ent.id];
                var a = mem && m.nodeById[mem.n1], b = mem && m.nodeById[mem.n2];
                if (!a || !b) return;
                var va = new THREE.Vector3(a.x, a.y, a.z), vb = new THREE.Vector3(b.x, b.y, b.z);
                var mid = va.clone().add(vb).multiplyScalar(0.5);
                if (!isPointInClip(va, 0.01) && !isPointInClip(vb, 0.01) && !isPointInClip(mid, 0.01)) return;
                var pa = proj(va), pb = proj(vb);
                if ((pa.z < -1 && pb.z < -1) || (pa.z > 1 && pb.z > 1)) return;
                hit = isCrossing ? segIntersectsRect(pa.x, pa.y, pb.x, pb.y, rx1, ry1, rx2, ry2) : (inside(pa) && inside(pb));
            } else {
                var pl = plById[ent.id];
                if (!pl) return;
                var wPts = pl.nodes.map(function (nid) { var nd = m.nodeById[nid]; return nd ? new THREE.Vector3(nd.x, nd.y, nd.z) : null; });
                if (wPts.some(function (v) { return !v; })) return;
                if (!wPts.some(function (v) { return isPointInClip(v, 0.01); })) return;
                var pPts = wPts.map(proj);
                if (isCrossing) {
                    hit = pPts.some(inside);
                    if (!hit) {
                        for (var ei = 0; ei < pPts.length; ei++) {
                            var ep1 = pPts[ei], ep2 = pPts[(ei + 1) % pPts.length];
                            if (segIntersectsRect(ep1.x, ep1.y, ep2.x, ep2.y, rx1, ry1, rx2, ry2)) { hit = true; break; }
                        }
                    }
                } else {
                    hit = pPts.every(inside);
                }
            }
            if (hit) {
                Steel3D.selectedKeys[ent.geomKey] = true;
                Steel3D.selectedMap[ent.geomKey] = ent;
                lastEnt = ent;
            }
        });
        refreshAllSelectionColors();
        notifyMulti();
        if (lastEnt && Steel3D.callbacks.onSelect) Steel3D.callbacks.onSelect(lastEnt);
    }

    function ensureClipPlanes() {
        var c = Steel3D.clip;
        if (!c._planes) {
            c._planes = [
                new THREE.Plane(new THREE.Vector3(1, 0, 0), 0),
                new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0),
                new THREE.Plane(new THREE.Vector3(0, 1, 0), 0),
                new THREE.Plane(new THREE.Vector3(0, -1, 0), 0),
                new THREE.Plane(new THREE.Vector3(0, 0, 1), 0),
                new THREE.Plane(new THREE.Vector3(0, 0, -1), 0)
            ];
        }
        return c._planes;
    }

    function rebuildClipBoxVisual() {
        var g = Steel3D.groups.clip_box;
        disposeGroup(g);
        var c = Steel3D.clip;
        if (!c.enabled || !c.showBox) return;
        var bg = new THREE.BoxGeometry(Math.max(0.05, c.xMax - c.xMin), Math.max(0.05, c.yMax - c.yMin), Math.max(0.05, c.zMax - c.zMin));
        var eg = new THREE.EdgesGeometry(bg);
        bg.dispose();
        var box = new THREE.LineSegments(eg, new THREE.LineBasicMaterial({ color: 0x0284c7, transparent: true, opacity: 0.85 }));
        box.position.set((c.xMin + c.xMax) * 0.5, (c.yMin + c.yMax) * 0.5, (c.zMin + c.zMax) * 0.5);
        g.add(box);
    }

    Steel3D.syncClipBounds = function () {
        var b = Steel3D.bounds, c = Steel3D.clip;
        if (!b) return;
        var nMinX = b.minX - 0.8, nMaxX = b.maxX + 0.8;
        var nMinY = b.minY - 0.6, nMaxY = b.maxY + 0.6;
        var nMinZ = b.minZ - 0.8, nMaxZ = b.maxZ + 0.8;
        c.baseMinX = nMinX; c.baseMaxX = nMaxX;
        c.baseMinY = nMinY; c.baseMaxY = nMaxY;
        c.baseMinZ = nMinZ; c.baseMaxZ = nMaxZ;
        if (!c.enabled || !c._userAdjusted || c.xMax <= c.xMin) {
            c.xMin = nMinX; c.xMax = nMaxX;
            c.yMin = nMinY; c.yMax = nMaxY;
            c.zMin = nMinZ; c.zMax = nMaxZ;
        } else {
            c.xMin = Math.max(nMinX, Math.min(nMaxX - 0.1, c.xMin));
            c.xMax = Math.max(c.xMin + 0.1, Math.min(nMaxX, c.xMax));
            c.yMin = Math.max(nMinY, Math.min(nMaxY - 0.1, c.yMin));
            c.yMax = Math.max(c.yMin + 0.1, Math.min(nMaxY, c.yMax));
            c.zMin = Math.max(nMinZ, Math.min(nMaxZ - 0.1, c.zMin));
            c.zMax = Math.max(c.zMin + 0.1, Math.min(nMaxZ, c.zMax));
        }
        if (Steel3D.onClipBoundsChange) Steel3D.onClipBoundsChange(c);
    };

    Steel3D.applyClipPlanes = function (forceMatRefresh) {
        var c = Steel3D.clip;
        var planes = ensureClipPlanes();
        planes[0].constant = -c.xMin; planes[1].constant = c.xMax;
        planes[2].constant = -c.yMin; planes[3].constant = c.yMax;
        planes[4].constant = -c.zMin; planes[5].constant = c.zMax;
        var activeList = c.enabled ? planes : [];
        if (c._activeOnMats !== c.enabled || forceMatRefresh) {
            c._activeOnMats = c.enabled;
            var seen = typeof Set !== 'undefined' ? new Set() : null;
            CLIP_TARGET_GROUPS.forEach(function (gk) {
                var grp = Steel3D.groups[gk];
                if (!grp) return;
                grp.traverse(function (obj) {
                    if (!obj.material) return;
                    var mats = Array.isArray(obj.material) ? obj.material : [obj.material];
                    mats.forEach(function (mat) {
                        if (!mat) return;
                        if (seen) { if (seen.has(mat)) return; seen.add(mat); }
                        mat.clippingPlanes = activeList;
                        mat.needsUpdate = true;
                    });
                });
            });
        }
        rebuildClipBoxVisual();
        Steel3D.render();
    };

    Steel3D.setClip = function (patch, userAdjusted) {
        var c = Steel3D.clip;
        if (patch) Object.keys(patch).forEach(function (k) { if (k !== '_planes' && k !== '_activeOnMats') c[k] = patch[k]; });
        if (userAdjusted !== undefined) c._userAdjusted = userAdjusted;
        if (c.xMin > c.xMax - 0.1) c.xMax = c.xMin + 0.1;
        if (c.yMin > c.yMax - 0.1) c.yMax = c.yMin + 0.1;
        if (c.zMin > c.zMax - 0.1) c.zMax = c.zMin + 0.1;
        Steel3D.applyClipPlanes(false);
    };

    Steel3D.resetClip = function (keepEnabled) {
        var c = Steel3D.clip;
        c.enabled = Boolean(keepEnabled);
        c._userAdjusted = false;
        c.xMin = c.baseMinX; c.xMax = c.baseMaxX;
        c.yMin = c.baseMinY; c.yMax = c.baseMaxY;
        c.zMin = c.baseMinZ; c.zMax = c.baseMaxZ;
        Steel3D.applyClipPlanes(false);
    };

    Steel3D.rebuildWindVisual = function () {
        var g = Steel3D.groups.wind;
        disposeGroup(g);
        var dir = Steel3D.state.windDirection;
        var b = Steel3D.bounds;
        if (!dir || dir === 'off' || !b) return;
        var lenX = Math.max(1, b.maxX - b.minX);
        var lenZ = Math.max(1, b.maxZ - b.minZ);
        var glY = b.minY;
        var hY = Math.max(1, b.maxY - glY);
        var midX = (b.minX + b.maxX) * 0.5, midY = (glY + b.maxY) * 0.5, midZ = (b.minZ + b.maxZ) * 0.5;

        function addPlane(w, h, pos, rotY, col, op) {
            var pg = new THREE.PlaneGeometry(w, h);
            var mesh = new THREE.Mesh(pg, new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: op, side: THREE.DoubleSide, depthWrite: false }));
            mesh.position.set(pos[0], pos[1], pos[2]); mesh.rotation.y = rotY;
            g.add(mesh);
            var border = new THREE.LineSegments(new THREE.EdgesGeometry(pg), new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: Math.min(0.95, op + 0.45) }));
            border.position.set(pos[0], pos[1], pos[2]); border.rotation.y = rotY;
            g.add(border);
        }
        function addArrow(orig, vec, len, col) {
            var nv = new THREE.Vector3(vec[0], vec[1], vec[2]).normalize();
            var o = new THREE.Vector3(orig[0], orig[1], orig[2]);
            var sh = len * 0.68, hd = len * 0.32, hr = Math.max(0.28, len * 0.14);
            var mat = new THREE.MeshBasicMaterial({ color: col });
            var q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), nv);
            var cyl = new THREE.Mesh(new THREE.CylinderGeometry(hr * 0.36, hr * 0.36, sh, 8), mat);
            var cone = new THREE.Mesh(new THREE.ConeGeometry(hr, hd, 10), mat);
            cyl.quaternion.copy(q); cone.quaternion.copy(q);
            cyl.position.copy(o).addScaledVector(nv, sh * 0.5);
            cone.position.copy(o).addScaledVector(nv, sh + hd * 0.5);
            g.add(cyl); g.add(cone);
        }

        var arrowLen = Math.max(3, Math.min(lenX, lenZ) * 0.32);
        var gap = Math.max(0.5, arrowLen * 0.2);
        var rows = Math.max(2, Math.min(4, Math.round(hY / 7)));
        var i, j;
        if (dir === '+X' || dir === '-X') {
            var sx = dir === '+X' ? 1 : -1;
            var wwX = sx > 0 ? b.minX : b.maxX, lwX = sx > 0 ? b.maxX : b.minX;
            addPlane(lenZ, hY, [wwX - sx * 0.2, midY, midZ], Math.PI / 2, 0x0284c7, 0.22);
            addPlane(lenZ, hY, [lwX + sx * 0.2, midY, midZ], Math.PI / 2, 0xe11d48, 0.16);
            addPlane(lenX, hY, [midX, midY, b.minZ - 0.2], 0, 0xd97706, 0.10);
            addPlane(lenX, hY, [midX, midY, b.maxZ + 0.2], 0, 0xd97706, 0.10);
            var cZ = Math.max(2, Math.min(5, Math.round(lenZ / 8)));
            for (i = 0; i < rows; i++) {
                var py = glY + hY * ((i + 0.5) / rows);
                var sc = 0.72 + 0.45 * (i / Math.max(1, rows - 1));
                for (j = 0; j < cZ; j++) {
                    var pz = b.minZ + lenZ * ((j + 0.5) / cZ);
                    addArrow([wwX - sx * (arrowLen * sc + gap), py, pz], [sx, 0, 0], arrowLen * sc, 0x0284c7);
                    addArrow([lwX + sx * gap, py, pz], [sx, 0, 0], arrowLen * 0.55 * sc, 0xe11d48);
                }
            }
        } else {
            var sz = dir === '+Z' ? 1 : -1;
            var wwZ = sz > 0 ? b.minZ : b.maxZ, lwZ = sz > 0 ? b.maxZ : b.minZ;
            addPlane(lenX, hY, [midX, midY, wwZ - sz * 0.2], 0, 0x0284c7, 0.22);
            addPlane(lenX, hY, [midX, midY, lwZ + sz * 0.2], 0, 0xe11d48, 0.16);
            addPlane(lenZ, hY, [b.minX - 0.2, midY, midZ], Math.PI / 2, 0xd97706, 0.10);
            addPlane(lenZ, hY, [b.maxX + 0.2, midY, midZ], Math.PI / 2, 0xd97706, 0.10);
            var cX = Math.max(2, Math.min(6, Math.round(lenX / 9)));
            for (i = 0; i < rows; i++) {
                var py2 = glY + hY * ((i + 0.5) / rows);
                var sc2 = 0.72 + 0.45 * (i / Math.max(1, rows - 1));
                for (j = 0; j < cX; j++) {
                    var px = b.minX + lenX * ((j + 0.5) / cX);
                    addArrow([px, py2, wwZ - sz * (arrowLen * sc2 + gap)], [0, 0, sz], arrowLen * sc2, 0x0284c7);
                    addArrow([px, py2, lwZ + sz * gap], [0, 0, sz], arrowLen * 0.55 * sc2, 0xe11d48);
                }
            }
        }
    };

    Steel3D.setWindDirection = function (dir) {
        var allowed = ['off', '+X', '-X', '+Z', '-Z'];
        Steel3D.state.windDirection = allowed.indexOf(dir) !== -1 ? dir : 'off';
        Steel3D.rebuildWindVisual();
        Steel3D.applyVisibility();
    };

    Steel3D.setView = function (preset) {
        var b = Steel3D.bounds;
        if (!b) return;
        Steel3D.orbit.target = { x: b.center.x, y: b.center.y, z: b.center.z };
        var r = Math.max(14, b.span * 1.25);
        if (preset === 'plan' || preset === 'top') { Steel3D.orbit.theta = 0; Steel3D.orbit.phi = 0.06; Steel3D.orbit.radius = r * 1.05; }
        else if (preset === 'front') { Steel3D.orbit.theta = 0; Steel3D.orbit.phi = Math.PI / 2; Steel3D.orbit.radius = r * 1.05; }
        else if (preset === 'side') { Steel3D.orbit.theta = Math.PI / 2; Steel3D.orbit.phi = Math.PI / 2; Steel3D.orbit.radius = r * 1.05; }
        else { Steel3D.orbit.theta = 0.72; Steel3D.orbit.phi = 1.05; Steel3D.orbit.radius = r; }
        updateCam();
    };

    Steel3D.setMode = function (mode) {
        Steel3D.state.mode = mode === 'wireframe' ? 'wireframe' : 'extruded';
        if (Steel3D.lastModel) Steel3D.updateModel(Steel3D.lastModel, true);
    };

    Steel3D.setInteractionMode = function (mode) {
        var allowed = ['inspect', 'multi', 'select_node', 'delete', 'delete_slab', 'pick_nodes', 'pick_beam', 'measure'];
        Steel3D.state.interactionMode = allowed.indexOf(mode) !== -1 ? mode : 'inspect';
        clearHoverHighlight();
        if (Steel3D.container) {
            Steel3D.container.classList.toggle('delete-mode', mode === 'delete' || mode === 'delete_slab');
            Steel3D.container.classList.toggle('multi-mode', mode === 'multi' || mode === 'select_node' || mode === 'pick_nodes' || mode === 'pick_beam' || mode === 'measure');
        }
        refreshAllSelectionColors();
    };

    Steel3D.applyVisibility = function () {
        var v = Steel3D.state.visibility;
        Steel3D.groups.columns.visible = v.columns;
        Steel3D.groups.main_beams.visible = v.mainBeams;
        Steel3D.groups.sec_beams.visible = v.secBeams;
        Steel3D.groups.add_beams.visible = v.addBeams;
        Steel3D.groups.bracings_vert.visible = v.bracingsVert;
        Steel3D.groups.bracings_horiz.visible = v.bracingsHoriz;
        Steel3D.groups.bracings_frame_horiz.visible = v.bracingsFrameHoriz !== false;
        if (Steel3D.groups.trusses) Steel3D.groups.trusses.visible = v.trusses !== false;
        Steel3D.groups.plates.visible = v.plates;
        Steel3D.groups.supports.visible = v.supports;
        Steel3D.groups.grid.visible = v.grid;
        Steel3D.groups.levels.visible = v.levels;
        Steel3D.groups.axes.visible = v.axes !== false;
        Steel3D.groups.wind.visible = v.wind !== false && Steel3D.state.windDirection !== 'off';
        Steel3D.render();
    };

    Steel3D.getSelectedItems = function () {
        return Object.keys(Steel3D.selectedKeys).map(function (k) { return Steel3D.selectedMap[k]; }).filter(Boolean);
    };
    Steel3D.clearSelection = function () {
        Steel3D.selectedKeys = {}; Steel3D.selectedMap = {};
        Steel3D.selectedNodeIds = {}; Steel3D.selectedNodeMap = {};
        Steel3D.selectedHighlight = null;
        refreshAllSelectionColors();
        notifyMulti();
    };
    Steel3D.selectMembersByFilter = function (predicate) {
        Steel3D.selectedKeys = {}; Steel3D.selectedMap = {};
        Steel3D.pickables.forEach(function (obj) {
            var ent = obj.userData && obj.userData.entity;
            if (ent && ent.type === 'Member' && ent.geomKey && obj.visible && obj.parent.visible && predicate(ent)) {
                Steel3D.selectedKeys[ent.geomKey] = true; Steel3D.selectedMap[ent.geomKey] = ent;
            }
        });
        refreshAllSelectionColors();
        notifyMulti();
    };
    Steel3D.selectAllPlates = function () {
        Steel3D.selectedKeys = {}; Steel3D.selectedMap = {};
        Steel3D.pickables.forEach(function (obj) {
            var ent = obj.userData && obj.userData.entity;
            if (ent && ent.type === 'Plate' && ent.geomKey && obj.visible && obj.parent.visible) {
                Steel3D.selectedKeys[ent.geomKey] = true; Steel3D.selectedMap[ent.geomKey] = ent;
            }
        });
        refreshAllSelectionColors();
        notifyMulti();
    };
    Steel3D.selectEntitiesByKeys = function (keyMap) {
        Steel3D.selectedKeys = {}; Steel3D.selectedMap = {};
        Steel3D.pickables.forEach(function (obj) {
            var ent = obj.userData && obj.userData.entity;
            if (ent && (ent.type === 'Member' || ent.type === 'Plate') && ent.geomKey && keyMap[ent.geomKey]) {
                Steel3D.selectedKeys[ent.geomKey] = true; Steel3D.selectedMap[ent.geomKey] = ent;
            }
        });
        refreshAllSelectionColors();
        notifyMulti();
    };
    Steel3D.clearBeamNodes = function () { Steel3D.beamNodes = []; Steel3D.beamNodeIds = {}; disposeGroup(Steel3D.groups.beam_pick); refreshAllSelectionColors(); notifyBeamNodes(); };
    Steel3D.clearPickedNodes = function () { Steel3D.pickedNodes = []; Steel3D.pickedNodeIds = {}; refreshAllSelectionColors(); notifyPickedNodes(); };
    Steel3D.clearMeasure = function () { Steel3D.measureNodes = []; Steel3D.measureNodeIds = {}; disposeGroup(Steel3D.groups.measure); Steel3D.labelsData.measure = null; notifyMeasure(); refreshAllSelectionColors(); };
    Steel3D.captureSnapshot = function () {
        try {
            if (!Steel3D.initialized || !Steel3D.renderer) return null;
            Steel3D.renderer.render(Steel3D.scene, Steel3D.camera);
            return Steel3D.renderer.domElement.toDataURL('image/png');
        } catch (e) { return null; }
    };

    Steel3D.updateModel = function (model, preserveCam) {
        if (!Steel3D.initialized || !model) return;
        Steel3D.lastModel = model;
        Object.keys(Steel3D.groups).forEach(function (k) {
            if (k !== 'axes' && k !== 'measure') disposeGroup(Steel3D.groups[k]);
        });
        clearProfileGeomCache();
        Steel3D.pickables = [];
        Steel3D.selectedHighlight = null;
        Steel3D.hoverHighlight = null;
        Steel3D.labelsData = { nodes: [], members: [], plates: [], grids: [], axes: [], measure: null };

        if (!model.nodes || !model.nodes.length) { Steel3D.render(); return; }

        var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
        model.nodes.forEach(function (n) {
            if (n.x < minX) minX = n.x; if (n.x > maxX) maxX = n.x;
            if (n.y < minY) minY = n.y; if (n.y > maxY) maxY = n.y;
            if (n.z < minZ) minZ = n.z; if (n.z > maxZ) maxZ = n.z;
            Steel3D.labelsData.nodes.push({ x: n.x, y: n.y, z: n.z, text: 'N' + n.id });
        });
        var center = { x: (minX + maxX) * 0.5, y: (minY + maxY) * 0.5, z: (minZ + maxZ) * 0.5 };
        var span = Math.max(Math.hypot(maxX - minX, maxY - minY, maxZ - minZ), 8);
        Steel3D.bounds = { minX: minX, maxX: maxX, minY: minY, maxY: maxY, minZ: minZ, maxZ: maxZ, center: center, span: span };

        // Bold 3D Global Axes Triad at corner
        disposeGroup(Steel3D.groups.axes);
        var axLen = Math.max(3, span * 0.12);
        var axOrigin = new THREE.Vector3(minX - span * 0.08, minY, minZ - span * 0.08);
        var shR = Math.max(0.08, axLen * 0.03), hdR = shR * 2.5, hdH = Math.max(0.5, axLen * 0.18), shL = Math.max(1, axLen - hdH);
        function addAx(dv, col, txt, cls) {
            var mat = new THREE.MeshBasicMaterial({ color: col });
            var q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dv);
            var sh = new THREE.Mesh(new THREE.CylinderGeometry(shR, shR, shL, 12), mat);
            var hd = new THREE.Mesh(new THREE.ConeGeometry(hdR, hdH, 14), mat);
            sh.quaternion.copy(q); hd.quaternion.copy(q);
            sh.position.copy(axOrigin).addScaledVector(dv, shL * 0.5);
            hd.position.copy(axOrigin).addScaledVector(dv, shL + hdH * 0.5);
            Steel3D.groups.axes.add(sh); Steel3D.groups.axes.add(hd);
            var tip = axOrigin.clone().addScaledVector(dv, axLen + hdH * 0.8);
            Steel3D.labelsData.axes.push({ x: tip.x, y: tip.y, z: tip.z, text: txt, cls: cls });
        }
        addAx(new THREE.Vector3(1, 0, 0), 0xef4444, 'X', 'axis-x-lbl');
        addAx(new THREE.Vector3(0, 1, 0), 0x22c55e, 'Y', 'axis-y-lbl');
        addAx(new THREE.Vector3(0, 0, 1), 0x3b82f6, 'Z', 'axis-z-lbl');

        // Grid lines + labels
        var gm = new THREE.LineBasicMaterial({ color: COLORS.grid, transparent: true, opacity: 0.7 });
        var baseY = model.activeLevels.length ? model.activeLevels[0].elevation : minY;
        var pad = Math.max(1.5, span * 0.03);
        model.xCoords.forEach(function (x, i) {
            Steel3D.groups.grid.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([
                new THREE.Vector3(x, baseY, -pad), new THREE.Vector3(x, baseY, model.totalZ + pad)
            ]), gm));
            Steel3D.labelsData.grids.push({ x: x, y: baseY, z: -pad - 0.8, text: model.xLabels[i] });
        });
        model.zCoords.forEach(function (z, i) {
            Steel3D.groups.grid.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([
                new THREE.Vector3(-pad, baseY, z), new THREE.Vector3(model.totalX + pad, baseY, z)
            ]), gm));
            Steel3D.labelsData.grids.push({ x: -pad - 0.8, y: baseY, z: z, text: model.zLabels[i] });
        });

        // Level planes + elevation labels
        var lm = new THREE.LineBasicMaterial({ color: COLORS.level, transparent: true, opacity: 0.35 });
        model.activeLevels.forEach(function (lv) {
            var y = lv.elevation;
            Steel3D.groups.levels.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([
                new THREE.Vector3(0, y, 0), new THREE.Vector3(model.totalX, y, 0),
                new THREE.Vector3(model.totalX, y, model.totalZ), new THREE.Vector3(0, y, model.totalZ),
                new THREE.Vector3(0, y, 0)
            ]), lm));
            Steel3D.labelsData.grids.push({ x: model.totalX + pad + 1.0, y: y, z: 0, text: lv.name.split(' ')[0] + ' (' + y + 'm)', isLevelLabel: true });
        });

        // Members (Extruded or Wireframe)
        var isExt = Steel3D.state.mode === 'extruded';
        var grpMap = {
            column: Steel3D.groups.columns,
            column_upper: Steel3D.groups.columns,
            column_step_link: Steel3D.groups.columns,
            main_beam: Steel3D.groups.main_beams,
            secondary_beam: Steel3D.groups.sec_beams,
            additional_beam: Steel3D.groups.add_beams,
            bracing_vert: Steel3D.groups.bracings_vert,
            bracing_horiz: Steel3D.groups.bracings_horiz,
            bracing_horiz_frame: Steel3D.groups.bracings_frame_horiz,
            truss_chord: Steel3D.groups.trusses,
            truss_web: Steel3D.groups.trusses,
            truss_purlin: Steel3D.groups.trusses
        };

        model.members.forEach(function (m) {
            var a = model.nodeById[m.n1], b = model.nodeById[m.n2];
            if (!a || !b) return;
            var p1 = new THREE.Vector3(a.x, a.y, a.z), p2 = new THREE.Vector3(b.x, b.y, b.z);
            if (m.isDoubleFlange && (m.offsetZ || m.offsetZStart !== undefined || m.offsetZEnd !== undefined)) {
                p1.z += Number(m.offsetZStart !== undefined ? m.offsetZStart : m.offsetZ) || 0;
                p2.z += Number(m.offsetZEnd !== undefined ? m.offsetZEnd : m.offsetZ) || 0;
            }
            var len = p1.distanceTo(p2);
            if (len < 0.01) return;
            var mid = p1.clone().add(p2).multiplyScalar(0.5);
            var colHex = COLORS[m.kind] || 0x475569;
            var grp = grpMap[m.kind] || Steel3D.groups.main_beams;
            var isFrameHBr = m.kind === 'bracing_horiz_frame';
            var isStepLink = m.kind === 'column_step_link';
            var isColMem = (m.kind === 'column' || m.kind === 'column_upper');
            var lblGrp = isColMem ? 'col' : ((m.isTruss || isFrameHBr) ? 'brace' : 'beam');
            var lblPfx = isColMem ? 'C' : (isFrameHBr ? 'M' : (m.isTruss ? (m.kind === 'bracing_horiz' ? 'H' : 'V') : 'B'));
            if (!isStepLink) {
                Steel3D.labelsData.members.push({ x: mid.x, y: mid.y, z: mid.z, text: lblPfx + m.id, group: lblGrp });
            }

            var mesh;
            var prof = detectSectionProfile(m);
            var profLabelMap = {
                i_section: 'I-Section', box: 'Box Section', channel: 'Channel',
                double_angle: 'Double Angle (LD)', single_angle: 'Single Angle',
                tee: 'Tee Section', pipe: 'Circular Pipe'
            };
            var profLabel = isStepLink ? 'Step Cap Plate' : (profLabelMap[prof.type] || prof.type);
            if (isExt && isStepLink) {
                // Render analytical rigid step link as a thin flush horizontal cap plate at lower column top
                var lowCol = model.members.find(function (c) { return c.kind === 'column' && (c.n2 === m.n1 || c.n1 === m.n1); });
                var capBeta = (lowCol ? lowCol.beta : (m.section && m.section.beta)) || 0;
                var capD = Math.max(0.15, (Number(m.dMm) || (m.section && m.section.dMm) || 600) / 1000);
                var capBf = Math.max(0.15, (Number(m.bfMm) || (m.section && m.section.bfMm) || 400) / 1000);
                var capThk = 0.035;
                mesh = new THREE.Mesh(new THREE.BoxGeometry(capD, capThk, capBf), new THREE.MeshLambertMaterial({ color: colHex }));
                mesh.position.set(p1.x, p1.y, p1.z);
                if (Math.abs(capBeta) > 1e-3) mesh.rotation.y = (capBeta * Math.PI) / 180;
            } else if (isExt) {
                var isColExt = (m.kind === 'column' || m.kind === 'column_upper');
                var pGeom = getExtrudedProfileGeometry(prof, len, isColExt);
                mesh = new THREE.Mesh(pGeom, new THREE.MeshLambertMaterial({ color: colHex }));
                mesh.userData.sharedGeom = true;
                mesh.position.copy(mid);
                if (isColExt) {
                    if (Math.abs(m.beta || 0) > 1e-3) mesh.rotation.y = (m.beta * Math.PI) / 180;
                } else {
                    mesh.lookAt(p2);
                    if (Math.abs(m.beta || 0) > 1e-3) mesh.rotateZ((m.beta * Math.PI) / 180);
                }
            } else {
                mesh = new THREE.Line(new THREE.BufferGeometry().setFromPoints([p1, p2]), new THREE.LineBasicMaterial({ color: colHex }));
            }
            mesh.userData.origColor = colHex;
            mesh.userData.entity = {
                type: 'Member', id: m.id, geomKey: m.geomKey || '', customMemberId: m.customMemberId || '',
                isCustom: Boolean(m.isCustom), kind: m.kind, gridInfo: m.gridInfo, level: m.levelName,
                n1: m.n1, n2: m.n2, beta: m.beta || 0, hasBetaOverride: Boolean(m.hasBetaOverride),
                section: m.section ? (m.section.name || m.section.staad) : '',
                profileShape: profLabel,
                length: m.length + ' m',
                fyld: m.section ? m.section.fyld : 25000, released: Boolean(m.releasePinned),
                isTruss: Boolean(m.isTruss), tosOffsetMm: m.tosOffsetMm || 0
            };
            if (mesh.userData.entity.geomKey && Steel3D.selectedKeys[mesh.userData.entity.geomKey]) {
                Steel3D.selectedMap[mesh.userData.entity.geomKey] = mesh.userData.entity;
                if (mesh.material && mesh.material.color) mesh.material.color.setHex(COLORS.highlight);
            }
            grp.add(mesh);
            Steel3D.pickables.push(mesh);
        });

        // Deck plates (supports both 3-node triangular plates and 4-node quad plates)
        var edgeMat = new THREE.LineBasicMaterial({ color: 0x0284c7, transparent: true, opacity: 0.42 });
        model.plates.forEach(function (pl) {
            var pts = pl.nodes.map(function (nid) { return model.nodeById[nid]; });
            if (pts.length < 3 || pts.some(function (x) { return !x; })) return;
            var posArr;
            if (pts.length === 3) {
                posArr = [
                    pts[0].x, pts[0].y, pts[0].z, pts[1].x, pts[1].y, pts[1].z, pts[2].x, pts[2].y, pts[2].z
                ];
            } else {
                posArr = [
                    pts[0].x, pts[0].y, pts[0].z, pts[1].x, pts[1].y, pts[1].z, pts[2].x, pts[2].y, pts[2].z,
                    pts[0].x, pts[0].y, pts[0].z, pts[2].x, pts[2].y, pts[2].z, pts[3].x, pts[3].y, pts[3].z
                ];
            }
            var g = new THREE.BufferGeometry();
            g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(posArr), 3));
            g.computeVertexNormals();
            var pm = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: COLORS.plate, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false }));
            pm.userData.origColor = COLORS.plate;
            pm.userData.entity = {
                type: 'Plate', id: pl.id, geomKey: pl.geomKey || '', customPlateId: pl.customPlateId || '',
                isCustom: Boolean(pl.isCustom), nodes: pl.nodes.join(', '), thickness: pl.thicknessMm + ' mm',
                thicknessMm: pl.thicknessMm, level: pl.levelName, isRoof: Boolean(pl.isRoof),
                isTriangle: pts.length === 3, isSloped: Boolean(pl.isSloped)
            };
            if (pl.geomKey && Steel3D.selectedKeys[pl.geomKey]) {
                Steel3D.selectedMap[pl.geomKey] = pm.userData.entity;
                pm.material.color.setHex(COLORS.highlight);
                pm.material.opacity = 0.68;
            }
            Steel3D.groups.plates.add(pm);
            Steel3D.pickables.push(pm);
            var cx = pts.reduce(function (s, p) { return s + p.x; }, 0) / pts.length;
            var cy = pts.reduce(function (s, p) { return s + p.y; }, 0) / pts.length;
            var cz = pts.reduce(function (s, p) { return s + p.z; }, 0) / pts.length;
            Steel3D.labelsData.plates.push({ x: cx, y: cy, z: cz, text: 'P' + pl.id });
            var loopPts = pts.map(function (p) { return new THREE.Vector3(p.x, p.y, p.z); });
            loopPts.push(new THREE.Vector3(pts[0].x, pts[0].y, pts[0].z));
            Steel3D.groups.plates.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(loopPts), edgeMat));
        });

        // Supports (visual matches support condition: Box = FIXED, Rose Cone = PINNED, Amber Cone = Custom/Released)
        var supCmd = String(model.supportCmd || 'ENFORCED BUT MZ').toUpperCase();
        var isFixedSup = (supCmd === 'FIXED');
        var isPinnedSup = (supCmd === 'PINNED');
        var supCol = isFixedSup ? 0xef4444 : (isPinnedSup ? 0xfb7185 : 0xf97316);
        var sm = new THREE.MeshLambertMaterial({ color: supCol });
        model.nodes.forEach(function (n) {
            if (!n.isSupport) return;
            var geom = isFixedSup
                ? new THREE.BoxGeometry(0.95, 0.45, 0.95)
                : new THREE.ConeGeometry(0.55, 0.85, 4);
            var supMesh = new THREE.Mesh(geom, sm);
            supMesh.position.set(n.x, n.y - (isFixedSup ? 0.225 : 0.42), n.z);
            if (!isFixedSup) supMesh.rotation.y = Math.PI / 4;
            supMesh.userData.origColor = supCol;
            supMesh.userData.entity = { type: 'Support Node', id: n.id, supportCmd: supCmd, coords: n.x + ', ' + n.y + ', ' + n.z + ' m', grid: n.gridLabel, level: n.levelName };
            Steel3D.groups.supports.add(supMesh);
            Steel3D.pickables.push(supMesh);
        });

        // Pickable Node markers (small white circles with thin crisp slate border)
        var nodeTex = getNodeCircleTexture();
        var nodeBaseDia = Math.min(0.42, Math.max(0.20, span * 0.0048));
        model.nodes.forEach(function (n) {
            var dotMat = new THREE.SpriteMaterial({
                map: nodeTex,
                color: 0xffffff,
                transparent: true,
                alphaTest: 0.1
            });
            var dot = new THREE.Sprite(dotMat);
            dot.position.set(n.x, n.y, n.z);
            dot.scale.set(nodeBaseDia * 0.8, nodeBaseDia * 0.8, 1);
            dot.userData.baseDia = nodeBaseDia;
            dot.userData.origColor = 0xffffff;
            dot.userData.entity = {
                type: 'Node', id: n.id, coords: n.x + ', ' + n.y + ', ' + n.z + ' m',
                x: n.x, y: n.y, z: n.z, grid: n.gridLabel || '—', level: n.levelName || '—',
                support: n.isSupport ? 'Yes' : 'No'
            };
            Steel3D.groups.nodes.add(dot);
            Steel3D.pickables.push(dot);
        });

        // Prune stale selected keys
        var alive = Object.create(null);
        model.members.forEach(function (m) { if (m.geomKey) alive[m.geomKey] = true; });
        model.plates.forEach(function (pl) { if (pl.geomKey) alive[pl.geomKey] = true; });
        Object.keys(Steel3D.selectedKeys).forEach(function (k) {
            if (!alive[k]) { delete Steel3D.selectedKeys[k]; delete Steel3D.selectedMap[k]; }
        });

        rebuildMeasureVisual();
        Steel3D.rebuildWindVisual();
        Steel3D.syncClipBounds();
        Steel3D.applyClipPlanes(true);
        Steel3D.applyVisibility();
        refreshAllSelectionColors();
        if (!preserveCam) Steel3D.setView('iso');
        else Steel3D.render();
        notifyMulti();
    };

    global.Steel3D = Steel3D;
})(typeof window !== 'undefined' ? window : globalThis);
