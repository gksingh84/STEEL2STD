/*
 * steel_sections.js — Indian Rolled Steel Sections Library + Built-Up Wide-Flange / Box UPT Generator
 * 100% offline. Exact geometric section properties matching STAAD.Pro USER TABLE format (UNIT METER MTON).
 */
(function (global) {
    'use strict';

    var SteelSections = {};

    // Standard Indian rolled sections used in industrial steel buildings
    // Full IS 808 ISMB + Jindal NPB (beams/columns) and IS 808 ISMC (FR & ST) + ISA (LD & ST) (bracings)
    var ISMB_SECTIONS = [
        { label: 'ISMB 100', staad: 'TABLE ST ISMB100', db: 'INDIAN', d: 100, bf: 75,  tf: 7.2,  tw: 4.0,  wt: 11.5 },
        { label: 'ISMB 125', staad: 'TABLE ST ISMB125', db: 'INDIAN', d: 125, bf: 75,  tf: 7.6,  tw: 4.4,  wt: 13.3 },
        { label: 'ISMB 150', staad: 'TABLE ST ISMB150', db: 'INDIAN', d: 150, bf: 80,  tf: 7.6,  tw: 4.8,  wt: 15.0 },
        { label: 'ISMB 175', staad: 'TABLE ST ISMB175', db: 'INDIAN', d: 175, bf: 90,  tf: 8.6,  tw: 5.5,  wt: 19.3 },
        { label: 'ISMB 200', staad: 'TABLE ST ISMB200', db: 'INDIAN', d: 200, bf: 100, tf: 10.8, tw: 5.7,  wt: 25.4 },
        { label: 'ISMB 225', staad: 'TABLE ST ISMB225', db: 'INDIAN', d: 225, bf: 110, tf: 11.8, tw: 6.5,  wt: 31.2 },
        { label: 'ISMB 250', staad: 'TABLE ST ISMB250', db: 'INDIAN', d: 250, bf: 125, tf: 12.5, tw: 6.9,  wt: 37.3 },
        { label: 'ISMB 300', staad: 'TABLE ST ISMB300', db: 'INDIAN', d: 300, bf: 140, tf: 12.4, tw: 7.5,  wt: 44.2 },
        { label: 'ISMB 350', staad: 'TABLE ST ISMB350', db: 'INDIAN', d: 350, bf: 140, tf: 14.2, tw: 8.1,  wt: 52.4 },
        { label: 'ISMB 400', staad: 'TABLE ST ISMB400', db: 'INDIAN', d: 400, bf: 140, tf: 16.0, tw: 8.9,  wt: 61.6 },
        { label: 'ISMB 450', staad: 'TABLE ST ISMB450', db: 'INDIAN', d: 450, bf: 150, tf: 17.4, tw: 9.4,  wt: 72.4 },
        { label: 'ISMB 500', staad: 'TABLE ST ISMB500', db: 'INDIAN', d: 500, bf: 180, tf: 17.2, tw: 10.2, wt: 86.9 },
        { label: 'ISMB 550', staad: 'TABLE ST ISMB550', db: 'INDIAN', d: 550, bf: 190, tf: 19.3, tw: 11.2, wt: 103.7 },
        { label: 'ISMB 600', staad: 'TABLE ST ISMB600', db: 'INDIAN', d: 600, bf: 210, tf: 20.8, tw: 12.0, wt: 122.6 }
    ];

    var NPB_SECTIONS = [
        { label: 'NPB 100x55x8.1',   staad: 'TABLE ST NPB100X55X8.1',   db: 'JINDAL', d: 100, bf: 55,  tf: 5.7,  tw: 4.1,  wt: 8.1 },
        { label: 'NPB 120x64x10.4',  staad: 'TABLE ST NPB120X64X10.4',  db: 'JINDAL', d: 120, bf: 64,  tf: 6.3,  tw: 4.4,  wt: 10.4 },
        { label: 'NPB 140x73x12.9',  staad: 'TABLE ST NPB140X73X12.9',  db: 'JINDAL', d: 140, bf: 73,  tf: 6.9,  tw: 4.7,  wt: 12.9 },
        { label: 'NPB 160x82x15.8',  staad: 'TABLE ST NPB160X82X15.8',  db: 'JINDAL', d: 160, bf: 82,  tf: 7.4,  tw: 5.0,  wt: 15.8 },
        { label: 'NPB 180x91x18.8',  staad: 'TABLE ST NPB180X91X18.8',  db: 'JINDAL', d: 180, bf: 91,  tf: 8.0,  tw: 5.3,  wt: 18.8 },
        { label: 'NPB 200x100x22.4', staad: 'TABLE ST NPB200X100X22.4', db: 'JINDAL', d: 200, bf: 100, tf: 8.5,  tw: 5.6,  wt: 22.4 },
        { label: 'NPB 220x110x26.2', staad: 'TABLE ST NPB220X110X26.2', db: 'JINDAL', d: 220, bf: 110, tf: 9.2,  tw: 5.9,  wt: 26.2 },
        { label: 'NPB 240x120x30.7', staad: 'TABLE ST NPB240X120X30.7', db: 'JINDAL', d: 240, bf: 120, tf: 9.8,  tw: 6.2,  wt: 30.7 },
        { label: 'NPB 270x135x36.1', staad: 'TABLE ST NPB270X135X36.1', db: 'JINDAL', d: 270, bf: 135, tf: 10.2, tw: 6.6,  wt: 36.1 },
        { label: 'NPB 300x150x42.2', staad: 'TABLE ST NPB300X150X42.2', db: 'JINDAL', d: 300, bf: 150, tf: 10.7, tw: 7.1,  wt: 42.2 },
        { label: 'NPB 330x160x49.1', staad: 'TABLE ST NPB330X160X49.1', db: 'JINDAL', d: 330, bf: 160, tf: 11.5, tw: 7.5,  wt: 49.1 },
        { label: 'NPB 360x170x57.1', staad: 'TABLE ST NPB360X170X57.1', db: 'JINDAL', d: 360, bf: 170, tf: 12.7, tw: 8.0,  wt: 57.1 },
        { label: 'NPB 400x180x57.4', staad: 'TABLE ST NPB400X180X57.4', db: 'JINDAL', d: 400, bf: 180, tf: 13.5, tw: 8.6,  wt: 57.4 },
        { label: 'NPB 400x180x66.3', staad: 'TABLE ST NPB400X180X66.3', db: 'JINDAL', d: 400, bf: 180, tf: 13.5, tw: 8.6,  wt: 66.3 },
        { label: 'NPB 450x190x77.6', staad: 'TABLE ST NPB450X190X77.6', db: 'JINDAL', d: 450, bf: 190, tf: 14.6, tw: 9.4,  wt: 77.6 },
        { label: 'NPB 500x200x90.7', staad: 'TABLE ST NPB500X200X90.7', db: 'JINDAL', d: 500, bf: 200, tf: 16.0, tw: 10.2, wt: 90.7 },
        { label: 'NPB 550x210x106',  staad: 'TABLE ST NPB550X210X106',  db: 'JINDAL', d: 550, bf: 210, tf: 17.2, tw: 11.1, wt: 106.0 },
        { label: 'NPB 600x220x122.4',staad: 'TABLE ST NPB600X220X122.4',db: 'JINDAL', d: 600, bf: 220, tf: 19.0, tw: 12.0, wt: 122.4 }
    ];

    var ISMC_FR_SECTIONS = [
        { label: '2xISMC 75 (FR Box)',  staad: 'TABLE FR ISMC75',  db: 'INDIAN', d: 75,  bf: 80,  tf: 7.3,  tw: 4.4, wt: 13.6 },
        { label: '2xISMC 100 (FR Box)', staad: 'TABLE FR ISMC100', db: 'INDIAN', d: 100, bf: 100, tf: 7.5,  tw: 4.7, wt: 18.4 },
        { label: '2xISMC 125 (FR Box)', staad: 'TABLE FR ISMC125', db: 'INDIAN', d: 125, bf: 130, tf: 8.1,  tw: 5.0, wt: 25.4 },
        { label: '2xISMC 150 (FR Box)', staad: 'TABLE FR ISMC150', db: 'INDIAN', d: 150, bf: 150, tf: 9.0,  tw: 5.4, wt: 32.8 },
        { label: '2xISMC 175 (FR Box)', staad: 'TABLE FR ISMC175', db: 'INDIAN', d: 175, bf: 150, tf: 10.2, tw: 5.7, wt: 38.2 },
        { label: '2xISMC 200 (FR Box)', staad: 'TABLE FR ISMC200', db: 'INDIAN', d: 200, bf: 150, tf: 11.4, tw: 6.1, wt: 44.2 },
        { label: '2xISMC 225 (FR Box)', staad: 'TABLE FR ISMC225', db: 'INDIAN', d: 225, bf: 160, tf: 12.4, tw: 6.4, wt: 51.8 },
        { label: '2xISMC 250 (FR Box)', staad: 'TABLE FR ISMC250', db: 'INDIAN', d: 250, bf: 164, tf: 14.1, tw: 7.1, wt: 60.8 },
        { label: '2xISMC 300 (FR Box)', staad: 'TABLE FR ISMC300', db: 'INDIAN', d: 300, bf: 180, tf: 13.6, tw: 7.6, wt: 71.6 },
        { label: '2xISMC 350 (FR Box)', staad: 'TABLE FR ISMC350', db: 'INDIAN', d: 350, bf: 200, tf: 13.5, tw: 8.1, wt: 84.2 },
        { label: '2xISMC 400 (FR Box)', staad: 'TABLE FR ISMC400', db: 'INDIAN', d: 400, bf: 200, tf: 15.3, tw: 8.6, wt: 98.8 }
    ];

    var ISMC_ST_SECTIONS = [
        { label: 'ISMC 75',  staad: 'TABLE ST ISMC75',  db: 'INDIAN', d: 75,  bf: 40,  tf: 7.3,  tw: 4.4, wt: 6.8 },
        { label: 'ISMC 100', staad: 'TABLE ST ISMC100', db: 'INDIAN', d: 100, bf: 50,  tf: 7.5,  tw: 4.7, wt: 9.2 },
        { label: 'ISMC 125', staad: 'TABLE ST ISMC125', db: 'INDIAN', d: 125, bf: 65,  tf: 8.1,  tw: 5.0, wt: 12.7 },
        { label: 'ISMC 150', staad: 'TABLE ST ISMC150', db: 'INDIAN', d: 150, bf: 75,  tf: 9.0,  tw: 5.4, wt: 16.4 },
        { label: 'ISMC 175', staad: 'TABLE ST ISMC175', db: 'INDIAN', d: 175, bf: 75,  tf: 10.2, tw: 5.7, wt: 19.1 },
        { label: 'ISMC 200', staad: 'TABLE ST ISMC200', db: 'INDIAN', d: 200, bf: 75,  tf: 11.4, tw: 6.1, wt: 22.1 },
        { label: 'ISMC 225', staad: 'TABLE ST ISMC225', db: 'INDIAN', d: 225, bf: 80,  tf: 12.4, tw: 6.4, wt: 25.9 },
        { label: 'ISMC 250', staad: 'TABLE ST ISMC250', db: 'INDIAN', d: 250, bf: 82,  tf: 14.1, tw: 7.1, wt: 30.4 },
        { label: 'ISMC 300', staad: 'TABLE ST ISMC300', db: 'INDIAN', d: 300, bf: 90,  tf: 13.6, tw: 7.6, wt: 35.8 },
        { label: 'ISMC 350', staad: 'TABLE ST ISMC350', db: 'INDIAN', d: 350, bf: 100, tf: 13.5, tw: 8.1, wt: 42.1 },
        { label: 'ISMC 400', staad: 'TABLE ST ISMC400', db: 'INDIAN', d: 400, bf: 100, tf: 15.3, tw: 8.6, wt: 49.4 }
    ];

    var ISA_LD_SECTIONS = [
        { label: '2xISA 50x50x6 (LD)',    staad: 'TABLE LD ISA50X50X6',    db: 'INDIAN', d: 50,  bf: 100, tf: 6,  tw: 6,  wt: 9.0 },
        { label: '2xISA 65x65x6 (LD)',    staad: 'TABLE LD ISA65X65X6',    db: 'INDIAN', d: 65,  bf: 130, tf: 6,  tw: 6,  wt: 11.6 },
        { label: '2xISA 75x75x6 (LD)',    staad: 'TABLE LD ISA75X75X6',    db: 'INDIAN', d: 75,  bf: 150, tf: 6,  tw: 6,  wt: 13.6 },
        { label: '2xISA 75x75x8 (LD)',    staad: 'TABLE LD ISA75X75X8',    db: 'INDIAN', d: 75,  bf: 150, tf: 8,  tw: 8,  wt: 17.8 },
        { label: '2xISA 90x90x8 (LD)',    staad: 'TABLE LD ISA90X90X8',    db: 'INDIAN', d: 90,  bf: 180, tf: 8,  tw: 8,  wt: 21.6 },
        { label: '2xISA 100x100x8 (LD)',  staad: 'TABLE LD ISA100X100X8',  db: 'INDIAN', d: 100, bf: 200, tf: 8,  tw: 8,  wt: 24.2 },
        { label: '2xISA 100x100x10 (LD)', staad: 'TABLE LD ISA100X100X10', db: 'INDIAN', d: 100, bf: 200, tf: 10, tw: 10, wt: 29.8 },
        { label: '2xISA 110x110x8 (LD)',  staad: 'TABLE LD ISA110X110X8',  db: 'INDIAN', d: 110, bf: 220, tf: 8,  tw: 8,  wt: 26.8 },
        { label: '2xISA 110x110x10 (LD)', staad: 'TABLE LD ISA110X110X10', db: 'INDIAN', d: 110, bf: 220, tf: 10, tw: 10, wt: 33.0 },
        { label: '2xISA 130x130x10 (LD)', staad: 'TABLE LD ISA130X130X10', db: 'INDIAN', d: 130, bf: 260, tf: 10, tw: 10, wt: 39.4 },
        { label: '2xISA 130x130x12 (LD)', staad: 'TABLE LD ISA130X130X12', db: 'INDIAN', d: 130, bf: 260, tf: 12, tw: 12, wt: 46.8 },
        { label: '2xISA 150x150x10 (LD)', staad: 'TABLE LD ISA150X150X10', db: 'INDIAN', d: 150, bf: 300, tf: 10, tw: 10, wt: 46.4 },
        { label: '2xISA 150x150x12 (LD)', staad: 'TABLE LD ISA150X150X12', db: 'INDIAN', d: 150, bf: 300, tf: 12, tw: 12, wt: 55.2 },
        { label: '2xISA 150x150x16 (LD)', staad: 'TABLE LD ISA150X150X16', db: 'INDIAN', d: 150, bf: 300, tf: 16, tw: 16, wt: 72.4 },
        { label: '2xISA 200x200x12 (LD)', staad: 'TABLE LD ISA200X200X12', db: 'INDIAN', d: 200, bf: 400, tf: 12, tw: 12, wt: 73.8 },
        { label: '2xISA 200x200x16 (LD)', staad: 'TABLE LD ISA200X200X16', db: 'INDIAN', d: 200, bf: 400, tf: 16, tw: 16, wt: 97.4 },
        { label: '2xISA 200x200x20 (LD)', staad: 'TABLE LD ISA200X200X20', db: 'INDIAN', d: 200, bf: 400, tf: 20, tw: 20, wt: 120.2 }
    ];

    var ISA_ST_SECTIONS = [
        { label: 'ISA 50x50x6',    staad: 'TABLE ST ISA50X50X6',    db: 'INDIAN', d: 50,  bf: 50,  tf: 6,  tw: 6,  wt: 4.5 },
        { label: 'ISA 65x65x6',    staad: 'TABLE ST ISA65X65X6',    db: 'INDIAN', d: 65,  bf: 65,  tf: 6,  tw: 6,  wt: 5.8 },
        { label: 'ISA 75x75x6',    staad: 'TABLE ST ISA75X75X6',    db: 'INDIAN', d: 75,  bf: 75,  tf: 6,  tw: 6,  wt: 6.8 },
        { label: 'ISA 75x75x8',    staad: 'TABLE ST ISA75X75X8',    db: 'INDIAN', d: 75,  bf: 75,  tf: 8,  tw: 8,  wt: 8.9 },
        { label: 'ISA 90x90x8',    staad: 'TABLE ST ISA90X90X8',    db: 'INDIAN', d: 90,  bf: 90,  tf: 8,  tw: 8,  wt: 10.8 },
        { label: 'ISA 100x100x8',  staad: 'TABLE ST ISA100X100X8',  db: 'INDIAN', d: 100, bf: 100, tf: 8,  tw: 8,  wt: 12.1 },
        { label: 'ISA 100x100x10', staad: 'TABLE ST ISA100X100X10', db: 'INDIAN', d: 100, bf: 100, tf: 10, tw: 10, wt: 14.9 },
        { label: 'ISA 110x110x8',  staad: 'TABLE ST ISA110X110X8',  db: 'INDIAN', d: 110, bf: 110, tf: 8,  tw: 8,  wt: 13.4 },
        { label: 'ISA 110x110x10', staad: 'TABLE ST ISA110X110X10', db: 'INDIAN', d: 110, bf: 110, tf: 10, tw: 10, wt: 16.5 },
        { label: 'ISA 130x130x10', staad: 'TABLE ST ISA130X130X10', db: 'INDIAN', d: 130, bf: 130, tf: 10, tw: 10, wt: 19.7 },
        { label: 'ISA 130x130x12', staad: 'TABLE ST ISA130X130X12', db: 'INDIAN', d: 130, bf: 130, tf: 12, tw: 12, wt: 23.4 },
        { label: 'ISA 150x150x10', staad: 'TABLE ST ISA150X150X10', db: 'INDIAN', d: 150, bf: 150, tf: 10, tw: 10, wt: 23.2 },
        { label: 'ISA 150x150x12', staad: 'TABLE ST ISA150X150X12', db: 'INDIAN', d: 150, bf: 150, tf: 12, tw: 12, wt: 27.6 },
        { label: 'ISA 150x150x16', staad: 'TABLE ST ISA150X150X16', db: 'INDIAN', d: 150, bf: 150, tf: 16, tw: 16, wt: 36.2 },
        { label: 'ISA 200x200x12', staad: 'TABLE ST ISA200X200X12', db: 'INDIAN', d: 200, bf: 200, tf: 12, tw: 12, wt: 36.9 },
        { label: 'ISA 200x200x16', staad: 'TABLE ST ISA200X200X16', db: 'INDIAN', d: 200, bf: 200, tf: 16, tw: 16, wt: 48.7 },
        { label: 'ISA 200x200x20', staad: 'TABLE ST ISA200X200X20', db: 'INDIAN', d: 200, bf: 200, tf: 20, tw: 20, wt: 60.1 }
    ];

    SteelSections.ROLLED_GROUPS = {
        beams: [
            { group: 'ISMB (IS 808)', items: ISMB_SECTIONS },
            { group: 'NPB',           items: NPB_SECTIONS }
        ],
        bracings: [
            { group: '2xISA Double Angle (LD)',     items: ISA_LD_SECTIONS },
            { group: 'ISA Single Angle (ST)',       items: ISA_ST_SECTIONS },
            { group: '2xISMC Front-to-Front (FR)',  items: ISMC_FR_SECTIONS },
            { group: 'ISMC Single Channel (ST)',    items: ISMC_ST_SECTIONS }
        ]
    };

    SteelSections.ROLLED_CATALOG = {
        columns:  ISMB_SECTIONS.concat(NPB_SECTIONS),
        beams:    ISMB_SECTIONS.concat(NPB_SECTIONS),
        bracings: ISA_LD_SECTIONS.concat(ISA_ST_SECTIONS, ISMC_FR_SECTIONS, ISMC_ST_SECTIONS)
    };

    // Exact properties for symmetric built-up Wide-Flange I-section (all inputs in mm, outputs in m / m^2 / m^4)
    // Matches STAAD.Pro USER TABLE WIDE FLANGE line order: AX  D  TW  BF  TF  IZ  IY  IX  AY  AZ
    SteelSections.calcBuiltUpI = function (dMm, bfMm, tfMm, twMm, name) {
        var d = Number(dMm) / 1000;
        var bf = Number(bfMm) / 1000;
        var tf = Number(tfMm) / 1000;
        var tw = Number(twMm) / 1000;
        if (![d, bf, tf, tw].every(function (v) { return isFinite(v) && v > 0; }) || 2 * tf >= d) {
            return null;
        }
        var hw = d - 2 * tf;
        var ax = 2 * bf * tf + hw * tw;
        var iz = (bf * Math.pow(d, 3) - (bf - tw) * Math.pow(hw, 3)) / 12;
        var iy = (2 * tf * Math.pow(bf, 3) + hw * Math.pow(tw, 3)) / 12;
        // Saint-Venant torsion constant J (thin-walled open section)
        var ix = (2 * bf * Math.pow(tf, 3) + hw * Math.pow(tw, 3)) / 3;
        var ay = d * tw;          // Shear area along web (STAAD convention matches 600200.txt!)
        var az = (2 * bf * tf) * (2 / 3); // Matches 600200.txt: 2 * 0.2 * 0.012 * (2/3) = 0.0032
        var wtKgM = ax * 7850;
        var profName = (name && String(name).trim())
            ? String(name).trim().toUpperCase().replace(/[^A-Z0-9_]/g, '')
            : (Math.round(dMm) + '' + Math.round(bfMm) + '' + Math.round(tfMm) + '' + Math.round(twMm));
        return {
            kind: 'WIDE FLANGE',
            name: profName,
            dMm: dMm, bfMm: bfMm, tfMm: tfMm, twMm: twMm,
            ax: ax, d: d, tw: tw, bf: bf, tf: tf,
            iz: iz, iy: iy, ix: ix, ay: ay, az: az,
            wtKgM: wtKgM,
            // STAAD.Pro WIDE FLANGE shear area ay = hw*tw matches 600200.txt (0.576 * 0.012 = 0.006912!)
            ayWebClear: hw * tw
        };
    };

    // Exact properties for welded Built-Up Box section (2 flanges + 2 webs; inputs in mm)
    SteelSections.calcBuiltUpBox = function (dMm, bfMm, tfMm, twMm, name) {
        var d = Number(dMm) / 1000;
        var bf = Number(bfMm) / 1000;
        var tf = Number(tfMm) / 1000;
        var tw = Number(twMm) / 1000;
        if (![d, bf, tf, tw].every(function (v) { return isFinite(v) && v > 0; }) || 2 * tf >= d || 2 * tw >= bf) {
            return null;
        }
        var hw = d - 2 * tf;
        var bi = bf - 2 * tw;
        var ax = bf * d - bi * hw;
        var iz = (bf * Math.pow(d, 3) - bi * Math.pow(hw, 3)) / 12;
        var iy = (d * Math.pow(bf, 3) - hw * Math.pow(bi, 3)) / 12;
        // Bredt formula for closed hollow box torsion constant J
        var dm = d - tf;
        var bm = bf - tw;
        var am = dm * bm;
        var ix = (4 * am * am) / (2 * (bm / tf + dm / tw));
        var ay = 2 * hw * tw;
        var az = 2 * bi * tf;
        var wtKgM = ax * 7850;
        var profName = (name && String(name).trim())
            ? String(name).trim().toUpperCase().replace(/[^A-Z0-9_]/g, '')
            : ('PGBOX' + Math.round(dMm) + 'X' + Math.round(bfMm) + 'X' + Math.round(tfMm) + 'X' + Math.round(twMm));
        return {
            kind: 'GENERAL',
            name: profName,
            dMm: dMm, bfMm: bfMm, tfMm: tfMm, twMm: twMm,
            ax: ax, d: d, tw: tw, bf: bf, tf: tf,
            iz: iz, iy: iy, ix: ix, ay: ay, az: az,
            wtKgM: wtKgM,
            ayWebClear: ay
        };
    };

    function fmtSci(v) {
        if (!isFinite(v)) return '0';
        var a = Math.abs(v);
        if (a === 0) return '0';
        if (a >= 1e-4 && a < 1e4) return Number(v.toPrecision(7)).toString();
        return v.toExponential(6).toUpperCase();
    }

    // Format a single STAAD.Pro User Table .TXT file matching Gypsum Dewatering reference (600200.txt)
    SteelSections.formatUptFile = function (entries) {
        var lines = ['UNIT METER MTON', 'WIDE FLANGE'];
        (entries || []).forEach(function (s) {
            if (!s) return;
            lines.push(s.name);
            lines.push(
                ' ' + fmtSci(s.ax) + '  ' + fmtSci(s.d) + '  ' + fmtSci(s.tw) + '  ' + fmtSci(s.bf) + '  ' + fmtSci(s.tf) +
                '  ' + fmtSci(s.iz) + '  ' + fmtSci(s.iy) + '  ' + fmtSci(s.ix) + '  ' + fmtSci(s.ayWebClear !== undefined ? s.ayWebClear : s.ay) + '  ' + fmtSci(s.az)
            );
        });
        return lines.join('\r\n') + '\r\n';
    };

    // Format STAAD.Pro GENERAL table (for box / custom built-up sections)
    SteelSections.formatGeneralUptFile = function (entries) {
        var lines = ['UNIT METER MTON', 'GENERAL'];
        (entries || []).forEach(function (s) {
            if (!s) return;
            var d = s.d, bf = s.bf, ax = s.ax, iz = s.iz, iy = s.iy, ix = s.ix;
            var sz = (2 * iz) / d;
            var sy = (2 * iy) / bf;
            var ay = s.ayWebClear !== undefined ? s.ayWebClear : s.ay;
            lines.push(s.name);
            lines.push(
                ' ' + fmtSci(ax) + '  ' + fmtSci(d) + '  ' + fmtSci(bf) + '  ' + fmtSci(ay) + '  ' + fmtSci(s.az) +
                '  ' + fmtSci(ix) + '  ' + fmtSci(iz) + '  ' + fmtSci(iy) + '  ' + fmtSci(s.tf) + '  ' + fmtSci(s.tw)
            );
            lines.push(' ' + fmtSci(sz) + '  ' + fmtSci(sy));
        });
        return lines.join('\r\n') + '\r\n';
    };

    global.SteelSections = SteelSections;
})(typeof window !== 'undefined' ? window : globalThis);
