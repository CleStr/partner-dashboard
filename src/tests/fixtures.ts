/**
 * Test-Fixtures: synthetische Fragebogen-Zeilen (§12).
 *
 * Jede Zeile ist eine vollständige "CSV-Zeile" im Format
 * Record<originalerSpaltenname, roherZellwert>. Das Mapping new_name →
 * Originalname wird über deps.original aufgelöst; im Test ist das eine
 * simple Identitäts-Abbildung (Originalname = new_name).
 */

import { KANN_VARS, M1_ITEMS, M2_VARIABLES } from '../scoring/items';

/** Originalname = new_name (einfaches Identitäts-Mapping für Tests). */
export const identityOriginal = (newName: string): string | null => newName;

export interface CompanySpec {
  name: string;
  /** UNN_06 Rohwert */
  employees?: string | null;
  /** M1-Antworten: new_name → LimeSurvey-Rohcode ('5'…'1', '6'=n.r.) */
  m1?: Record<string, string>;
  /** M2-Prozentwerte: new_name → Rohwert */
  m2?: Record<string, string>;
  /** Patente 2023/2024/2025 */
  patents?: [string | null, string | null, string | null];
  /** WIR_13 Rohwert ('A1'=Ja / 'A2'=Nein) */
  wir13?: string | null;
  /** STR_21 Rohwert */
  str21?: string | null;
  /** STR_22 Einführungsjahr */
  str22?: string | null;
  /** Kann-Felder */
  kann?: Record<string, string>;
  /** SYS_02 Absende-Datum (YYYY-MM-DD HH:MM:SS); undefined = abgeschickt (Default), null = nicht abgeschickt */
  submitted?: string | null;
  /** __source_file (Quelldatei, z. B. 'alt.csv' / 'neu.csv') */
  sourceFile?: string;
}

/** Standard-M1-Antwort: alle 66 Items mit '4' (75 Punkte). */
export function defaultM1(code = '4'): Record<string, string> {
  const m1: Record<string, string> = {};
  for (const item of M1_ITEMS) m1[item.newName] = code;
  return m1;
}

/** Standard-M2: 25/25/25/25 auf Umsatz+EBIT-Blöcke (Summe je Block 100 %). */
export function defaultM2(): Record<string, string> {
  return {
    WIR_01: '25',
    WIR_02: '25',
    WIR_03: '25',
    WIR_04: '25',
    WIR_05: '25',
    WIR_06: '25',
    WIR_07: '25',
    WIR_08: '25',
  };
}

/** Baut eine synthetische CSV-Zeile aus einem CompanySpec. */
export function makeRow(spec: CompanySpec): Record<string, string> {
  const row: Record<string, string> = {};

  row['UNN_01'] = spec.name;
  row['UNN_06'] = spec.employees ?? '100';
  const submitted = spec.submitted !== undefined ? spec.submitted : '2026-01-01 12:00:00';
  row['SYS_02'] = submitted ?? '';
  if (spec.sourceFile !== undefined) row['__source_file'] = spec.sourceFile;

  const m1 = { ...defaultM1(), ...spec.m1 };
  for (const [k, v] of Object.entries(m1)) row[k] = v;

  const m2 = { ...defaultM2(), ...spec.m2 };
  for (const [k, v] of Object.entries(m2)) row[k] = v;

  const [p23, p24, p25] = spec.patents ?? [null, null, null];
  if (p23 !== null) row['WIR_14_2023'] = p23;
  if (p24 !== null) row['WIR_15_2024'] = p24;
  if (p25 !== null) row['WIR_16_2025'] = p25;
  if (spec.wir13 !== null && spec.wir13 !== undefined) row['WIR_13'] = spec.wir13;

  if (spec.str21 !== null && spec.str21 !== undefined) row['STR_21'] = spec.str21;
  if (spec.str22 !== null && spec.str22 !== undefined) row['STR_22'] = spec.str22;

  for (const k of KANN_VARS) {
    const v = spec.kann?.[k];
    if (v !== undefined) row[k] = v;
  }

  return row;
}

/** Baut mehrere Zeilen und filtert leere Spalten optional heraus. */
export function makeRows(specs: CompanySpec[]): Record<string, string>[] {
  return specs.map(makeRow);
}

/** Alle M2-Variablennamen für Vollständigkeits-Checks. */
export const ALL_M2_VARS = M2_VARIABLES.map((v) => v.newName);
